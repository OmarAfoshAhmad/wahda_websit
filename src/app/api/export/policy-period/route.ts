import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import prisma from "@/lib/prisma";
import { archiveTransactions, getPeriod, requireArchiveAccess } from "@/lib/policy-archive";
import { TX_TYPE_LABELS } from "@/lib/constants";
import { formatDateTripoli } from "@/lib/datetime";

const STATUS: Record<string, string> = { ACTIVE: "نشط", SUSPENDED: "موقوف", FINISHED: "مكتمل" };

/**
 * تصدير وثيقة مؤرشفة إلى Excel: kind=beneficiaries (أرصدة اللقطة، للإدارة) أو kind=transactions
 * (حركات الوثيقة؛ المرفق يحصل على حركاته فقط).
 */
export async function GET(req: NextRequest) {
  const access = await requireArchiveAccess();
  if (!access) return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  const url = req.nextUrl;
  const period = await getPeriod(url.searchParams.get("period") ?? "");
  if (!period || period.status !== "ARCHIVED") return NextResponse.json({ error: "الوثيقة غير موجودة" }, { status: 404 });
  const kind = url.searchParams.get("kind") === "beneficiaries" ? "beneficiaries" : "transactions";
  const q = (url.searchParams.get("q") ?? "").trim();
  const company = url.searchParams.get("company") ?? "";
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const facility = url.searchParams.get("facility") ?? "";
  const companyIds = access.companyIds ? (company && access.companyIds.includes(company) ? [company] : access.companyIds) : null;

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(kind === "beneficiaries" ? "المستفيدون" : "الحركات", { views: [{ rightToLeft: true }] });

  if (kind === "beneficiaries") {
    if (access.facilityId) return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    const rows = await prisma.beneficiaryPeriodSnapshot.findMany({
      where: {
        policy_period_id: period.id,
        company_id: { in: companyIds ?? [] },
        ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { card_number: { contains: q, mode: "insensitive" } }] } : {}),
      },
      orderBy: { card_number: "asc" },
    });
    const companies = new Map((await prisma.insuranceCompany.findMany({ where: { id: { in: companyIds ?? [] } }, select: { id: true, name: true } })).map((item) => [item.id, item.name]));
    sheet.columns = [
      { header: "رقم البطاقة", key: "card", width: 20 }, { header: "الاسم", key: "name", width: 32 }, { header: "الشركة", key: "company", width: 24 },
      { header: "الحالة", key: "status", width: 10 }, { header: "الرصيد الكلي", key: "total", width: 14 }, { header: "المصروف", key: "spent", width: 14 },
      { header: "المتبقي", key: "remaining", width: 14 }, { header: "استهلاك الخدمات", key: "usage", width: 40 },
    ];
    for (const row of rows) {
      sheet.addRow({
        card: row.card_number, name: row.name, company: companies.get(row.company_id ?? "") ?? "", status: STATUS[row.status] ?? row.status,
        total: Number(row.total_balance), spent: Number(row.spent), remaining: Number(row.remaining_balance),
        usage: Object.entries((row.service_usage ?? {}) as Record<string, number>).map(([key, value]) => `${key}: ${value}`).join(" · "),
      });
    }
  } else {
    const rows = await archiveTransactions(period.id, { facilityId: access.facilityId ? null : (facility || null), facilityIds: access.facilityIds, companyIds, q, from, to, take: 100_000 });
    sheet.columns = [
      { header: "التاريخ", key: "date", width: 12 }, { header: "رقم البطاقة", key: "card", width: 20 }, { header: "المستفيد", key: "name", width: 30 },
      { header: "النوع", key: "type", width: 14 }, { header: "المرفق", key: "facility", width: 26 }, { header: "المبلغ", key: "amount", width: 12 },
      { header: "على الشركة", key: "company", width: 12 }, { header: "على المستفيد", key: "patient", width: 12 }, { header: "ملغاة", key: "cancelled", width: 8 },
    ];
    for (const row of rows) {
      sheet.addRow({
        date: formatDateTripoli(row.created_at), card: row.beneficiary.card_number, name: row.beneficiary.name,
        type: TX_TYPE_LABELS[row.type as keyof typeof TX_TYPE_LABELS] ?? row.type, facility: row.facility.name,
        amount: Number(row.amount), company: Number(row.actual_company_share ?? row.amount), patient: Number(row.actual_patient_share ?? 0),
        cancelled: row.is_cancelled ? "نعم" : "",
      });
    }
  }
  sheet.getRow(1).font = { bold: true };

  const buffer = await workbook.xlsx.writeBuffer();
  const fileName = `${period.name}-${kind === "beneficiaries" ? "المستفيدون" : "الحركات"}.xlsx`;
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}
