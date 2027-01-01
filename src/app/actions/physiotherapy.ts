"use server";

import { getPolicyStatus } from "@/lib/policy-status";
import prisma from "@/lib/prisma";
import { orderByIds, rankBeneficiaryIds } from "@/lib/beneficiary-search";
import { requireActiveFacilitySession, hasPermission } from "@/lib/session-guard";
import { checkRateLimit } from "@/lib/rate-limit";

import { logger } from "@/lib/logger";
import { assertCompanyAccessForSession, ScopeAccessError } from "@/lib/company-scope";

function canReadPhysiotherapy(session: Parameters<typeof hasPermission>[0]) {
  return hasPermission(session, "physiotherapy_services") || hasPermission(session, "view_physiotherapy_beneficiaries");
}

export async function searchCompanyBeneficiaries(query: string, companyId: string) {
  const session = await requireActiveFacilitySession();
  if (!session) {
    return { error: "غير مصرح", items: [] };
  }
  if (!canReadPhysiotherapy(session)) return { error: "غير مصرح", items: [] };
  try {
    await assertCompanyAccessForSession(session, companyId);
  } catch (error) {
    if (error instanceof ScopeAccessError) return { error: "غير مصرح", items: [] };
    throw error;
  }

  const rateLimitError = await checkRateLimit(`search:${session.id}`, "search");
  if (rateLimitError) return { error: rateLimitError, items: [] };

  const q = query.trim();
  if (q.length < 2 || q.length > 100) {
    return { items: [] };
  }

  try {
    // البحث عن مستفيدي هذه الشركة فقط
    // ترتيب بالأقرب (البطاقة ثم الرقم الوظيفي ثم الاسم) بدل الأبجدي، حتى لا يضيع المقصود في الإدخال القصير.
    const rankedIds = await rankBeneficiaryIds({ query: q, companyId, statuses: ["ACTIVE", "FINISHED"] });
    const unorderedRows = await prisma.beneficiary.findMany({
      where: {
        company_id: companyId,
        deleted_at: null,
        status: { in: ["ACTIVE", "FINISHED"] },
        company: { is_active: true, deleted_at: null },
        id: { in: rankedIds }
      },
      select: {
        id: true,
        name: true,
        card_number: true,
        status: true,
        remaining_balance: true,
        total_balance: true,
        custom_ceilings: true,
        company: {
          select: {
            service_policies: {
              where: { service_type: { code: "PHYSIOTHERAPY" } },
              select: { ceiling_amount: true, coverage_percent: true, frequency_months: true }
            }
          }
        }
      },
      take: 20
    });
    const rows = orderByIds(unorderedRows, rankedIds);

    return {
      items: rows.map(r => {
        const policy = r.company?.service_policies?.[0];
        let physiotherapyCeiling = policy?.ceiling_amount !== null && policy?.ceiling_amount !== undefined ? Number(policy.ceiling_amount) : 3000;
        let hasCustomCeiling = false;
        
        if (r.custom_ceilings && typeof r.custom_ceilings === "object" && "PHYSIOTHERAPY" in (r.custom_ceilings as any)) {
          const cVal = (r.custom_ceilings as any).PHYSIOTHERAPY;
          physiotherapyCeiling = cVal === null ? 99999999 : Number(cVal);
          hasCustomCeiling = true;
        }
        return {
          id: r.id,
          name: r.name,
          card_number: r.card_number,
          status: r.status,
          remaining_balance: physiotherapyCeiling,
          total_balance: physiotherapyCeiling,
          hasCustomCeiling,
        };
      })
    };
  } catch (error) {
    logger.error("Search company beneficiaries error", { error: String(error) });
    return { error: "تعذر تنفيذ البحث", items: [] };
  }
}

