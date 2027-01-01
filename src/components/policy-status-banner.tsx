"use client";

import { AlertCircle, Calendar } from "lucide-react";
import { formatDateTripoli } from "@/lib/datetime";

export type PolicyStatusView = { periodName: string | null; startsOn: string | null; endsOn: string | null; expired: boolean; blocked: boolean } | null | undefined;

const day = (isoDate: string) => formatDateTripoli(`${isoDate}T12:00:00Z`);

/** يُعرض قبل الخصم: تواريخ وثيقة الشركة، وتحذير أحمر إن كانت منتهية أو مغلقة أمام هذا الحساب. */
export function PolicyStatusBanner({ status }: { status: PolicyStatusView }) {
  const range = status?.startsOn && status.endsOn ? `من ${day(status.startsOn)} إلى ${day(status.endsOn)}` : null;

  if (status && (status.expired || status.blocked)) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 text-sm font-bold text-red-700 dark:border-red-900/40 dark:bg-red-900/10 dark:text-red-400">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p>{status.expired ? "الوثيقة منتهية" : "الوثيقة مغلقة ريثما تنتهي الإجراءات"}{status.blocked ? " — لا يمكن إجراء خصم جديد" : " — الإدخال متاح لك لأنك من الإدارة"}</p>
          {range && <p className="mt-0.5 text-xs font-bold">{status.periodName ? `${status.periodName}: ` : ""}{range}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-slate-100 bg-slate-50/50 px-3 py-2 text-[11px] font-bold text-slate-500 dark:border-slate-800 dark:bg-slate-800/20">
      <Calendar className="h-3.5 w-3.5 shrink-0 text-teal-600" />
      <span>{range ? `الوثيقة السارية${status?.periodName ? ` (${status.periodName})` : ""}: ${range}` : `الوثيقة: السنة الميلادية ${new Date().getFullYear()} (لا وثيقة محددة للجهة)`}</span>
    </div>
  );
}
