// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Prisma } from "@prisma/client";
import { FacilityReportPrint } from "@/components/facility-report-print";

const rows = Array.from({ length: 32 }, (_, i) => ({
  id: `tx-${i}`, created_at: new Date("2026-12-05T10:00:00Z"), type: "DENTAL" as const,
  amount: new Prisma.Decimal(100), actual_company_share: new Prisma.Decimal(80), actual_patient_share: new Prisma.Decimal(20),
  beneficiary: { name: `مستفيد الاختبار ${i + 1}`, card_number: `JMR2025${String(i + 1).padStart(5, "0")}` },
  company: { name: "الجمارك" },
}));

describe("unified facility report print", () => {
  it("repeats the branded facility/date header and numbering on every sheet, with totals/signatures only once", () => {
    const html = renderToStaticMarkup(createElement(FacilityReportPrint, { facilityName: "مركز الابتسامة", companyName: "الجمارك", from: "2026-12-01", to: "2026-12-12", printedAt: new Date("2026-12-12T10:00:00Z"), report: { rows, total: 32, amount: 3200, companyShare: 2560, patientShare: 640 } }));
    expect((html.match(/data-statement-page=/g) ?? [])).toHaveLength(3);
    expect((html.match(/Waha Health Care/g) ?? [])).toHaveLength(3);
    expect((html.match(/src="\/logo.png"/g) ?? [])).toHaveLength(3);
    expect((html.match(/src="\/waad-logo.png"/g) ?? [])).toHaveLength(3);
    expect((html.match(/المرفق: مركز الابتسامة/g) ?? [])).toHaveLength(3);
    expect(html).toContain("صفحة 3 من 3");
    expect((html.match(/الإجمالي الكلي/g) ?? [])).toHaveLength(1);
    expect((html.match(/توقيع مسؤول المرفق/g) ?? [])).toHaveLength(1);
    expect(html).toContain("3,200.00"); expect(html).toContain("2,560.00"); expect(html).toContain("640.00");
    for (const row of rows) expect(html).toContain(row.beneficiary.card_number);
    expect(html).toContain("A4 landscape"); expect(html).not.toContain("الرصيد المتبقي");
  });

  it("prints an empty report as a single branded sheet with zero totals", () => {
    const html = renderToStaticMarkup(createElement(FacilityReportPrint, { facilityName: "مرفق", companyName: "كل الشركات", from: "", to: "", report: { rows: [], total: 0, amount: 0, companyShare: 0, patientShare: 0 } }));
    expect((html.match(/data-statement-page=/g) ?? [])).toHaveLength(1);
    expect(html).toContain("لا توجد حركات خلال الفترة المحددة"); expect(html).toContain("صفحة 1 من 1");
  });
});