export async function getPhysiotherapyBeneficiaryDetail(beneficiaryId: string, companyId: string) {
  const session = await requireActiveFacilitySession();
  if (!session) {
    return { error: "غير مصرح" };
  }
  if (!canReadPhysiotherapy(session)) return { error: "غير مصرح" };

  try {
    await assertCompanyAccessForSession(session, companyId);
    const rawBeneficiary = await prisma.beneficiary.findFirst({
      where: {
        id: beneficiaryId,
        company_id: companyId,
        deleted_at: null,
        company: { is_active: true, deleted_at: null }
      },
      select: {
        id: true,
        name: true,
        card_number: true,
        status: true,
        remaining_balance: true,
        total_balance: true,
        custom_ceilings: true,
        company: {
          select: {
            id: true,
            name: true,
            code: true,
            logo: true,
            service_policies: {
              where: { service_type: { code: "PHYSIOTHERAPY" } },
              select: { ceiling_amount: true, coverage_percent: true, frequency_months: true }
            },
            service_aliases: true
          } as any
        }
      }
    });

    const beneficiary = rawBeneficiary as any;

    if (!beneficiary) {
      return { error: "المستفيد غير موجود" };
    }

    const policy = beneficiary.company?.service_policies?.[0];
    const frequencyMonths = policy?.frequency_months || 12;

    // حساب الاستهلاك خلال فترة التغطية (يغطي حتى نهاية العام لضمان ظهور الحركات المستقبلية المدخلة يدوياً)
    const endDate = new Date();
    endDate.setMonth(11, 31); // Dec 31
    endDate.setHours(23, 59, 59, 999);
    
    const startDate = new Date();
    startDate.setMonth(new Date().getMonth() - frequencyMonths);

    const agg = await prisma.transaction.aggregate({
      where: {
        beneficiary_id: beneficiary.id,
        company_id: companyId,
        type: "PHYSIOTHERAPY",
        is_cancelled: false,
        created_at: { gte: startDate, lte: endDate },
      },
      // amount is the authoritative number of sessions. Ignore legacy fractional financial consumption.
      _sum: { amount: true },
    });

    const yearlyConsumed = Number(agg._sum.amount ?? 0);

    let physiotherapyCeiling = policy?.ceiling_amount !== null && policy?.ceiling_amount !== undefined
      ? Number(policy.ceiling_amount)
      : (beneficiary.company ? null : 3000);

    let hasCustomCeiling = false;
    if (beneficiary.custom_ceilings && typeof beneficiary.custom_ceilings === "object" && "PHYSIOTHERAPY" in beneficiary.custom_ceilings) {
      const cVal = (beneficiary.custom_ceilings as any).PHYSIOTHERAPY;
      physiotherapyCeiling = cVal === null ? null : Number(cVal);
      hasCustomCeiling = true;
    }

    const dynamicRemaining = physiotherapyCeiling === null ? null : Math.max(0, physiotherapyCeiling - yearlyConsumed);
    const dynamicStatus = beneficiary.status === "SUSPENDED"
      ? "SUSPENDED"
      : (dynamicRemaining !== null && dynamicRemaining <= 0 ? "FINISHED" : "ACTIVE");

    const companyData = beneficiary.company ? {
      ...beneficiary.company,
      service_policies: beneficiary.company.service_policies?.map((p: any) => ({
        ...p,
        ceiling_amount: p.ceiling_amount !== null ? Number(p.ceiling_amount) : null,
        coverage_percent: p.coverage_percent !== null ? Number(p.coverage_percent) : null,
      }))
    } : null;

    return {
      success: true,
      beneficiary: {
        id: beneficiary.id,
        name: beneficiary.name,
        card_number: beneficiary.card_number,
        status: dynamicStatus,
        remaining_balance: dynamicRemaining,
        total_balance: physiotherapyCeiling,
        hasCustomCeiling,
        company: companyData,
        policy_status: await getPolicyStatus(session, companyId),
      },
      yearlyConsumed
    };
  } catch (error) {
    if (error instanceof ScopeAccessError) return { error: "غير مصرح" };
    logger.error("Get physiotherapy beneficiary detail error", { error: String(error) });
    return { error: "تعذر جلب تفاصيل المستفيد" };
  }
}
