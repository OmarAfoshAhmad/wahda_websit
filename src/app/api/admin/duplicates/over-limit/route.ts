import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import prisma from "@/lib/prisma";
import { requireActiveFacilitySession } from "@/lib/session-guard";
import { roundCurrency } from "@/lib/money";
import { assertCompanyAccessForSession } from "@/lib/company-scope";
import { ACTIVE_PERIOD_TRANSACTION_WHERE, BASE_BALANCE_EXCLUDED_TRANSACTION_TYPES } from "@/lib/base-balance-ledger";

/** يُصدّر المستفيدين الذين تجاوز مصروف رصيدهم الأساسي سقفهم المسجل. */
export async function GET(request: Request) {
  const session = await requireActiveFacilitySession();
  if (!session) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  if (session.role_v2 !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "ممنوع — المبرمجون فقط" }, { status: 403 });
  }
  const companyId = (new URL(request.url).searchParams.get("companyId") ?? "").trim();
  if (!companyId) return NextResponse.json({ error: "يجب تحديد الشركة" }, { status: 400 });
  await assertCompanyAccessForSession(session, companyId);

  // 1) جلب كل المستفيدين مع مجموع حركاتهم الفردية
  const allBeneficiaries = await prisma.beneficiary.findMany({
    where: { deleted_at: null, company_id: companyId },
    select: {
      id: true,
      name: true,
      card_number: true,
      total_balance: true,
      remaining_balance: true,
      status: true,
      transactions: {
        where: {
          is_cancelled: false,
          ...ACTIVE_PERIOD_TRANSACTION_WHERE,
          type: { notIn: [...BASE_BALANCE_EXCLUDED_TRANSACTION_TYPES] },
        },
        select: {
          id: true,
          amount: true,
          actual_company_share: true,
          type: true,
          created_at: true,
          facility: { select: { name: true } },
        },
        orderBy: { created_at: "asc" },
      },
    },
    orderBy: { card_number: "asc" },
  });

  const overLimit = allBeneficiaries
    .map((b) => {
      const spent = roundCurrency(
        b.transactions.reduce((sum, tx) => sum + Number(tx.actual_company_share ?? tx.amount), 0)
      );
      return { ...b, spent };
    })
    .filter((b) => b.spent > Number(b.total_balance));

  // 3) بناء ملف Excel
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WAAD";
  workbook.created = new Date();

  if (overLimit.length === 0) {
    const sheet = workbook.addWorksheet("النتيجة");
    sheet.views = [{ rightToLeft: true }];
    sheet.addRow(["لا يوجد مستفيدون تجاوزوا سقف رصيدهم الأساسي"]);
    const buf = await workbook.xlsx.writeBuffer();
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="over-limit-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      },
    });
  }

  const statusLabels: Record<string, string> = {
    ACTIVE: "فعال",
    SUSPENDED: "موقوف",
    COMPLETED: "مكتمل",
    FINISHED: "مكتمل",
  };

  const typeLabels: Record<string, string> = {
    MEDICINE: "أدوية صرف عام",
    SUPPLIES: "كشف عام",
    IMPORT: "استيراد",
  };

  // --- ورقة الملخص ---
  const summarySheet = workbook.addWorksheet("متجاوزو السقف");
  summarySheet.views = [{ rightToLeft: true }];
  summarySheet.columns = [
    { header: "#", key: "row_num", width: 6 },
    { header: "رقم البطاقة", key: "card_number", width: 24 },
    { header: "اسم المستفيد", key: "name", width: 32 },
    { header: "إجمالي استهلاك الفرد", key: "spent", width: 22 },
    { header: "الحد الأقصى للفرد", key: "limit", width: 20 },
    { header: "الزيادة عن الحد", key: "over", width: 18 },
    { header: "الرصيد الأصلي في النظام", key: "total_balance", width: 24 },
    { header: "الرصيد المتبقي في النظام", key: "remaining", width: 24 },
    { header: "الحالة", key: "status", width: 14 },
    { header: "عدد الحركات", key: "tx_count", width: 14 },
  ];

  const headerStyle: Partial<ExcelJS.Fill> = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFDC2626" },
  };
  summarySheet.getRow(1).fill = headerStyle as ExcelJS.Fill;
  summarySheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };

  overLimit.forEach((b, i) => {
    summarySheet.addRow({
      row_num: i + 1,
      card_number: b.card_number,
      name: b.name,
      spent: b.spent,
      limit: Number(b.total_balance),
      over: roundCurrency(b.spent - Number(b.total_balance)),
      total_balance: Number(b.total_balance),
      remaining: Number(b.remaining_balance),
      status: statusLabels[b.status] ?? b.status,
      tx_count: b.transactions.length,
    });
  });

  // --- ورقة تفاصيل الحركات ---
  const detailSheet = workbook.addWorksheet("تفاصيل حركات المتجاوزين");
  detailSheet.views = [{ rightToLeft: true }];
  detailSheet.columns = [
    { header: "رقم البطاقة", key: "card_number", width: 24 },
    { header: "اسم المستفيد", key: "name", width: 32 },
    { header: "# الحركة", key: "tx_num", width: 10 },
    { header: "مبلغ الحركة", key: "amount", width: 16 },
    { header: "النوع", key: "type", width: 18 },
    { header: "المرفق", key: "facility", width: 26 },
    { header: "التاريخ", key: "date", width: 14 },
    { header: "إجمالي استهلاك الفرد", key: "cumulative", width: 22 },
  ];

  const detailHeaderStyle: Partial<ExcelJS.Fill> = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF2563EB" },
  };
  detailSheet.getRow(1).fill = detailHeaderStyle as ExcelJS.Fill;
  detailSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };

  for (const b of overLimit) {
    let cumulative = 0;
    b.transactions.forEach((tx, i) => {
      const amount = Number(tx.actual_company_share ?? tx.amount);
      cumulative = roundCurrency(cumulative + amount);
      detailSheet.addRow({
        card_number: b.card_number,
        name: b.name,
        tx_num: i + 1,
        amount,
        type: typeLabels[tx.type] ?? tx.type,
        facility: tx.facility.name,
        date: tx.created_at.toISOString().slice(0, 10),
        cumulative,
      });
    });
  }

  const buf = await workbook.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="over-limit-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    },
  });
}
