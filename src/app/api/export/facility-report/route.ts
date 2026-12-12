import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireFacilityReportAccess, parseFacilityReportFilters, getFacilityReport, FacilityReportError } from "@/lib/facility-reports";
import { checkRateLimit } from "@/lib/rate-limit";
import { formatDateTripoli } from "@/lib/datetime";
import { facilityReportTypeLabel } from "@/lib/facility-report-labels";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  const access = await requireFacilityReportAccess();
  // Facilities cannot receive the generic export_data permission. As with
  // their archive export, view access permits exporting only their own report.
  if (!access) return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  const rateLimitError = await checkRateLimit(`facility-report:${access.session.id}`, "api");
  if (rateLimitError) return NextResponse.json({ error: rateLimitError }, { status: 429 });
  try {
    const params = request.nextUrl.searchParams;
    const filters = parseFacilityReportFilters({ from: params.get("from") ?? undefined, to: params.get("to") ?? undefined, company: params.get("company") ?? undefined });
    const report = await getFacilityReport(access, filters, "export");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("تقرير الحركات", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    sheet.columns = [
      { header: "التاريخ", key: "date", width: 16 }, { header: "رقم البطاقة", key: "card", width: 24 },
      { header: "المستفيد", key: "name", width: 34 }, { header: "الشركة", key: "company", width: 30 },
      { header: "نوع الحركة", key: "type", width: 24 }, { header: "المبلغ (د.ل)", key: "amount", width: 18 },
      { header: "على الشركة (د.ل)", key: "companyShare", width: 18 }, { header: "على المستفيد (د.ل)", key: "patientShare", width: 20 },
    ];
    for (const row of report.rows) sheet.addRow({
      date: formatDateTripoli(row.created_at), card: row.beneficiary.card_number, name: row.beneficiary.name,
      company: row.company?.name ?? "غير محددة", type: facilityReportTypeLabel(row.type),
      amount: Number(row.amount), companyShare: Number(row.actual_company_share ?? row.amount), patientShare: Number(row.actual_patient_share ?? 0),
    });
    sheet.addRow({ name: "الإجمالي", amount: report.amount, companyShare: report.companyShare, patientShare: report.patientShare }).font = { bold: true };
    sheet.getRow(1).font = { bold: true };
    for (const col of [6, 7, 8]) sheet.getColumn(col).numFmt = "#,##0.00";
    const info = workbook.addWorksheet("بيانات التقرير", { views: [{ rightToLeft: true }] });
    info.getColumn(1).width = 25; info.getColumn(2).width = 55;
    info.addRows([["المرفق", access.session.name], ["من", filters.from], ["إلى", filters.to], ["عدد الحركات", report.total], ["الحالة", "الحركات المنفذة غير الملغاة"]]);
    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(new Uint8Array(buffer), { headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`تقاريري-${filters.from}-${filters.to}.xlsx`)}`,
      "Cache-Control": "private, no-store",
    } });
  } catch (error) {
    if (error instanceof FacilityReportError) return NextResponse.json({ error: error.message }, { status: 400 });
    logger.error("Facility report export failed", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "تعذر إصدار التقرير؛ حاول مجددًا" }, { status: 500 });
  }
}
