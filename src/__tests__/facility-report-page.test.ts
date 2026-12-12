// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({ access: vi.fn(), report: vi.fn(), companies: vi.fn() }));
vi.mock("@/components/shell", () => ({ Shell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/print-button", () => ({ PrintButton: () => "طباعة الكشف" }));
vi.mock("@/lib/prisma", () => ({ default: { insuranceCompany: { findMany: mocks.companies } } }));
vi.mock("@/lib/facility-reports", async (original) => ({ ...await original<object>(), requireFacilityReportAccess: mocks.access, getFacilityReport: mocks.report }));
vi.mock("@/lib/session-guard", () => ({ requireActiveFacilitySession: vi.fn() }));

import Page from "@/app/my-reports/page";
import { FacilityReportError } from "@/lib/facility-reports";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ session: { id: "facility-a", name: "صيدلية الاختبار" }, companyIds: ["company-a"] });
  mocks.companies.mockResolvedValue([{ id: "company-a", name: "شركة الاختبار" }]);
  mocks.report.mockResolvedValue({ rows: [], total: 120, page: 2, amount: 1000, companyShare: 800, patientShare: 200 });
});

describe("facility report page", () => {
  it("offers company/date filters, full totals, Excel and full print without document selection", async () => {
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ from: "2026-12-01", to: "2026-12-12", company: "company-a", page: "2" }) }));
    expect(html).toContain("تقاريري"); expect(html).toContain("1,000.00");
    expect(html).toContain('src="/logo.png"'); expect(html).toContain('src="/waad-logo.png"');
    expect(html).toContain("/api/export/facility-report?from=2026-12-01&amp;to=2026-12-12&amp;company=company-a");
    expect(html).toContain("print=1"); expect(html).toContain("صفحات التقرير");
    expect(html).not.toContain("وثيقة"); expect(html).not.toContain("policy_period");
  });

  it("uses full print mode and excludes pagination from the printable report", async () => {
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ from: "2026-12-01", to: "2026-12-12", print: "1", page: "3" }) }));
    expect(mocks.report).toHaveBeenCalledWith(expect.anything(), expect.anything(), "print");
    expect(html).toContain('id="printable-report"'); expect(html).not.toContain("صفحات التقرير");
  });

  it("shows input and oversized-print errors without offering a partial report", async () => {
    mocks.report.mockRejectedValue(new FacilityReportError("اختر فترة أقصر"));
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ print: "1" }) }));
    expect(html).toContain("اختر فترة أقصر"); expect(html).not.toContain('id="printable-report"'); expect(html).not.toContain("تصدير Excel");
  });
});
