"use server";

import { getPolicyStatus } from "@/lib/policy-status";
import prisma from "@/lib/prisma";
import { orderByIds, rankBeneficiaryIds } from "@/lib/beneficiary-search";
import { requireActiveFacilitySession, hasPermission } from "@/lib/session-guard";
import { checkRateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { assertCompanyAccessForSession, ScopeAccessError } from "@/lib/company-scope";
import { SERVICE_COMPANY_CONFIGS } from "@/app/admin/_service-company/configs";

/**
 * بحث المستفيدين وتفاصيلهم لشاشات الأسنان والبصريات والعلاج الطبيعي (الفروسية لها ملفها لأن فيها أنواع خدمة).
 * القراءة مسموحة لمن يملك صلاحية الخدمة أو صلاحية عرض مستفيديها، وضمن شركات الحساب فقط.
 */
type ServiceKey = keyof typeof SERVICE_COMPANY_CONFIGS;

function serviceConfig(service: string) {
  // القيمة تأتي من العميل: أي شيء خارج الخدمات الثلاث يُرفض
  return Object.prototype.hasOwnProperty.call(SERVICE_COMPANY_CONFIGS, service)
    ? SERVICE_COMPANY_CONFIGS[service as ServiceKey]
    : null;
}

type ReadSession = Parameters<typeof hasPermission>[0];
function canRead(session: ReadSession, cfg: NonNullable<ReturnType<typeof serviceConfig>>) {
  return hasPermission(session, cfg.servicePermission) || hasPermission(session, cfg.viewPermission);
}

/** السقف الافتراضي حين لا تحدد السياسة سقفاً ولا يكون للمستفيد سقف خاص. */
const DEFAULT_CEILING = 3000;

export async function searchServiceBeneficiaries(service: string, query: string, companyId: string) {
  const cfg = serviceConfig(service);
  const session = await requireActiveFacilitySession();
  if (!cfg || !session || !canRead(session, cfg)) return { error: "غير مصرح", items: [] };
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
    // ترتيب بالأقرب (البطاقة ثم الرقم الوظيفي ثم الاسم) بدل الأبجدي، حتى لا يضيع المقصود في الإدخال
    const rankedIds = await rankBeneficiaryIds({ query: q, companyId, statuses: ["ACTIVE", "FINISHED"] });
    const unorderedRows = await prisma.beneficiary.findMany({
      where: {
        company_id: companyId,
        deleted_at: null,
        status: { in: ["ACTIVE", "FINISHED"] },
        company: { is_active: true, deleted_at: null },
        id: { in: rankedIds },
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
              where: { service_type: { code: cfg.code } },
              select: { ceiling_amount: true, coverage_percent: true, frequency_months: true },
            },
          },
        },
      },
      take: 20,
    });
    const rows = orderByIds(unorderedRows, rankedIds);

    return {
      items: rows.map((r) => {
        const policy = r.company?.service_policies?.[0];
        let ceiling = policy?.ceiling_amount !== null && policy?.ceiling_amount !== undefined ? Number(policy.ceiling_amount) : DEFAULT_CEILING;
        let hasCustomCeiling = false;

        const custom = r.custom_ceilings as Record<string, number | null> | null;
        if (custom && typeof custom === "object" && cfg.code in custom) {
          const value = custom[cfg.code];
          ceiling = value === null ? 99999999 : Number(value);
          hasCustomCeiling = true;
        }
        return {
          id: r.id,
          name: r.name,
          card_number: r.card_number,
          status: r.status,
          remaining_balance: ceiling,
          total_balance: ceiling,
          hasCustomCeiling,
        };
      }),
    };
  } catch (error) {
    logger.error("Search company beneficiaries error", { error: String(error) });
    return { error: "تعذر تنفيذ البحث", items: [] };
  }
}

