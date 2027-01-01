"use server";

import prisma from "@/lib/prisma";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { facilityTransactionWhere } from "@/lib/facility-group";
import { transactionCompanyScope } from "@/lib/transaction-cancel";
import { revalidatePath, revalidateTag } from "next/cache";
import { logger } from "@/lib/logger";
import { roundCurrency } from "@/lib/money";
import { calculateBeneficiaryBalance, assertBeneficiaryBalanceInvariant } from "@/lib/tx-balance-guard";

import { requireActiveFacilitySession, hasPermission } from "@/lib/session-guard";

export async function deleteCancellationTransaction(cancellationId: string) {
  try {
    const session = await requireActiveFacilitySession();
    const canRededuct = !!session && (hasPermission(session, 'correct_transactions') || hasPermission(session, 'cancel_transactions'));
    if (!session || !canRededuct) {
      return { error: "غير مصرح لك بإجراء هذه العملية" };
    }

    let details: {
      transaction_id: string;
      original_transaction_id: string;
      beneficiary_name: string;
      card_number: string;
      amount: number;
      balance_before: number;
      balance_after: number;
    } | null = null;

    // FIX TOCTOU: نقرأ الحركة داخل الـ Transaction لمنع تغير البيانات بين القراءة والقفل
    const scope = { ...transactionCompanyScope(await getAllowedCompanyIds(session)), ...(await facilityTransactionWhere(session)) };
    await prisma.$transaction(async (tx) => {
      // 1. قفل حركة الإلغاء فوراً لمنع التزامن المزدوج
      const lockedCancel = await tx.$queryRaw<Array<{ type: string; original_transaction_id: string | null; amount: number; beneficiary_id: string; is_cancelled: boolean }>>`
        SELECT type, original_transaction_id, amount::float8 AS amount, beneficiary_id, is_cancelled FROM "Transaction"
        WHERE id = ${cancellationId}
        FOR UPDATE
      `;

      if (lockedCancel.length === 0) {
        throw new Error("CANCELLATION_NOT_FOUND");
      }

      if (lockedCancel[0].type !== "CANCELLATION") {
        throw new Error("NOT_CANCELLATION");
      }

      if (!lockedCancel[0].original_transaction_id) {
        throw new Error("NO_ORIGINAL_TRANSACTION");
      }

      if (lockedCancel[0].is_cancelled) {
        throw new Error("ALREADY_REVERTED");
      }

      // قراءة البيانات بأمان الآن
      const cancellationTransaction = await tx.transaction.findUnique({
        where: { id: cancellationId, ...scope },
        select: {
          id: true,
          type: true,
          beneficiary_id: true,
          original_transaction_id: true,
          amount: true,
          beneficiary: { select: { name: true, card_number: true } },
        },
      });

      if (!cancellationTransaction) {
        throw new Error("CANCELLATION_NOT_FOUND");
      }

      if (cancellationTransaction.type !== "CANCELLATION") {
        throw new Error("NOT_CANCELLATION");
      }

      if (!cancellationTransaction.original_transaction_id) {
        throw new Error("NO_ORIGINAL_TRANSACTION");
      }

      const refundAmountReversed = Math.abs(Number(cancellationTransaction.amount));

      // 1. قفل صف المستفيد لمنع race condition
      const locked = await tx.$queryRaw<Array<{ id: string; remaining_balance: number; status: string }>>`
        SELECT id, remaining_balance, status FROM "Beneficiary"
        WHERE id = ${cancellationTransaction.beneficiary_id}
        FOR UPDATE
      `;

      if (locked.length === 0) {
        throw new Error("المستفيد غير موجود");
      }

      const currentBalance = Number(locked[0].remaining_balance);
      const lockedStatus = locked[0].status;

      // 2. Mark original transaction as valid (not cancelled)
      await tx.transaction.update({
        where: { id: cancellationTransaction.original_transaction_id! },
        data: { is_cancelled: false },
      });

      // 3. SEC-FIX: إلغاء حركة الإلغاء بدل حذفها نهائياً — للحفاظ على سلسلة الأثر المالية
      await tx.transaction.update({
        where: { id: cancellationId },
        data: { is_cancelled: true },
      });

      const { remaining_balance: newBalance, status: newStatus } = await calculateBeneficiaryBalance(tx, cancellationTransaction.beneficiary_id);

      const beneficiaryUpdateData: {
        remaining_balance: number;
        status: "ACTIVE" | "FINISHED" | "SUSPENDED";
        completed_via?: "MANUAL" | "IMPORT" | null;
      } = {
        remaining_balance: newBalance,
        status: newStatus,
      };

      if (newStatus === "FINISHED") {
        beneficiaryUpdateData.completed_via = "MANUAL";
      } else if (newStatus !== "SUSPENDED") {
        beneficiaryUpdateData.completed_via = null;
      }

      await tx.beneficiary.update({
        where: { id: cancellationTransaction.beneficiary_id },
        data: beneficiaryUpdateData,
      });

      // 5. Audit Log — مع تسجيل الرصيد قبل وبعد
      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "REVERT_CANCELLATION",
          metadata: {
            cancellation_transaction_id: cancellationId,
            original_transaction_id: cancellationTransaction.original_transaction_id,
            beneficiary_name: cancellationTransaction.beneficiary.name,
            re_deducted_amount: refundAmountReversed,
            card_number: cancellationTransaction.beneficiary.card_number,
            balance_before: currentBalance,
            balance_after: newBalance,
          },
        },
      });

      await assertBeneficiaryBalanceInvariant(
        tx,
        cancellationTransaction.beneficiary_id,
        "deleteCancellationTransaction",
      );

      details = {
        transaction_id: cancellationTransaction.id,
        original_transaction_id: String(cancellationTransaction.original_transaction_id),
        beneficiary_name: String(cancellationTransaction.beneficiary.name),
        card_number: String(cancellationTransaction.beneficiary.card_number),
        amount: refundAmountReversed,
        balance_before: currentBalance,
        balance_after: newBalance,
      };
    });

    revalidatePath("/transactions");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");

    return { success: true, details };

  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (msg === "CANCELLATION_NOT_FOUND") return { error: "معاملة الإلغاء غير موجودة" };
    if (msg === "NOT_CANCELLATION") return { error: "هذه المعاملة ليست معاملة إلغاء" };
    if (msg === "NO_ORIGINAL_TRANSACTION") return { error: "لا يوجد معرف للمعاملة الأصلية" };
    logger.error("Revert cancellation error", { error: String(error) });
    return { error: "فشل في التراجع عن الإلغاء" };
  }
}

