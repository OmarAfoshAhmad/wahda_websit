import { TX_TYPE_LABELS } from "@/lib/constants";
import { formatDateTripoli } from "@/lib/datetime";
import type { archiveTransactions } from "@/lib/policy-archive";

const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** جدول حركات وثيقة مؤرشفة (قراءة فقط)؛ الملغاة مشطوبة. */
export function ArchiveTransactionsTable({ rows, showBeneficiary = true }: { rows: Awaited<ReturnType<typeof archiveTransactions>>; showBeneficiary?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="bg-slate-50 text-slate-500 dark:bg-slate-800"><th className="p-2 text-start">التاريخ</th>{showBeneficiary && <th className="p-2 text-start">المستفيد</th>}<th className="p-2 text-start">النوع</th><th className="p-2 text-start">المرفق</th><th className="p-2 text-end">المبلغ</th><th className="p-2 text-end">على الشركة</th><th className="p-2 text-end">على المستفيد</th></tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row) => (
            <tr key={row.id} className={row.is_cancelled ? "text-slate-400 line-through" : ""}>
              <td className="p-2 tabular-nums">{formatDateTripoli(row.created_at)}</td>
              {showBeneficiary && <td className="p-2">{row.beneficiary.name} <span className="font-mono text-xs text-slate-500" dir="ltr">{row.beneficiary.card_number}</span></td>}
              <td className="p-2">{TX_TYPE_LABELS[row.type as keyof typeof TX_TYPE_LABELS] ?? row.type}</td>
              <td className="p-2">{row.facility.name}</td>
              <td className="p-2 text-end tabular-nums">{money(row.amount)}</td>
              <td className="p-2 text-end tabular-nums">{money(row.actual_company_share ?? row.amount)}</td>
              <td className="p-2 text-end tabular-nums">{money(row.actual_patient_share ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
