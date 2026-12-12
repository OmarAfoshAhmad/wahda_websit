import { formatDateTripoli } from "@/lib/datetime";
import { facilityReportTypeLabel } from "@/lib/facility-report-labels";
import type { FacilityReportRow } from "@/lib/facility-reports";
import { ReportBrand } from "@/components/report-brand";

type Report = { rows: FacilityReportRow[]; total: number; amount: number; companyShare: number; patientShare: number };
type Props = { facilityName: string; companyName: string; from: string; to: string; report: Report; printedAt?: Date };
// Leave room for totals and signatures even when the final sheet is full.
const ROWS_PER_SHEET = 12;
const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string, fallback: string) => value ? formatDateTripoli(`${value}T12:00:00+02:00`) : fallback;

/** One print layout for every facility and service, independent of policy periods. */
export function FacilityReportPrint({ facilityName, companyName, from, to, report, printedAt = new Date() }: Props) {
  const pageCount = Math.max(1, Math.ceil(report.rows.length / ROWS_PER_SHEET));
  return <div id="printable-report" className="unified-movement-statement" dir="rtl">
    <style>{`
      .unified-movement-statement { background: white; color: #0f172a; font-family: var(--font-tajawal), Arial, sans-serif; }
      .unified-movement-statement .statement-sheet { padding: 20px; margin: 0 auto 24px; border-bottom: 2px dashed #cbd5e1; }
      .unified-movement-statement .statement-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 3px solid #0d9488; padding-bottom: 10px; margin-bottom: 12px; }
      .unified-movement-statement .statement-title { font-size: 16px; font-weight: 900; color: #115e59; margin: 0 0 4px; }
      .unified-movement-statement .statement-center { text-align: center; flex: 1; }
      .unified-movement-statement p { margin: 3px 0; font-size: 10px; }
      .unified-movement-statement .statement-meta { text-align: left; font-size: 10px; max-width: 28%; }
      .unified-movement-statement table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10px; }
      .unified-movement-statement th, .unified-movement-statement td { border: 1px solid #94a3b8; padding: 5px 4px; text-align: right; overflow-wrap: anywhere; line-height: 1.4; }
      .unified-movement-statement th { background: #f1f5f9; font-weight: 900; }
      .unified-movement-statement .statement-number { text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .unified-movement-statement .statement-total td { background: #e2e8f0; font-weight: 900; }
      .unified-movement-statement .statement-signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; padding-top: 24px; text-align: center; font-size: 11px; }
      .unified-movement-statement .statement-signature-line { margin: 24px auto 0; width: 75%; border-top: 1px solid #64748b; }
      @media print {
        @page { size: A4 landscape; margin: 10mm 12mm; }
        html, body { background: white !important; }
        #printable-report.unified-movement-statement { position: static !important; width: auto !important; max-width: none !important; padding: 0 !important; margin: 0 !important; }
        #printable-report .statement-sheet { padding: 0 !important; border: 0; margin: 0; break-after: page; }
        #printable-report .statement-sheet:last-child { break-after: auto; }
        #printable-report table { font-size: 10px !important; margin-top: 0; }
        #printable-report th, #printable-report td { padding: 5px 4px !important; font-size: 10px !important; border-color: #64748b !important; }
        #printable-report thead { display: table-header-group; }
        #printable-report tr, #printable-report .statement-heading, #printable-report .statement-signatures { break-inside: avoid; }
        #printable-report .statement-title { color: #115e59 !important; }
        #printable-report th, #printable-report .statement-total td { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
      }
    `}</style>
    {Array.from({ length: pageCount }, (_, page) => <section className="statement-sheet" data-statement-page={page + 1} key={page}>
      <div className="statement-heading">
        <ReportBrand />
        <div className="statement-center"><h2 className="statement-title">كشف حركات المرفق</h2><p>الشركة: {companyName}</p><p>الفترة: {day(from, "من البداية")} إلى {day(to, "حتى الآن")}</p></div>
        <div className="statement-meta"><p>المرفق: {facilityName}</p><p>تاريخ الطباعة: {formatDateTripoli(printedAt)}</p><p>صفحة {page + 1} من {pageCount}</p><p>إجمالي الحركات: {report.total.toLocaleString("en")}</p></div>
      </div>
      <table>
        <colgroup>{[3, 19, 14, 14, 9, 10, 10, 10, 11].map((width, i) => <col key={i} style={{ width: `${width}%` }} />)}</colgroup>
        <thead><tr>{["#", "اسم المستفيد", "رقم البطاقة", "الشركة", "نوع الحركة", "قيمة الفاتورة", "حصة الشركة", "حصة المؤمن", "التاريخ"].map((title) => <th key={title}>{title}</th>)}</tr></thead>
        <tbody>
          {report.rows.slice(page * ROWS_PER_SHEET, (page + 1) * ROWS_PER_SHEET).map((row, index) => <tr key={row.id}>
            <td className="statement-number">{page * ROWS_PER_SHEET + index + 1}</td><td>{row.beneficiary.name}</td><td dir="ltr">{row.beneficiary.card_number}</td>
            <td>{row.company?.name ?? "غير محددة"}</td><td>{facilityReportTypeLabel(row.type)}</td>
            <td className="statement-number">{money(row.amount)}</td><td className="statement-number">{money(row.actual_company_share ?? row.amount)}</td><td className="statement-number">{money(row.actual_patient_share)}</td>
            <td className="statement-number">{formatDateTripoli(row.created_at)}</td>
          </tr>)}
          {report.rows.length === 0 && <tr><td colSpan={9}>لا توجد حركات خلال الفترة المحددة</td></tr>}
          {page === pageCount - 1 && <tr className="statement-total"><td colSpan={5}>الإجمالي الكلي ({report.total.toLocaleString("en")} حركة) د.ل</td><td className="statement-number">{money(report.amount)}</td><td className="statement-number">{money(report.companyShare)}</td><td className="statement-number">{money(report.patientShare)}</td><td /></tr>}
        </tbody>
      </table>
      {page === pageCount - 1 && <div className="statement-signatures">{["توقيع مسؤول المرفق", "الختم الرسمي للمرفق", "مراجعة إدارة شؤون التأمين"].map((title) => <div key={title}>{title}<div className="statement-signature-line" /></div>)}</div>}
    </section>)}
  </div>;
}
