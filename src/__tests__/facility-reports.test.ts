// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/permissions";

const mocks = vi.hoisted(() => ({ aggregate: vi.fn(), findMany: vi.fn(), session: vi.fn(), allowed: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: { insuranceCompany: { findFirst: mocks.allowed }, $transaction: async (fn: (tx: unknown) => unknown) => fn({ transaction: mocks }) } }));
vi.mock("@/lib/facility-group", () => ({ facilityIdsFor: async (s: { id: string }) => [s.id] }));
vi.mock("@/lib/session-guard", () => ({ requireActiveFacilitySession: mocks.session }));

import { buildFacilityReportWhere, canUseFacilityReports, getFacilityReport, parseFacilityReportFilters, requireFacilityReportAccess } from "@/lib/facility-reports";

const session = { id: "facility-a", name: "مرفق", role: "FACILITY", role_v2: "FACILITY", is_admin: false, is_manager: false, is_employee: false, manager_permissions: null } as Session;
const access = { session, companyIds: ["company-a"], facilityIds: ["facility-a", "branch-a"] };

beforeEach(() => { vi.clearAllMocks(); });

describe("facility reports", () => {
  it("uses Tripoli dates and rejects invalid or reversed dates", () => {
    const filters = parseFacilityReportFilters({ from: "2026-12-01", to: "2026-12-12" });
    expect(buildFacilityReportWhere(access, filters)).toMatchObject({ created_at: { gte: new Date("2026-11-30T22:00:00Z"), lte: new Date("2026-12-12T21:59:59.999Z") } });
    for (const input of [{ from: "2026-02-30" }, { to: "garbage" }, { from: "2026-12-12", to: "2026-12-01" }]) expect(() => parseFacilityReportFilters(input)).toThrow();
    expect(parseFacilityReportFilters({}, new Date("2026-12-31T23:00:00Z"))).toMatchObject({ from: "2027-01-01", to: "2027-01-01" });
  });

  it("scopes records to the facility and Customs across every policy period", () => {
    const where = buildFacilityReportWhere(access, parseFacilityReportFilters({ from: "2026-01-01", to: "2027-12-31" }));
    expect(where).toMatchObject({ facility_id: { in: ["facility-a", "branch-a"] }, is_cancelled: false, type: { notIn: ["CANCELLATION", "SETTLEMENT"] }, company_id: { in: access.companyIds } });
    expect(where).not.toHaveProperty("OR");
    expect(JSON.stringify(where)).not.toContain("policy_period");
    expect(() => buildFacilityReportWhere(access, parseFacilityReportFilters({ company: "company-other" }))).toThrow();
    expect(buildFacilityReportWhere(access, parseFacilityReportFilters({ company: "company-a" }))).toMatchObject({ company_id: "company-a" });
  });

  it("denies non-facility accounts and missing sessions", async () => {
    expect(canUseFacilityReports(session)).toBe(false);
    expect(canUseFacilityReports({ ...session, role_v2: "SUPER_ADMIN", is_admin: true })).toBe(false);
    mocks.session.mockResolvedValue(null);
    expect(await requireFacilityReportAccess()).toBeNull();
    expect(mocks.allowed).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue(session);
    expect(await requireFacilityReportAccess()).toBeNull();
    expect(mocks.allowed).not.toHaveBeenCalled();

    const authorized = { ...session, manager_permissions: { view_customs_facility_reports: true } as Session["manager_permissions"] };
    mocks.session.mockResolvedValue(authorized);
    mocks.allowed.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "company-a" });
    expect(await requireFacilityReportAccess()).toBeNull();
    expect(await requireFacilityReportAccess()).toMatchObject({ session: authorized, companyIds: ["company-a"], facilityIds: ["facility-a"] });
    expect(mocks.allowed).toHaveBeenCalledWith({ where: { code: "JMR", deleted_at: null }, select: { id: true } });
  });

  it("paginates rows but computes totals across the complete result, including legacy share fallback", async () => {
    mocks.aggregate.mockResolvedValueOnce({ _count: { _all: 120 }, _sum: { amount: 1000, actual_company_share: 700, actual_patient_share: 100 } }).mockResolvedValueOnce({ _sum: { amount: 200 } });
    mocks.findMany.mockResolvedValue([{ id: "active-record" }, { id: "archived-record" }]);
    const result = await getFacilityReport(access, parseFacilityReportFilters({ page: "2" }), "screen");
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 50, take: 50, where: expect.objectContaining({ facility_id: { in: ["facility-a", "branch-a"] } }) }));
    expect(result).toMatchObject({ total: 120, amount: 1000, companyShare: 900, patientShare: 100 });
    expect(result.rows).toHaveLength(2);
  });

  it.each(["print", "export"] as const)("returns all filtered rows in %s mode", async (mode) => {
    mocks.aggregate.mockResolvedValueOnce({ _count: { _all: 120 }, _sum: {} }).mockResolvedValueOnce({ _sum: {} }); mocks.findMany.mockResolvedValue([]);
    await getFacilityReport(access, parseFacilityReportFilters({ page: "3" }), mode);
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: mode === "print" ? 10000 : 100000 }));
  });

  it.each(["print", "export"] as const)("rejects oversized %s reports before fetching partial rows", async (mode) => {
    mocks.aggregate.mockResolvedValueOnce({ _count: { _all: 100001 }, _sum: {} });
    await expect(getFacilityReport(access, parseFacilityReportFilters({}), mode)).rejects.toThrow("فترة أقصر");
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
