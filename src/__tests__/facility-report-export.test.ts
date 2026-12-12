// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ access: vi.fn(), report: vi.fn(), permission: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/lib/facility-reports", async (original) => ({ ...await original<object>(), requireFacilityReportAccess: mocks.access, getFacilityReport: mocks.report }));
vi.mock("@/lib/session-guard", () => ({ requireActiveFacilitySession: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ hasPermission: mocks.permission, canAccessAdmin: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.rateLimit }));

import { GET } from "@/app/api/export/facility-report/route";
import { FacilityReportError } from "@/lib/facility-reports";
const access = { session: { id: "own-facility", name: "صيدلية الاختبار" }, companyIds: ["own-company"] };

beforeEach(() => { vi.clearAllMocks(); mocks.access.mockResolvedValue(access); mocks.permission.mockReturnValue(true); mocks.rateLimit.mockResolvedValue(null); });
const request = (extra = "") => new NextRequest(`http://localhost/api/export/facility-report?from=2026-12-01&to=2026-12-12${extra}`);

describe("facility report Excel export", () => {
  it("denies unauthenticated/non-facility accounts", async () => {
    mocks.access.mockResolvedValueOnce(null); expect((await GET(request())).status).toBe(403);
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("ignores forged facility/document parameters and writes the full report", async () => {
    mocks.permission.mockReturnValue(false); // Generic export_data is not available to facilities.
    mocks.report.mockResolvedValue({ total: 2, amount: 200, companyShare: 160, patientShare: 40, rows: [
      { id: "old", created_at: new Date("2026-12-01T00:00:00Z"), type: "MEDICINE", amount: 100, actual_company_share: 80, actual_patient_share: 20, beneficiary: { name: "مستفيد سابق", card_number: "CARD1" }, company: { name: "شركة" } },
      { id: "new", created_at: new Date("2026-12-12T00:00:00Z"), type: "PHARMACY", amount: 100, actual_company_share: 80, actual_patient_share: 20, beneficiary: { name: "مستفيد حالي", card_number: "CARD2" }, company: { name: "شركة" } },
    ] });
    const response = await GET(request("&facility_id=other-facility&period=old-policy&company=own-company&page=2"));
    expect(response.status).toBe(200);
    expect(mocks.report).toHaveBeenCalledWith(access, { from: "2026-12-01", to: "2026-12-12", companyId: "own-company", page: 1 }, "export");
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await response.arrayBuffer());
    const sheet = workbook.worksheets[0];
    expect(sheet.getColumn(3).values).toContain("مستفيد سابق"); expect(sheet.getColumn(3).values).toContain("مستفيد حالي");
    expect(sheet.getColumn(5).values).toContain("صيدلية");
    expect(sheet.lastRow?.getCell(6).value).toBe(200);
  });

  it("rejects invalid filters, company scope errors and oversized reports", async () => {
    expect((await GET(new NextRequest("http://localhost/api/export/facility-report?from=2026-02-30")))).toHaveProperty("status", 400);
    mocks.report.mockRejectedValue(new FacilityReportError("اختر فترة أقصر"));
    expect((await GET(request())).status).toBe(400);
  });
});
