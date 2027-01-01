import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireActiveFacilitySession } from "@/lib/session-guard";

/** قالب استيراد المستفيدين: الرقم الوظيفي (emp_no) اختياري في آخر عمود. */
export async function GET() {
  const session = await requireActiveFacilitySession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("المستفيدون");
  sheet.views = [{ rightToLeft: true }];
  sheet.columns = [
    { header: "card_number", key: "card_number", width: 22 },
    { header: "name", key: "name", width: 34 },
    { header: "birth_date", key: "birth_date", width: 16 },
    { header: "emp_no", key: "emp_no", width: 14 },
  ];
  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.alignment = { horizontal: "center" };

  // birth_date: تاريخ كامل (1990-01-15) أو السنة فقط (1990). emp_no اختياري: يُملأ إن كان فارغًا ولا يوقف الاستيراد.
  sheet.addRow({ card_number: "LCC2026300001", name: "مستفيد تجريبي", birth_date: "1990-01-15", emp_no: "817" });
  sheet.addRow({ card_number: "LCC2026300001W", name: "مستفيدة تجريبية 2", birth_date: "1969", emp_no: "817" });
  sheet.addRow({ card_number: "LCC2026300002", name: "مستفيد بدون رقم وظيفي", birth_date: "1985", emp_no: "" });
  // نصوص حتى لا يحوّل Excel الأرقام أو السنوات إلى تواريخ
  for (const column of ["card_number", "birth_date", "emp_no"]) sheet.getColumn(column).numFmt = "@";

  const buffer = await workbook.xlsx.writeBuffer();
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=\"beneficiary_import_template.xlsx\"",
    },
  });
}
