import { Prisma } from "@prisma/client";
import { getEndOfDayTripoli, getStartOfDayTripoli } from "@/lib/datetime";
import prisma from "@/lib/prisma";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { facilityGroupOf } from "@/lib/facility-group";

export const ARCHIVE_PAGE_SIZE = 50;

/**
 * من يرى أرشيف الوثائق: الإدارة (مبرمج أو صلاحية عرض المستفيدين) ضمن شركاتها،
 * والمرفق يرى حركاته هو فقط في الوثيقة (بدون أرصدة المستفيدين).
 */
export async function requireArchiveAccess() {
  const session = await getSessionWithFreshPermissions();
  if (!session) return null;
  const isFacility = !session.is_admin && !session.is_manager && !session.is_employee;
  if (isFacility) {
    // فرع بلا صلاحية الحركات لا يرى حركات الوثائق السابقة (الموظف يخصم فقط).
    if (session.parent_facility_id && !hasPermission(session, "view_transactions")) return null;
    // المرفق الرئيسي يرى حركات فروعه أيضًا؛ الفرع حركاته وحدها.
    const facilityIds = (await facilityGroupOf(session)).map((member) => member.id);
    return { session, facilityId: session.id, facilityIds: facilityIds as string[] | null, companyIds: null as string[] | null };
  }
  if (!session.is_admin && !hasPermission(session, "view_beneficiaries")) return null;
  return { session, facilityId: null as string | null, facilityIds: null as string[] | null, companyIds: await getAllowedCompanyIds(session) };
}

export type ArchiveAccess = NonNullable<Awaited<ReturnType<typeof requireArchiveAccess>>>;

export async function getPeriod(periodId: string) {
  return prisma.policyPeriod.findUnique({ where: { id: periodId } });
}

/** ملخص الوثيقة لكل شركة من اللقطات (للإدارة). */
export async function archiveCompanySummary(periodId: string, companyIds: string[]) {
  return prisma.$queryRaw<Array<{ company_id: string | null; company_name: string | null; beneficiaries: number; total: number; spent: number; remaining: number; usage: Record<string, number> | null }>>`
    SELECT s.company_id, c.name AS company_name, COUNT(*)::int AS beneficiaries,
           SUM(s.total_balance)::float8 AS total, SUM(s.spent)::float8 AS spent, SUM(s.remaining_balance)::float8 AS remaining,
           (SELECT jsonb_object_agg(k, v) FROM (
              SELECT e.key AS k, SUM((e.value)::text::float8) AS v
              FROM "BeneficiaryPeriodSnapshot" s2, jsonb_each(COALESCE(s2.service_usage, '{}'::jsonb)) e
              WHERE s2.policy_period_id = ${periodId} AND s2.company_id IS NOT DISTINCT FROM s.company_id
              GROUP BY e.key) agg) AS usage
    FROM "BeneficiaryPeriodSnapshot" s
    LEFT JOIN "InsuranceCompany" c ON c.id = s.company_id
    WHERE s.policy_period_id = ${periodId} AND s.company_id IN (${Prisma.join(companyIds.length ? companyIds : ["-"])})
    GROUP BY s.company_id, c.name
    ORDER BY c.name
  `;
}

/** بحث المستفيدين في لقطة الوثيقة (بالاسم أو البطاقة) مع ترقيم الصفحات. */
export async function archiveBeneficiaries(periodId: string, companyIds: string[], input: { q?: string; companyId?: string; page?: number }) {
  const q = (input.q ?? "").trim();
  const where: Prisma.BeneficiaryPeriodSnapshotWhereInput = {
    policy_period_id: periodId,
    company_id: input.companyId && companyIds.includes(input.companyId) ? input.companyId : { in: companyIds },
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { card_number: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const page = Math.max(1, input.page ?? 1);
  const [rows, total] = await Promise.all([
    prisma.beneficiaryPeriodSnapshot.findMany({ where, orderBy: { card_number: "asc" }, skip: (page - 1) * ARCHIVE_PAGE_SIZE, take: ARCHIVE_PAGE_SIZE }),
    prisma.beneficiaryPeriodSnapshot.count({ where }),
  ]);
  return { rows, total, page };
}

/** حركات الوثيقة: لمستفيد (كشفه) أو لمرفق (تقريره)، مرتبة زمنيًا. */
export async function archiveTransactions(periodId: string, filter: { beneficiaryId?: string; facilityId?: string | null; facilityIds?: string[] | null; companyIds?: string[] | null; q?: string; take?: number; from?: string; to?: string }) {
  const q = (filter.q ?? "").trim();
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = filter.from && day.test(filter.from) ? getStartOfDayTripoli(filter.from) : null;
  const to = filter.to && day.test(filter.to) ? getEndOfDayTripoli(filter.to) : null;
  return prisma.transaction.findMany({
    where: {
      policy_period_id: periodId,
      ...(filter.beneficiaryId ? { beneficiary_id: filter.beneficiaryId } : {}),
      ...(filter.facilityIds ? { facility_id: { in: filter.facilityIds } } : filter.facilityId ? { facility_id: filter.facilityId } : {}),
      ...(filter.companyIds ? { company_id: { in: filter.companyIds } } : {}),
      ...(from || to ? { created_at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(q ? { beneficiary: { OR: [{ name: { contains: q, mode: "insensitive" } }, { card_number: { contains: q, mode: "insensitive" } }] } } : {}),
    },
    orderBy: [{ created_at: "asc" }, { id: "asc" }],
    take: filter.take ?? 5000,
    select: {
      id: true, created_at: true, amount: true, type: true, service_category: true, is_cancelled: true,
      actual_company_share: true, actual_patient_share: true,
      facility: { select: { name: true } },
      beneficiary: { select: { id: true, name: true, card_number: true } },
    },
  });
}
