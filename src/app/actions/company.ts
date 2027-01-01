"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireActiveFacilitySession, hasPermission } from "@/lib/session-guard";
import { clearAllCaches } from "@/lib/insurance/company-matcher";
import { getCurrentInitialBalance } from "@/lib/initial-balance";
import { recordAudit } from "@/lib/audit";

export async function createCompany(data: {
  name: string;
  code: string;
  card_pattern?: string;
  logo?: string;
  dental_ceiling?: number | null;
  dental_coverage?: number;
  general_ceiling?: number | null;
  general_coverage?: number;
  medicine_ceiling?: number | null;
  medicine_coverage?: number;
  dental_settings?: any;
  service_aliases?: any;
}) {
  const session = await requireActiveFacilitySession();
  // SEC-05 FIX: يتطلب صلاحية manage_companies بدل أي مدير
  if (!session?.is_admin && !hasPermission(session!, 'manage_companies')) {
    return { error: "غير مصرح لك بهذه العملية" };
  }

  if (data.card_pattern) {
    try {
      new RegExp(data.card_pattern);
    } catch (e) {
      return { error: "صيغة المطابقة (Regex) غير صحيحة" };
    }
  }

  try {
    const dentalType = await prisma.serviceType.findUnique({ where: { code: "DENTAL" } });

    const company = await prisma.insuranceCompany.create({
      data: {
        name: data.name,
        code: data.code.toUpperCase(),
        card_pattern: data.card_pattern,
        logo: data.logo,
        is_active: true,
        dental_ceiling: data.dental_ceiling !== undefined ? data.dental_ceiling : 3000,
        dental_coverage: data.dental_coverage !== undefined ? data.dental_coverage : 100,
        general_ceiling: data.general_ceiling !== undefined ? data.general_ceiling : null,
        general_coverage: data.general_coverage !== undefined ? data.general_coverage : 80,
        medicine_ceiling: data.medicine_ceiling !== undefined ? data.medicine_ceiling : null,
        medicine_coverage: data.medicine_coverage !== undefined ? data.medicine_coverage : 80,
        dental_settings: data.dental_settings,
        // @ts-ignore: field is generated but typescript might be stale
        service_aliases: data.service_aliases,
        service_policies: {
          create: [
            ...(dentalType ? [{
              service_type_id: dentalType.id,
              ceiling_amount: data.dental_ceiling !== undefined ? data.dental_ceiling : 3000,
              coverage_percent: data.dental_coverage !== undefined ? data.dental_coverage : 100,
              frequency_months: 12,
            }] : []),
          ],
        },
      },
    });
    await recordAudit(session, "CREATE_COMPANY", { company_id: company.id, name: company.name, code: company.code, card_pattern: company.card_pattern ?? null }, { companyId: company.id });
    revalidatePath("/admin/companies");
    clearAllCaches(); // TPA-04: إعادة تحميل كاش الشركات فوراً
    return { success: true, company };
  } catch (error: any) {
    if (error.code === "P2002") {
      return { error: "كود الشركة مستخدم بالفعل" };
    }
    return { error: "تعذر إضافة الشركة" };
  }
}

