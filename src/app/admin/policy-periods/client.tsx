"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Archive, Loader2 } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { openNewPolicyPeriod, previewNewPolicyPeriod, revertPolicyPeriodOpening, updateActivePolicyPeriod } from "@/app/actions/policy-periods";
import { formatDateTripoli } from "@/lib/datetime";

type Period = { id: string; name: string; startsOn: string; endsOn: string; status: "ACTIVE" | "ARCHIVED"; archivedAt: string | null; archivedBy: string | null; transactions: number; snapshots: number };
type Preview = Extract<Awaited<ReturnType<typeof previewNewPolicyPeriod>>, { companies: unknown }>;

const money = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const day = (iso: string) => formatDateTripoli(`${iso}T12:00:00Z`);

export function PolicyPeriodsClient({ periods }: { periods: Period[] }) {
  const router = useRouter();
  const active = periods.find((period) => period.status === "ACTIVE");
  const [busy, startBusy] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [edit, setEdit] = useState({ name: active?.name ?? "", startsOn: active?.startsOn ?? "", endsOn: active?.endsOn ?? "" });
  const [next, setNext] = useState({ name: "", startsOn: "", endsOn: "", confirmName: "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [revertName, setRevertName] = useState("");
  const canRevert = Boolean(active && active.transactions === 0 && periods.some((period) => period.status === "ARCHIVED"));

  const run = (action: () => Promise<{ error?: string }>, done: string, after?: () => void) => {
    setMessage(null);
    startBusy(async () => {
      const result = await action();
      if (result.error) { setMessage({ ok: false, text: result.error }); return; }
      setMessage({ ok: true, text: done });
      after?.();
      router.refresh();
    });
  };

  const loadPreview = () => {
    setMessage(null);
    startBusy(async () => {
      const result = await previewNewPolicyPeriod({ startsOn: next.startsOn, endsOn: next.endsOn });
      if ("error" in result && result.error) { setMessage({ ok: false, text: result.error }); return; }
      setPreview(result as Preview);
    });
  };

  return (
    <div className="space-y-5">
      {message && <p role={message.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm font-bold ${message.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{message.text}</p>}

      {active && (
        <Card className="space-y-3 p-4">
          <h2 className="text-lg font-black">الوثيقة الحالية</h2>
          <p className="text-sm text-slate-500">{active.transactions.toLocaleString("en")} حركة</p>
          <form className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]" onSubmit={(event) => { event.preventDefault(); run(() => updateActivePolicyPeriod(edit), "حُفظت الوثيقة الحالية"); }}>
            <Input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} placeholder="اسم الوثيقة" aria-label="اسم الوثيقة الحالية" />
            <label className="flex items-center gap-1 text-xs font-bold">من<Input type="date" value={edit.startsOn} onChange={(event) => setEdit({ ...edit, startsOn: event.target.value })} dir="ltr" className="w-40" /></label>
            <label className="flex items-center gap-1 text-xs font-bold">إلى<Input type="date" value={edit.endsOn} onChange={(event) => setEdit({ ...edit, endsOn: event.target.value })} dir="ltr" className="w-40" /></label>
            <Button type="submit" disabled={busy}>حفظ</Button>
          </form>
          {canRevert && (
            <form className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-950/30" onSubmit={(event) => { event.preventDefault(); if (window.confirm(`التراجع عن فتح «${active.name}» وإعادة الوثيقة السابقة بأرصدتها؟`)) run(() => revertPolicyPeriodOpening(revertName), "أُلغيت الوثيقة الجديدة وأُعيدت السابقة بأرصدتها", () => setRevertName("")); }}>
              <span className="font-bold text-amber-900">لم تُسجَّل أي حركة على هذه الوثيقة بعد، فيمكن التراجع عن فتحها. اكتب اسمها للتأكيد:</span>
              <Input value={revertName} onChange={(event) => setRevertName(event.target.value)} placeholder={active.name} className="w-48" aria-label="تأكيد التراجع" />
              <Button type="submit" variant="outline" disabled={busy || revertName.trim() !== active.name}>تراجع عن الفتح</Button>
            </form>
          )}
        </Card>
      )}

      <Card className="space-y-3 border-amber-200 p-4 dark:border-amber-900">
        <h2 className="text-lg font-black">فتح وثيقة جديدة</h2>
        <p className="text-sm text-slate-500">تُؤرشف الوثيقة الحالية بلقطة لرصيد كل مستفيد، وتبدأ الجديدة بأرصدة كاملة حسب السقف العام لكل شركة. الحركات القديمة لا تُحذف وتبقى في الأرشيف.</p>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          <Input value={next.name} onChange={(event) => { setNext({ ...next, name: event.target.value }); setPreview(null); }} placeholder="اسم الوثيقة الجديدة (مثال: وثيقة 2027)" aria-label="اسم الوثيقة الجديدة" />
          <label className="flex items-center gap-1 text-xs font-bold">من<Input type="date" value={next.startsOn} onChange={(event) => { setNext({ ...next, startsOn: event.target.value }); setPreview(null); }} dir="ltr" className="w-40" /></label>
          <label className="flex items-center gap-1 text-xs font-bold">إلى<Input type="date" value={next.endsOn} onChange={(event) => { setNext({ ...next, endsOn: event.target.value }); setPreview(null); }} dir="ltr" className="w-40" /></label>
          <Button type="button" variant="outline" disabled={busy || !next.startsOn || !next.endsOn} onClick={loadPreview}>{busy && !preview ? <Loader2 className="h-4 w-4 animate-spin" /> : "معاينة"}</Button>
        </div>

        {preview && (
          <div className="space-y-3">
            {preview.warnings.map((warning) => <p key={warning} className="flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {warning}</p>)}
            <p className="text-sm">سيُؤرشف <strong>{preview.active.name}</strong> ({preview.active.transactions.toLocaleString("en")} حركة)، ويُجدَّد رصيد <strong>{preview.totals.beneficiaries.toLocaleString("en")}</strong> مستفيد.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="bg-slate-50 text-slate-500 dark:bg-slate-800"><th className="p-2 text-start">الشركة</th><th className="p-2 text-end">المستفيدون</th><th className="p-2 text-end">المصروف في الوثيقة الحالية</th><th className="p-2 text-end">الرصيد الجديد للفرد</th></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {preview.companies.map((row) => (
                    <tr key={row.company_id ?? "none"}><td className="p-2">{row.company_name ?? "بلا شركة"}</td><td className="p-2 text-end tabular-nums">{row.beneficiaries.toLocaleString("en")}</td><td className="p-2 text-end tabular-nums">{money(row.spent)}</td><td className="p-2 text-end font-bold tabular-nums">{money(row.new_balance)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">الرصيد الجديد = السقف العام للشركة، أو الرصيد الابتدائي ({money(preview.initialBalance)}) إن لم يُحدد. عدّل السقوف من «شركات التأمين» و«سياسات التأمين» قبل الفتح أو بعده. المستفيد الموقوف يبقى موقوفًا.</p>
            <form className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3 dark:bg-rose-950/30" onSubmit={(event) => { event.preventDefault(); run(() => openNewPolicyPeriod(next), "فُتحت الوثيقة الجديدة وأُرشفت السابقة", () => { setPreview(null); setNext({ name: "", startsOn: "", endsOn: "", confirmName: "" }); }); }}>
              <span className="text-sm font-bold text-rose-800">للتنفيذ اكتب اسم الوثيقة الجديدة:</span>
              <Input value={next.confirmName} onChange={(event) => setNext({ ...next, confirmName: event.target.value })} placeholder={next.name} className="w-56" aria-label="تأكيد اسم الوثيقة" />
              <Button type="submit" disabled={busy || !next.name.trim() || next.confirmName.trim() !== next.name.trim()} className="bg-rose-600 text-white">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "فتح الوثيقة الجديدة"}</Button>
            </form>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Archive className="h-5 w-5" /> كل الوثائق</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-slate-500"><th className="p-2 text-start">الوثيقة</th><th className="p-2 text-start">السريان</th><th className="p-2 text-start">الحالة</th><th className="p-2 text-end">الحركات</th><th className="p-2 text-end">لقطات المستفيدين</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {periods.map((period) => (
              <tr key={period.id}>
                <td className="p-2 font-bold">{period.status === "ARCHIVED" ? <a href={`/archive/${period.id}`} className="text-primary underline">{period.name}</a> : period.name}</td>
                <td className="p-2 tabular-nums">{day(period.startsOn)} — {day(period.endsOn)}</td>
                <td className="p-2">{period.status === "ACTIVE" ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">نشطة</span> : <span className="text-xs text-slate-500">مؤرشفة{period.archivedAt ? ` ${formatDateTripoli(period.archivedAt)}` : ""}{period.archivedBy ? ` · ${period.archivedBy}` : ""}</span>}</td>
                <td className="p-2 text-end tabular-nums">{period.transactions.toLocaleString("en")}</td>
                <td className="p-2 text-end tabular-nums">{period.snapshots.toLocaleString("en")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