export async function deleteCancellationPair(cancellationId: string) {
  try {
    const session = await requireActiveFacilitySession();
    if (!session || !hasPermission(session, 'delete_transaction')) {
      return { error: "غير مصرح لك بإجراء هذه العملية" };
    }

    const scope = { ...transactionCompanyScope(await getAllowedCompanyIds(session)), ...(await facilityTransactionWhere(session)) };
    await prisma.$transaction(async (tx) => {
      const lockedCancel = await tx.$queryRaw<Array<{ id: string; type: string; is_cancelled: boolean; original_transaction_id: string | null; beneficiary_id: string }>>`
        SELECT id, type, is_cancelled, original_transaction_id, beneficiary_id FROM "Transaction"
        WHERE id = ${cancellationId}
        FOR UPDATE
      `;

      if (lockedCancel.length === 0) throw new Error("CANCELLATION_NOT_FOUND");
      if (lockedCancel[0].type !== "CANCELLATION") throw new Error("NOT_CANCELLATION");
      if (!lockedCancel[0].original_transaction_id) throw new Error("NO_ORIGINAL_TRANSACTION");

      const lockedOriginal = await tx.$queryRaw<Array<{ id: string; type: string; is_cancelled: boolean; beneficiary_id: string }>>`
        SELECT id, type, is_cancelled, beneficiary_id FROM "Transaction"
        WHERE id = ${lockedCancel[0].original_transaction_id}
        FOR UPDATE
      `;

      if (lockedOriginal.length === 0) throw new Error("ORIGINAL_NOT_FOUND");

      const cancellation = await tx.transaction.findUnique({
        where: { id: cancellationId, ...scope },
        select: {
          id: true,
          type: true,
          is_cancelled: true,
          beneficiary_id: true,
          original_transaction_id: true,
          beneficiary: { select: { name: true, card_number: true } },
        },
      });

      if (!cancellation) throw new Error("CANCELLATION_NOT_FOUND");
      const originalTx = lockedOriginal[0];

      // قفل صف المستفيد قبل أي تعديل
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id, status FROM "Beneficiary"
        WHERE id = ${cancellation.beneficiary_id}
        FOR UPDATE
      `;
      if (locked.length === 0) throw new Error("BENEFICIARY_NOT_FOUND");

      const beneficiaryBalanceBefore = await tx.beneficiary.findUnique({
        where: { id: cancellation.beneficiary_id },
        select: { remaining_balance: true },
      });

      await tx.transaction.deleteMany({
        where: {
          id: { in: [cancellation.id, originalTx.id] },
        },
      });

      const { remaining_balance: newBalance, status: newStatus } = await calculateBeneficiaryBalance(tx, cancellation.beneficiary_id);
      const beneficiaryAfterOps = await tx.beneficiary.findUnique({
        where: { id: cancellation.beneficiary_id },
        select: { total_balance: true, completed_via: true },
      });
      if (!beneficiaryAfterOps) throw new Error("BENEFICIARY_NOT_FOUND");

      const beneficiaryUpdateData: {
        remaining_balance: number;
        status: "ACTIVE" | "FINISHED" | "SUSPENDED";
        completed_via?: "MANUAL" | "IMPORT" | null;
      } = {
        remaining_balance: newBalance,
        status: newStatus,
      };

      if (newStatus === "FINISHED") {
        beneficiaryUpdateData.completed_via = (beneficiaryAfterOps.completed_via as "MANUAL" | "IMPORT" | null) ?? "MANUAL";
      } else if (newStatus !== "SUSPENDED") {
        beneficiaryUpdateData.completed_via = null;
      }

      await tx.beneficiary.update({
        where: { id: cancellation.beneficiary_id },
        data: beneficiaryUpdateData,
      });

      await assertBeneficiaryBalanceInvariant(tx, cancellation.beneficiary_id, "deleteCancellationPair");

      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "PERMANENT_DELETE_TRANSACTION",
          metadata: {
            pair_delete: true,
            cancellation_transaction_id: cancellation.id,
            original_transaction_id: originalTx.id,
            beneficiary_name: cancellation.beneficiary.name,
            card_number: cancellation.beneficiary.card_number,
            balance_before: Number(beneficiaryBalanceBefore?.remaining_balance ?? 0),
            balance_after: newBalance,
            message: "تم حذف زوج الإلغاء والتصحيح نهائياً مع إعادة احتساب الرصيد.",
          },
        },
      });
    });

    revalidatePath("/transactions");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (msg === "CANCELLATION_NOT_FOUND") return { error: "حركة التصحيح غير موجودة" };
    if (msg === "NOT_CANCELLATION") return { error: "هذه ليست حركة تصحيح" };
    if (msg === "NO_ORIGINAL_TRANSACTION") return { error: "لا يوجد ارتباط بالحركة الأصلية" };
    if (msg === "ORIGINAL_NOT_FOUND") return { error: "الحركة الأصلية غير موجودة" };
    logger.error("Delete cancellation pair error", { error: String(error) });
    return { error: "فشل حذف زوج الإلغاء والتصحيح" };
  }
}

export async function restoreSingleTransaction(transactionId: string) {
  try {
    const session = await requireActiveFacilitySession();
    if (!session || (!hasPermission(session, 'correct_transactions') && !hasPermission(session, 'cancel_transactions'))) {
      return { error: "غير مصرح لك بإجراء هذه العملية" };
    }

    const scope = { ...transactionCompanyScope(await getAllowedCompanyIds(session)), ...(await facilityTransactionWhere(session)) };
    await prisma.$transaction(async (tx) => {
      const lockedTx = await tx.$queryRaw<Array<{ id: string; is_cancelled: boolean; beneficiary_id: string }>>`
        SELECT id, is_cancelled, beneficiary_id FROM "Transaction"
        WHERE id = ${transactionId}
        FOR UPDATE
      `;
      if (lockedTx.length === 0) throw new Error("TX_NOT_FOUND");
      if (!lockedTx[0].is_cancelled) throw new Error("TX_NOT_CANCELLED");

      const transaction = await tx.transaction.findUnique({
        where: { id: transactionId, ...scope },
      });
      if (!transaction) throw new Error("TX_NOT_FOUND");

      // 1. Mark as not cancelled
      await tx.transaction.update({
        where: { id: transactionId },
        data: { is_cancelled: false },
      });

      // 2. Mark any related cancellation corrections as cancelled/invalidated
      await tx.transaction.updateMany({
        where: { original_transaction_id: transactionId, type: "CANCELLATION" },
        data: { is_cancelled: true },
      });

      // 3. Recalculate beneficiary balance
      const { remaining_balance: newBalance, status: newStatus } = await calculateBeneficiaryBalance(tx, transaction.beneficiary_id);
      
      const beneficiary = await tx.beneficiary.findUnique({
        where: { id: transaction.beneficiary_id },
        select: { completed_via: true },
      });

      const beneficiaryUpdateData: any = {
        remaining_balance: newBalance,
        status: newStatus,
      };

      if (newStatus === "FINISHED") {
        beneficiaryUpdateData.completed_via = beneficiary?.completed_via ?? "MANUAL";
      } else if (newStatus !== "SUSPENDED") {
        beneficiaryUpdateData.completed_via = null;
      }

      await tx.beneficiary.update({
        where: { id: transaction.beneficiary_id },
        data: beneficiaryUpdateData,
      });

      // 4. Audit Log
      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "RESTORE_SOFT_DELETED_TRANSACTION",
          metadata: {
            transaction_id: transactionId,
            beneficiary_id: transaction.beneficiary_id,
            balance_after: newBalance,
          },
        },
      });

      await assertBeneficiaryBalanceInvariant(tx, transaction.beneficiary_id, "restoreSingleTransaction");
    });

    revalidatePath("/transactions");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true };
  } catch (error) {
    logger.error("Restore single transaction error", { error: String(error) });
    return { error: "فشل استعادة الحركة" };
  }
}

export async function deleteSingleTransactionPermanently(transactionId: string) {
  try {
    const session = await requireActiveFacilitySession();
    if (!session || !hasPermission(session, 'delete_transaction')) {
      return { error: "غير مصرح لك بإجراء هذه العملية" };
    }

    const scope = { ...transactionCompanyScope(await getAllowedCompanyIds(session)), ...(await facilityTransactionWhere(session)) };
    await prisma.$transaction(async (tx) => {
      const lockedTx = await tx.$queryRaw<Array<{ id: string; is_cancelled: boolean; beneficiary_id: string }>>`
        SELECT id, is_cancelled, beneficiary_id FROM "Transaction"
        WHERE id = ${transactionId}
        FOR UPDATE
      `;
      if (lockedTx.length === 0) throw new Error("TX_NOT_FOUND");
      if (!lockedTx[0].is_cancelled) throw new Error("TX_MUST_BE_CANCELLED");

      const transaction = await tx.transaction.findUnique({
        where: { id: transactionId, ...scope },
      });
      if (!transaction) throw new Error("TX_NOT_FOUND");

      // Delete related CANCELLATION transactions
      await tx.transaction.deleteMany({
        where: { original_transaction_id: transactionId, type: "CANCELLATION" },
      });

      // Delete the original transaction
      await tx.transaction.delete({
        where: { id: transactionId },
      });

      // Recalculate beneficiary balance
      const { remaining_balance: newBalance, status: newStatus } = await calculateBeneficiaryBalance(tx, transaction.beneficiary_id);
      
      const beneficiary = await tx.beneficiary.findUnique({
        where: { id: transaction.beneficiary_id },
        select: { completed_via: true },
      });

      const beneficiaryUpdateData: any = {
        remaining_balance: newBalance,
        status: newStatus,
      };

      if (newStatus === "FINISHED") {
        beneficiaryUpdateData.completed_via = beneficiary?.completed_via ?? "MANUAL";
      } else if (newStatus !== "SUSPENDED") {
        beneficiaryUpdateData.completed_via = null;
      }

      await tx.beneficiary.update({
        where: { id: transaction.beneficiary_id },
        data: beneficiaryUpdateData,
      });

      // Audit Log
      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "PERMANENT_DELETE_TRANSACTION",
          metadata: {
            transaction_id: transactionId,
            beneficiary_id: transaction.beneficiary_id,
            balance_after: newBalance,
          },
        },
      });

      await assertBeneficiaryBalanceInvariant(tx, transaction.beneficiary_id, "deleteSingleTransactionPermanently");
    });

    revalidatePath("/transactions");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true };
  } catch (error) {
    logger.error("Permanent delete single transaction error", { error: String(error) });
    return { error: "فشل حذف الحركة نهائياً" };
  }
}