export async function updateCompany(id: string, data: {
  name?: string;
  code?: string;
  card_pattern?: string;
  logo?: string;
  is_active?: boolean;
  dental_ceiling?: number | null;
  dental_coverage?: number;
  general_ceiling?: number | null;
  general_coverage?: number;
  medicine_ceiling?: number | null;
  medicine_coverage?: number;
  dental_settings?: any;
  service_aliases?: any;
}) {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin && !hasPermission(session!, "manage_companies")) {
    return { error: "غير مصرح لك بهذه العملية" };
  }

  if (data.card_pattern) {
    try {
      new RegExp(data.card_pattern);
    } catch (e) {
      return { error: "صيغة المطابقة (Regex) غير صحيحة" };
    }
  }

  const normalizedCode = data.code?.trim().toUpperCase();
  if (data.code !== undefined && !normalizedCode) {
    return { error: "كود الشركة مطلوب" };
  }

  try {
    const oldCompany = await prisma.insuranceCompany.findUnique({
      where: { id },
      select: { general_ceiling: true, name: true, code: true, card_pattern: true, is_active: true, dental_ceiling: true, dental_coverage: true, general_coverage: true, medicine_ceiling: true, medicine_coverage: true, dental_settings: true }
    });

    const dentalType = await prisma.serviceType.findUnique({ where: { code: "DENTAL" } });

    await prisma.insuranceCompany.update({
      where: { id },
      data: {
        name: data.name,
        card_pattern: data.card_pattern,
        logo: data.logo,
        is_active: data.is_active,
        dental_ceiling: data.dental_ceiling,
        dental_coverage: data.dental_coverage,
        general_ceiling: data.general_ceiling,
        general_coverage: data.general_coverage,
        medicine_ceiling: data.medicine_ceiling,
        medicine_coverage: data.medicine_coverage,
        dental_settings: data.dental_settings,
        // @ts-ignore: field is generated but typescript might be stale
        service_aliases: data.service_aliases,
        ...(normalizedCode ? { code: normalizedCode } : {}),
      },
    });

    // Dual-write: Update the Service Policy for DENTAL if it exists, or create it.
    if (dentalType && (data.dental_ceiling !== undefined || data.dental_coverage !== undefined)) {
      const existingPolicy = await prisma.servicePolicy.findUnique({
        where: { company_id_service_type_id: { company_id: id, service_type_id: dentalType.id } }
      });

      if (existingPolicy) {
        await prisma.servicePolicy.update({
          where: { id: existingPolicy.id },
          data: {
            ceiling_amount: data.dental_ceiling !== undefined ? data.dental_ceiling : undefined,
            coverage_percent: data.dental_coverage !== undefined ? data.dental_coverage : undefined,
          }
        });
      } else {
        await prisma.servicePolicy.create({
          data: {
            company_id: id,
            service_type_id: dentalType.id,
            ceiling_amount: data.dental_ceiling !== undefined ? data.dental_ceiling : 3000,
            coverage_percent: data.dental_coverage !== undefined ? data.dental_coverage : 100,
            frequency_months: 12,
          }
        });
      }
    }

    if (
      data.general_ceiling !== undefined &&
      oldCompany &&
      data.general_ceiling !== (oldCompany.general_ceiling !== null ? Number(oldCompany.general_ceiling) : null)
    ) {
      const newCeiling = data.general_ceiling !== null ? data.general_ceiling : await getCurrentInitialBalance();
      await prisma.$executeRaw`
        UPDATE "Beneficiary"
        SET 
          remaining_balance = remaining_balance + (${newCeiling} - total_balance),
          total_balance = ${newCeiling}
        WHERE company_id = ${id} AND deleted_at IS NULL
      `;
    }

    // ما تغيّر فقط (القيمة قبل وبعد)، لا الطلب كاملًا.
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    if (oldCompany) {
      const after: Record<string, unknown> = { ...data, ...(normalizedCode ? { code: normalizedCode } : {}) };
      for (const [key, value] of Object.entries(after)) {
        if (value === undefined || key === "logo") continue;
        const before = (oldCompany as Record<string, unknown>)[key];
        if (JSON.stringify(before ?? null) !== JSON.stringify(value ?? null) && String(before ?? "") !== String(value ?? "")) changes[key] = { before: before ?? null, after: value };
      }
    }
    await recordAudit(session, "UPDATE_COMPANY", { company_id: id, name: oldCompany?.name ?? null, changes, general_ceiling_applied_to_beneficiaries: "general_ceiling" in changes }, { companyId: id });
    revalidatePath("/admin/companies");
    revalidatePath("/beneficiaries");
    clearAllCaches(); // TPA-04: إعادة تحميل كاش الشركات فوراً
    return { success: true };
  } catch (error: any) {
    if (error?.code === "P2002") {
      return { error: "كود الشركة مستخدم بالفعل" };
    }
    return { error: "تعذر تحديث بيانات الشركة" };
  }
}

