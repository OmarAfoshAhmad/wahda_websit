import { facilityReportTypeLabel } from "@/lib/facility-report-labels";
import { formatDateTripoli } from "@/lib/datetime";
import type { FacilityReportRow } from "@/lib/facility-reports";

const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FacilityReportTable({ rows }: { rows: FacilityReportRow[] }) {
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300"><tr>
          {["التاريخ", "المستفيد والبطاقة", "الشركة", "نوع الحركة", "المبلغ", "على الشركة", "على المستفيد"].map((title) => <th key={title} className="p-3 text-start">{title}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row) => <tr key={row.id} className="break-inside-avoid">
            <td className="whitespace-nowrap p-3 tabular-nums">{formatDateTripoli(row.created_at)}</td>
            <td className="p-3">{row.beneficiary.name}<span className="block font-mono text-xs text-slate-500" dir="ltr">{row.beneficiary.card_number}</span></td>
            <td className="p-3">{row.company?.name ?? "غير محددة"}</td>
            <td className="p-3">{facilityReportTypeLabel(row.type)}</td>
            <td className="p-3 tabular-nums">{money(row.amount)}</td>
            <td className="p-3 tabular-nums">{money(row.actual_company_share ?? row.amount)}</td>
            <td className="p-3 tabular-nums">{money(row.actual_patient_share)}</td>
          </tr>)}
          {rows.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-slate-500">لا توجد حركات خلال الفترة المحددة</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
