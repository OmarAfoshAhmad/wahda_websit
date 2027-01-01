import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireActiveFacilitySession } from "@/lib/session-guard";
import { getStartOfDayTripoli, getEndOfDayTripoli } from "@/lib/datetime";
import { canUseFacilityReports } from "@/lib/facility-report-access";
import { facilityIdsFor } from "@/lib/facility-group";
import type { Session } from "@/lib/permissions";

export { canUseFacilityReports };
export const FACILITY_REPORT_PAGE_SIZE = 50;
export class FacilityReportError extends Error {}
export type FacilityReportAccess = { session: Session; companyIds: string[]; facilityIds: string[] };
export type FacilityReportFilters = { from: string; to: string; companyId: string; page: number };

export async function requireFacilityReportAccess(): Promise<FacilityReportAccess | null> {
  const session = await requireActiveFacilitySession();
  if (!session || !canUseFacilityReports(session)) return null;
  const customs = await prisma.insuranceCompany.findFirst({
    where: { code: "JMR", deleted_at: null },
    select: { id: true },
  });
  return customs ? { session, companyIds: [customs.id], facilityIds: await facilityIdsFor(session) } : null;
}

export function parseFacilityReportFilters(input: { from?: string; to?: string; company?: string; page?: string }, now = new Date()): FacilityReportFilters {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const today = `${part("year")}-${part("month")}-${part("day")}`;
  const defaultDates = !input.from && !input.to;
  const from = input.from?.trim() || (defaultDates ? `${today.slice(0, 7)}-01` : "");
  const to = input.to?.trim() || (defaultDates ? today : "");
  for (const day of [from, to].filter(Boolean)) {
    const date = new Date(`${day}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new FacilityReportError("أدخل تاريخًا صحيحًا للفترة المطلوبة");
    }
  }
  if (from && to && from > to) throw new FacilityReportError("بداية الفترة يجب أن تسبق نهايتها");
  const page = Number(input.page);
  return { from, to, companyId: input.company?.trim() || "", page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1_000_000) : 1 };
}

export function buildFacilityReportWhere(access: FacilityReportAccess, filters: FacilityReportFilters): Prisma.TransactionWhereInput {
  if (filters.companyId && !access.companyIds.includes(filters.companyId)) throw new FacilityReportError("لا تملك صلاحية الوصول إلى الشركة المطلوبة");
  return {
    facility_id: { in: access.facilityIds },
    is_cancelled: false,
    type: { notIn: ["CANCELLATION", "SETTLEMENT"] },
    company_id: filters.companyId || { in: access.companyIds },
    ...(filters.from || filters.to ? { created_at: { ...(filters.from ? { gte: getStartOfDayTripoli(filters.from) } : {}), ...(filters.to ? { lte: getEndOfDayTripoli(filters.to) } : {}) } } : {}),
  };
}

export async function getFacilityReport(access: FacilityReportAccess, filters: FacilityReportFilters, mode: "screen" | "print" | "export" = "screen") {
  const where = buildFacilityReportWhere(access, filters);
  const limit = mode === "print" ? 10000 : 100000;
  return prisma.$transaction(async (tx) => {
    const summary = await tx.transaction.aggregate({ where, _count: { _all: true }, _sum: { amount: true, actual_company_share: true, actual_patient_share: true } });
    const total = summary._count._all;
    if (mode !== "screen" && total > limit) throw new FacilityReportError(`عدد الحركات يتجاوز ${limit.toLocaleString("en")}؛ اختر فترة أقصر أو شركة محددة`);
    const page = Math.min(filters.page, Math.max(1, Math.ceil(total / FACILITY_REPORT_PAGE_SIZE)));
    const legacy = await tx.transaction.aggregate({ where: { ...where, actual_company_share: null }, _sum: { amount: true } });
    const rows = await tx.transaction.findMany({
      where, orderBy: [{ created_at: "asc" }, { id: "asc" }],
      skip: mode === "screen" ? (page - 1) * FACILITY_REPORT_PAGE_SIZE : 0,
      take: mode === "screen" ? FACILITY_REPORT_PAGE_SIZE : limit,
      select: {
        id: true, created_at: true, type: true, amount: true, actual_company_share: true, actual_patient_share: true,
        beneficiary: { select: { name: true, card_number: true } }, company: { select: { name: true } },
      },
    });
    return { rows, total, page, amount: Number(summary._sum.amount ?? 0), companyShare: Number(summary._sum.actual_company_share ?? 0) + Number(legacy._sum.amount ?? 0), patientShare: Number(summary._sum.actual_patient_share ?? 0) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export type FacilityReportRow = Awaited<ReturnType<typeof getFacilityReport>>["rows"][number];