export async function toggleCompanyStatus(id: string, currentStatus: boolean) {
  return updateCompany(id, { is_active: !currentStatus });
}

export async function softDeleteCompany(id: string) {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin) {
    return { error: "غير مصرح لك بهذه العملية" };
  }

  try {
    // 1. التحقق من وجود حركات خصم مسجلة على الشركة
    const transactionCount = await prisma.transaction.count({
      where: { company_id: id }
    });

    if (transactionCount > 0) {
      return { error: "لا يمكن حذف الشركة لوجود حركات خصم مسجلة عليها" };
    }

    // 2. حذف الشركة (Soft Delete)
    await prisma.insuranceCompany.update({
      where: { id },
      data: { deleted_at: new Date(), is_active: false },
    });

    // 3. حذف جميع المستفيدين النشطين التابعين للشركة (Soft Delete)
    const removed = await prisma.beneficiary.updateMany({
      where: { company_id: id, deleted_at: null },
      data: { deleted_at: new Date() }
    });
    await recordAudit(session, "DELETE_COMPANY", { company_id: id, beneficiaries_soft_deleted: removed.count }, { companyId: id });

    revalidatePath("/admin/companies");
    clearAllCaches(); // TPA-04: إعادة تحميل كاش الشركات فوراً
    return { success: true };
  } catch (error) {
    console.error("Soft delete company error:", error);
    return { error: "تعذر حذف الشركة" };
  }
}

export async function purgeUnusedBeneficiaries(companyId: string) {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin && !session?.is_manager) {
    return { error: "غير مصرح لك بهذه العملية" };
  }

  try {
    // 1. Find all beneficiaries for this company that have zero transactions
    const beneficiaries = await prisma.beneficiary.findMany({
      where: {
        company_id: companyId,
        transactions: {
          none: {}
        }
      },
      select: { id: true }
    });

    const ids = beneficiaries.map((b) => b.id);

    if (ids.length === 0) {
      return { success: true, count: 0, message: "لا يوجد مستفيدون بدون حركات لهذه الشركة." };
    }

    // 2. Perform deletion in a transaction to ensure database integrity
    await prisma.$transaction([
      prisma.notification.deleteMany({
        where: { beneficiary_id: { in: ids } }
      }),
      prisma.claim.deleteMany({
        where: { beneficiary_id: { in: ids } }
      }),
      prisma.beneficiary.deleteMany({
        where: { id: { in: ids } }
      })
    ]);

    await recordAudit(session, "PURGE_UNUSED_BENEFICIARIES", { company_id: companyId, permanently_deleted: ids.length, beneficiary_ids: ids }, { companyId });
    revalidatePath("/admin/companies");
    return { success: true, count: ids.length };
  } catch (error) {
    console.error("Purge unused beneficiaries error:", error);
    return { error: "تعذر تنظيف وتطهير المستفيدين غير المستخدمين" };
  }
}

/** إظهار/إخفاء الشركة عن حسابات المرافق في كل الخدمات (يبقى ظاهرًا للمدير والموظف). */
export async function setCompanyFacilityVisibility(id: string, visible: boolean) {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin && !hasPermission(session!, "manage_companies")) {
    return { error: "غير مصرح لك بهذه العملية" };
  }
  const result = await prisma.insuranceCompany.updateMany({
    where: { id, deleted_at: null },
    data: { visible_to_facilities: visible },
  });
  if (!result.count) return { error: "الشركة غير موجودة" };
  await recordAudit(session!, "COMPANY_FACILITY_VISIBILITY", { company_id: id, visible_to_facilities: visible }, { companyId: id });
  revalidatePath("/admin/companies");
  clearAllCaches();
  return { success: true };
}