export async function getServiceBeneficiaryDetail(service: string, beneficiaryId: string, companyId: string) {
  const cfg = serviceConfig(service);
  const session = await requireActiveFacilitySession();
  if (!cfg || !session || !canRead(session, cfg)) return { error: "غير مصرح" };

  try {
    await assertCompanyAccessForSession(session, companyId);
    const rawBeneficiary = await prisma.beneficiary.findFirst({
      where: {
        id: beneficiaryId,
        company_id: companyId,
        deleted_at: null,
        company: { is_active: true, deleted_at: null },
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
              where: { service_type: { code: cfg.code } },
              select: { ceiling_amount: true, coverage_percent: true, frequency_months: true },
            },
            // تصنيفات الأسنان الفرعية وتغطيتها (الأسنان فقط)
            ...(cfg.settingsKey ? { [cfg.settingsKey]: true } : {}),
            service_aliases: true,
          },
        },
      },
    });

    // الحقول المشروطة (إعدادات الأسنان) لا يمثلها نوع Prisma المحسوب
    const beneficiary = rawBeneficiary as unknown as {
      id: string; name: string; card_number: string; status: string; custom_ceilings: unknown;
      company: { service_policies?: Array<{ ceiling_amount: unknown; coverage_percent: unknown; frequency_months: number | null }> } & Record<string, unknown> | null;
    } | null;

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

    const consumedWhere = {
      beneficiary_id: beneficiary.id,
      company_id: companyId,
      type: cfg.code,
      is_cancelled: false,
      created_at: { gte: startDate, lte: endDate },
    };
    // العلاج الطبيعي: amount هو عدد الجلسات (الرقم المعتمد)؛ غيره يُحتسب من الاستهلاك من السقف
    const consumed = cfg.sessions
      ? (await prisma.transaction.aggregate({ where: consumedWhere, _sum: { amount: true } }))._sum.amount
      : (await prisma.transaction.aggregate({ where: consumedWhere, _sum: { ceiling_consumed: true } }))._sum.ceiling_consumed;
    const yearlyConsumed = Number(consumed ?? 0);

    let ceiling = policy?.ceiling_amount !== null && policy?.ceiling_amount !== undefined
      ? Number(policy.ceiling_amount)
      : (beneficiary.company ? null : DEFAULT_CEILING);

    let hasCustomCeiling = false;
    const custom = beneficiary.custom_ceilings as Record<string, number | null> | null;
    if (custom && typeof custom === "object" && cfg.code in custom) {
      const value = custom[cfg.code];
      ceiling = value === null ? null : Number(value);
      hasCustomCeiling = true;
    }

    const dynamicRemaining = ceiling === null ? null : Math.max(0, ceiling - yearlyConsumed);
    const dynamicStatus = beneficiary.status === "SUSPENDED"
      ? "SUSPENDED"
      : (dynamicRemaining !== null && dynamicRemaining <= 0 ? "FINISHED" : "ACTIVE");

    const companyData = beneficiary.company ? {
      ...beneficiary.company,
      service_policies: beneficiary.company.service_policies?.map((p) => ({
        ...p,
        ceiling_amount: p.ceiling_amount !== null ? Number(p.ceiling_amount) : null,
        coverage_percent: p.coverage_percent !== null ? Number(p.coverage_percent) : null,
      })),
    } : null;

    return {
      success: true,
      beneficiary: {
        id: beneficiary.id,
        name: beneficiary.name,
        card_number: beneficiary.card_number,
        status: dynamicStatus,
        remaining_balance: dynamicRemaining,
        total_balance: ceiling,
        hasCustomCeiling,
        company: companyData,
        policy_status: await getPolicyStatus(session, companyId),
      },
      yearlyConsumed,
    };
  } catch (error) {
    if (error instanceof ScopeAccessError) return { error: "غير مصرح" };
    logger.error("Get service beneficiary detail error", { error: String(error) });
    return { error: "تعذر جلب تفاصيل المستفيد" };
  }
}
