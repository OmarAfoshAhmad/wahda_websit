"use server";

import prisma from "@/lib/prisma";
import { requireActiveFacilitySession, hasPermission } from "@/lib/session-guard";
import { updateBeneficiarySchema, createBeneficiarySchema } from "@/lib/validation";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { getCurrentInitialBalance } from "@/lib/initial-balance";
import { matchCompanyByCardNumber } from "@/lib/insurance/company-matcher";
import { getLedgerRemainingByBeneficiaryId } from "@/lib/ledger-balance";
import { roundCurrency } from "@/lib/money";
import { calculateBaseRemaining } from "@/lib/base-balance-ledger";
import { getBaseBalanceSpent } from "@/lib/tx-balance-guard";
import { revalidatePath, revalidateTag } from "next/cache";
import { logger } from "@/lib/logger";
import { normalizePersonName } from "@/lib/normalize";
import * as utils from "./utils";

export async function getBeneficiaryByCard(card_number: string) {
  const session = await requireActiveFacilitySession();
  if (!session) {
    return { error: "غير مصرح" };
  }

  const normalizedCardNumber = utils.normalizeCardNumber(card_number);

  if (!normalizedCardNumber || normalizedCardNumber.length > 50) {
    return { error: "رقم البطاقة غير صالح" };
  }

  try {
    const allowedCompanyIds = await getAllowedCompanyIds(session);
    const beneficiary = await prisma.beneficiary.findFirst({
      where: {
        card_number: { equals: normalizedCardNumber, mode: "insensitive" },
        deleted_at: null,
        OR: [{ company_id: { in: allowedCompanyIds } }, { company_id: null }],
      },
      select: { id: true, name: true, card_number: true, status: true, total_balance: true },
    });

    if (!beneficiary) return { error: "المستفيد غير موجود" };

    const totalBalance = Number(beneficiary.total_balance);
    return {
      beneficiary: {
        ...beneficiary,
        total_balance: totalBalance,
        remaining_balance: await getLedgerRemainingByBeneficiaryId(beneficiary.id, totalBalance),
      },
    };
  } catch (error: unknown) {
    logger.error("Get beneficiary by card error", { error: String(error) });
    return { error: "تعذر جلب بيانات المستفيد" };
  }
}

export async function createBeneficiary(data: {
  name: string;
  card_number: string;
  birth_date?: string;
  company_id?: string;
}) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, 'add_beneficiary')) {
    return { error: "غير مصرح بهذه العملية" };
  }

  const parsed = createBeneficiarySchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const payload = parsed.data;
  const normalizedCardNumber = utils.normalizeCardNumber(payload.card_number);
  const normalizedName = normalizePersonName(payload.name);
  const parsedBirthDate = utils.parseBirthDate(payload.birth_date);
  const birthYearOnly = !!parsedBirthDate && utils.isBirthYearOnly(payload.birth_date);
  const requestedCompanyId = payload.company_id?.trim() || undefined;
  const initialBalance = await getCurrentInitialBalance();

  try {
    const allowedCompanyIds = await getAllowedCompanyIds(session);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${normalizedCardNumber}))`;

      await utils.ensureCardNumberAvailability(tx, normalizedCardNumber);

      let beneficiaryCompanyId: string | null = null;
      let effectiveBalance = initialBalance;
      const inferredCompany = requestedCompanyId ? null : matchCompanyByCardNumber(
        normalizedCardNumber,
        await tx.insuranceCompany.findMany({
          where: { is_active: true, deleted_at: null, card_pattern: { not: null } },
          select: { id: true, name: true, code: true, card_pattern: true },
          orderBy: { code: "asc" },
        }),
      );
      const companyId = requestedCompanyId ?? inferredCompany?.id;
      if (companyId && !allowedCompanyIds.includes(companyId)) throw new Error("COMPANY_NOT_FOUND");
      if (companyId) {
        const targetCompany = await tx.insuranceCompany.findFirst({
          where: { id: companyId, deleted_at: null, is_active: true },
          select: { id: true, general_ceiling: true },
        });
        if (!targetCompany) {
          throw new Error("COMPANY_NOT_FOUND");
        }
        beneficiaryCompanyId = targetCompany.id;
        if (targetCompany.general_ceiling !== null) {
          effectiveBalance = Number(targetCompany.general_ceiling);
        }
      }

      if (parsedBirthDate) {
        // الفرادة داخل الشركة نفسها فقط؛ الشخص نفسه قد يكون في شركة أخرى.
        const existingPerson = await tx.beneficiary.findFirst({
          where: {
            deleted_at: null,
            name: { equals: normalizedName, mode: "insensitive" },
            birth_date: parsedBirthDate,
            company_id: beneficiaryCompanyId,
          },
          select: { id: true, card_number: true },
        });

        if (existingPerson) {
          throw new Error("PERSON_EXISTS");
        }
      }

      const beneficiary = await tx.beneficiary.create({
        data: {
          name: normalizedName,
          card_number: normalizedCardNumber,
          birth_date: parsedBirthDate,
          birth_year_only: birthYearOnly,
          ...(beneficiaryCompanyId ? { company_id: beneficiaryCompanyId } : {}),
          total_balance: effectiveBalance,
          remaining_balance: effectiveBalance,
          status: effectiveBalance === 0 ? "FINISHED" : "ACTIVE",
        },
      });

      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "CREATE_BENEFICIARY",
          metadata: {
            beneficiary_id: beneficiary.id,
            beneficiary_name: normalizedName,
            card_number: normalizedCardNumber,
            total_balance: effectiveBalance,
            remaining_balance: effectiveBalance,
          },
        },
      });
    });

    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    revalidatePath("/deduct");
    revalidatePath("/admin/dental-services");
    if (requestedCompanyId) {
      revalidatePath(`/admin/dental-services/${requestedCompanyId}`);
    }
    return { success: true };
  } catch (error: unknown) {
    if (error instanceof Error) {
      if (error.message === "CARD_EXISTS") return { error: "رقم البطاقة مستخدم مسبقاً ولا يمكن استخدامه لشخص آخر" };
      if (error.message === "PERSON_EXISTS") return { error: "هذا المستفيد (نفس الاسم وتاريخ الميلاد) مسجل مسبقاً برقم بطاقة آخر" };
      if (error.message === "COMPANY_NOT_FOUND") return { error: "شركة التأمين المحددة غير موجودة أو غير نشطة" };
    }
    logger.error("Create beneficiary error", { error: String(error) });
    return { error: "تعذر إنشاء المستفيد" };
  }
}

export async function updateBeneficiary(data: {
  id: string;
  name: string;
  card_number: string;
  birth_date?: string;
  status: "ACTIVE" | "FINISHED" | "SUSPENDED";
  is_legacy_card?: boolean;
  suspended_reason?: string;
  total_balance?: number;
  remaining_balance?: number;
  custom_ceilings?: Record<string, number | null> | null;
}) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "edit_beneficiary")) {
    return { error: "غير مصرح بهذه العملية" };
  }

  const parsed = updateBeneficiarySchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const payload = parsed.data;
  const normalizedCardNumber = utils.normalizeCardNumber(payload.card_number);
  const normalizedName = normalizePersonName(payload.name);
  const parsedBirthDate = utils.parseBirthDate(payload.birth_date);
  const birthYearOnly = !!parsedBirthDate && utils.isBirthYearOnly(payload.birth_date);

  const changesFinancialFields = payload.total_balance !== undefined || payload.remaining_balance !== undefined || payload.custom_ceilings !== undefined;
  if (changesFinancialFields && !hasPermission(session, "manage_companies")) {
    return { error: "تعديل الرصيد والسقوف يتطلب صلاحية إدارة الشركات" };
  }

  try {
    const allowedCompanyIds = await getAllowedCompanyIds(session);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Beneficiary" WHERE id = ${payload.id} FOR UPDATE`;
      const oldRecord = await tx.beneficiary.findUnique({
        where: {
          id: payload.id,
          deleted_at: null,
          OR: [{ company_id: { in: allowedCompanyIds } }, { company_id: null }],
        },
        select: {
          name: true,
          company_id: true,
          card_number: true,
          birth_date: true,
          status: true,
          suspended_at: true,
          suspended_reason: true,
          is_legacy_card: true,
          completed_via: true,
          total_balance: true,
          remaining_balance: true,
          custom_ceilings: true,
        },
      });

      if (!oldRecord) {
        throw new Error("NOT_FOUND");
      }

      const oldNormalizedCardNumber = utils.normalizeCardNumber(oldRecord.card_number);
      const cardChanged = oldNormalizedCardNumber !== normalizedCardNumber;

      if (cardChanged) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${normalizedCardNumber}))`;
        await utils.ensureCardNumberAvailability(tx, normalizedCardNumber, payload.id);
      }

      if (parsedBirthDate) {
        const existingPerson = await tx.beneficiary.findFirst({
          where: {
            id: { not: payload.id },
            deleted_at: null,
            name: { equals: normalizedName, mode: "insensitive" },
            birth_date: parsedBirthDate,
            company_id: oldRecord.company_id,
          },
          select: { id: true, card_number: true },
        });

        if (existingPerson) {
          throw new Error("PERSON_EXISTS");
        }
      }

      const spentAmount = await getBaseBalanceSpent(tx, payload.id);
      const nextTotal = roundCurrency(payload.total_balance ?? (payload.remaining_balance === undefined
        ? Number(oldRecord.total_balance)
        : spentAmount + payload.remaining_balance));
      const nextRemaining = calculateBaseRemaining(nextTotal, spentAmount);
      if (nextRemaining < 0) throw new Error("BENEFICIARY_BALANCE_OVERDRAWN");
      const nextStatus = payload.status === "SUSPENDED" ? "SUSPENDED" : nextRemaining === 0 ? "FINISHED" : "ACTIVE";
      if (nextStatus === "SUSPENDED" && oldRecord.status !== "SUSPENDED" && !payload.suspended_reason?.trim()) {
        throw new Error("SUSPEND_REASON_REQUIRED");
      }

      await tx.beneficiary.update({
        where: { id: payload.id },
        data: {
          name: normalizedName,
          card_number: normalizedCardNumber,
          birth_date: parsedBirthDate,
          birth_year_only: birthYearOnly,
          status: nextStatus,
          ...utils.suspensionFields(oldRecord, nextStatus, payload.suspended_reason, session.username),
          is_legacy_card: payload.is_legacy_card,
          completed_via: nextStatus === "FINISHED" ? (oldRecord.completed_via ?? "MANUAL") : null,
          total_balance: nextTotal,
          remaining_balance: nextRemaining,
          ...(payload.custom_ceilings !== undefined ? { custom_ceilings: (payload.custom_ceilings ?? null) as any } : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "UPDATE_BENEFICIARY",
          metadata: {
            beneficiary_id: payload.id,
            beneficiary_name: normalizedName,
            card_number: normalizedCardNumber,
            old_name: oldRecord?.name ?? null,
            old_card_number: oldRecord?.card_number ?? null,
            old_birth_date: oldRecord?.birth_date?.toISOString() ?? null,
            old_status: oldRecord?.status ?? null,
            old_suspended_at: oldRecord?.suspended_at?.toISOString() ?? null,
            old_suspended_reason: oldRecord?.suspended_reason ?? null,
            suspended_reason: payload.suspended_reason?.trim() || null,
            old_is_legacy_card: oldRecord?.is_legacy_card ?? false,
            old_total_balance: oldRecord?.total_balance ?? null,
            old_remaining_balance: oldRecord?.remaining_balance ?? null,
            new_name: normalizedName,
            new_birth_date: parsedBirthDate?.toISOString() ?? null,
            new_status: nextStatus,
            new_is_legacy_card: payload.is_legacy_card,
            spent_amount_at_edit: spentAmount,
            new_total_balance: nextTotal,
            new_remaining_balance: nextRemaining,
          },
        },
      });
    });

    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    revalidatePath("/deduct");
    return { success: true };
  } catch (error: unknown) {
    if (error instanceof Error) {
      if (error.message === "CARD_EXISTS") return { error: "رقم البطاقة مستخدم مسبقاً ولا يمكن استخدامه لشخص آخر" };
      if (error.message === "PERSON_EXISTS") return { error: "لا يمكن إعطاء بطاقتين لنفس المستفيد (تطابق الاسم وتاريخ الميلاد)" };
      if (error.message === "NOT_FOUND") return { error: "المستفيد غير موجود" };
      if (error.message === "SUSPEND_REASON_REQUIRED") return { error: "اكتب سبب الإيقاف" };
      if (error.message === "BENEFICIARY_BALANCE_OVERDRAWN") return { error: "الرصيد الكلي أقل من المصروف المسجّل في الوثيقة النشطة" };
      if (error.message.includes("AuditLog") || error.message.includes("audit")) {
        return { error: "تعذر حفظ سجل التدقيق أثناء تحديث المستفيد. يرجى إعادة المحاولة." };
      }
    }
    logger.error("Update beneficiary error", { error: String(error) });
    return { error: "تعذر تحديث بيانات المستفيد" };
  }
}

export async function deleteBeneficiary(id: string) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "delete_beneficiary")) {
    return { error: "غير مصرح بهذه العملية" };
  }

  try {
    const beneficiary = await prisma.beneficiary.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        card_number: true,
        deleted_at: true,
        _count: { select: { transactions: { where: { is_cancelled: false } } } },
      },
    });

    if (!beneficiary || beneficiary.deleted_at !== null) {
      return { error: "المستفيد غير موجود" };
    }

    if (beneficiary._count.transactions > 0) {
      return { error: "لا يمكن حذف مستفيد لديه حركات مالية مسجلة" };
    }

    await prisma.beneficiary.update({
      where: { id },
      data: { deleted_at: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        facility_id: session.id,
        user: session.username,
        action: "DELETE_BENEFICIARY",
        metadata: { beneficiary_name: beneficiary.name, beneficiary_id: id, card_number: beneficiary.card_number },
      },
    });

    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true };
  } catch (error: unknown) {
    logger.error("Delete beneficiary error", { error: String(error) });
    return { error: "تعذر حذف المستفيد" };
  }
}

export async function restoreBeneficiary(id: string) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "manage_recycle_bin")) {
    return { error: "غير مصرح بهذه العملية" };
  }

  try {
    const beneficiary = await prisma.beneficiary.findUnique({
      where: { id },
      select: { id: true, card_number: true, name: true, birth_date: true, deleted_at: true, company_id: true },
    });

    if (!beneficiary || beneficiary.deleted_at === null) {
      return { error: "المستفيد غير موجود أو ليس محذوفاً" };
    }

    const normalizedCardNumber = utils.normalizeCardNumber(beneficiary.card_number);
    await utils.ensureCardNumberAvailability(prisma, normalizedCardNumber, id);

    if (beneficiary.birth_date) {
      const duplicatePerson = await prisma.beneficiary.findFirst({
        where: {
          id: { not: id },
          deleted_at: null,
          name: { equals: normalizePersonName(beneficiary.name), mode: "insensitive" },
          birth_date: beneficiary.birth_date,
          company_id: beneficiary.company_id,
        },
        select: { id: true },
      });

      if (duplicatePerson) {
        return { error: "لا يمكن استرجاع السجل لأن نفس المستفيد (الاسم وتاريخ الميلاد) موجود برقم بطاقة آخر" };
      }
    }

    await prisma.beneficiary.update({
      where: { id },
      data: { deleted_at: null },
    });

    await prisma.auditLog.create({
      data: {
        facility_id: session.id,
        user: session.username,
        action: "RESTORE_BENEFICIARY",
        metadata: { beneficiary_name: beneficiary.name, beneficiary_id: id, card_number: beneficiary.card_number },
      },
    });

    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true };
  } catch (error: unknown) {
    logger.error("Restore beneficiary error", { error: String(error) });
    return { error: "تعذر استرجاع المستفيد" };
  }
}

export async function permanentDeleteBeneficiary(id: string) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "manage_recycle_bin")) {
    return { error: "غير مصرح بهذه العملية" };
  }

  try {
    const beneficiary = await prisma.beneficiary.findUnique({
      where: { id },
      select: {
        id: true,
        card_number: true,
        name: true,
        deleted_at: true,
        _count: {
          select: {
            transactions: {
              where: {
                is_cancelled: false,
                type: { notIn: ["IMPORT", "CANCELLATION"] },
              },
            },
          },
        },
      },
    });

    if (!beneficiary || beneficiary.deleted_at === null) {
      return { error: "المستفيد غير موجود أو لم يُحذف ناعماً بعد" };
    }

    if (beneficiary._count.transactions > 0) {
      return { error: "لا يمكن الحذف النهائي لمستفيد لديه حركات مالية" };
    }

    await prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          facility_id: session.id,
          user: session.username,
          action: "PERMANENT_DELETE_BENEFICIARY",
          metadata: { beneficiary_name: beneficiary.name, beneficiary_id: id, card_number: beneficiary.card_number },
        },
      });
      // حذف التوابع أولاً لتفادي قيود FK من نوع RESTRICT
      await tx.claim.deleteMany({ where: { beneficiary_id: id } });
      await tx.notification.deleteMany({ where: { beneficiary_id: id } });
      await tx.transaction.deleteMany({ where: { beneficiary_id: id } });
      await tx.beneficiary.delete({ where: { id } });
    });

    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true };
  } catch (error: unknown) {
    logger.error("Permanent delete beneficiary error", { error: String(error) });
    return { error: "تعذر الحذف النهائي للمستفيد" };
  }
}
