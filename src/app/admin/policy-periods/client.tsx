"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Archive, Loader2 } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { archivePreviousPolicyNames, openNewPolicyPeriod, previewNewPolicyPeriod, revertPolicyPeriodOpening, updateActivePolicyPeriod } from "@/app/actions/policy-periods";
import { formatDateTripoli } from "@/lib/datetime";

type Period = { id: string; companyId: string | null; companyName: string; name: string; startsOn: string; endsOn: string; status: "ACTIVE" | "ARCHIVED"; archivedAt: string | null; archivedBy: string | null; transactions: number; snapshots: number; postOpenTransactions: number };
type Preview = Extract<Awaited<ReturnType<typeof previewNewPolicyPeriod>>, { active: unknown }>;

const money = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const day = (isoDate: string) => formatDateTripoli(`${isoDate}T12:00:00Z`);
const EMPTY_NEXT = { name: "", startsOn: "", endsOn: "", confirmName: "", startFresh: false };

/** وثائق كل جهة: اختيار الجهة ثم تعديل وثيقتها الحالية أو فتح وثيقة جديدة لها وحدها. */
export function PolicyPeriodsClient({ periods }: { periods: Period[] }) {
  const router = useRouter();
  const activeByCompany = useMemo(() => periods.filter((period) => period.status === "ACTIVE" && period.companyId), [periods]);
  const [companyId, setCompanyId] = useState("");
  const [soonCutoff] = useState(() => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  const active = activeByCompany.find((period) => period.companyId === companyId);
  const companyPeriods = periods.filter((period) => period.companyId === companyId);
  const [busy, startBusy] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [edit, setEdit] = useState({ name: "", startsOn: "", endsOn: "" });
  const [next, setNext] = useState(EMPTY_NEXT);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [revertName, setRevertName] = useState("");
  const canRevert = Boolean(active && active.postOpenTransactions === 0 && companyPeriods.some((period) => period.status === "ARCHIVED"));

  const choose = (id: string) => {
    setCompanyId(id);
    const period = activeByCompany.find((item) => item.companyId === id);
    setEdit({ name: period?.name ?? "", startsOn: period?.startsOn ?? "", endsOn: period?.endsOn ?? "" });
    setNext(EMPTY_NEXT);
    setPreview(null);
    setRevertName("");
    setMessage(null);
  };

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
      const result = await previewNewPolicyPeriod({ companyId, startsOn: next.startsOn, endsOn: next.endsOn });
      if ("error" in result && result.error) { setMessage({ ok: false, text: result.error }); return; }
      setPreview(result as Preview);
    });
  };

  return (
    <div className="space-y-5">
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-black">وثائق الجهات</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-50 text-slate-500 dark:bg-slate-800"><th className="p-2 text-start">الجهة</th><th className="p-2 text-start">الوثيقة الحالية</th><th className="p-2 text-start">السريان</th><th className="p-2 text-end">الحركات</th><th className="p-2" /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {activeByCompany.map((period) => {
                const ending = period.endsOn <= soonCutoff;
                return (
                  <tr key={period.id} className={period.companyId === companyId ? "bg-primary/5" : ""}>
                    <td className="p-2 font-bold">{period.companyName}</td>
                    <td className="p-2">{period.name}</td>
                    <td className={`p-2 tabular-nums ${ending ? "font-bold text-amber-700" : ""}`}>{day(period.startsOn)} — {day(period.endsOn)}{ending ? " (تنتهي قريبًا)" : ""}</td>
                    <td className="p-2 text-end tabular-nums">{period.transactions.toLocaleString("en")}</td>
                    <td className="p-2 text-end"><Button type="button" variant="outline" className="h-8 px-3 text-xs" onClick={() => choose(period.companyId!)}>إدارة</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {message && <p role={message.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm font-bold ${message.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{message.text}</p>}

      {active && (
        <>
          <Card className="space-y-3 p-4">
            <h2 className="text-lg font-black">{active.companyName}: الوثيقة الحالية</h2>
            <form className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]" onSubmit={(event) => { event.preventDefault(); run(() => updateActivePolicyPeriod({ companyId, ...edit }), "حُفظت الوثيقة الحالية"); }}>
              <Input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} placeholder="اسم الوثيقة" aria-label="اسم الوثيقة الحالية" />
              <label className="flex items-center gap-1 text-xs font-bold">من<Input type="date" value={edit.startsOn} onChange={(event) => setEdit({ ...edit, startsOn: event.target.value })} dir="ltr" className="w-40" /></label>
              <label className="flex items-center gap-1 text-xs font-bold">إلى<Input type="date" value={edit.endsOn} onChange={(event) => setEdit({ ...edit, endsOn: event.target.value })} dir="ltr" className="w-40" /></label>
              <Button type="submit" disabled={busy}>حفظ</Button>
            </form>
            {canRevert && (
              <form className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-950/30" onSubmit={(event) => { event.preventDefault(); if (window.confirm(`التراجع عن فتح «${active.name}» لـ ${active.companyName} وإعادة الوثيقة السابقة بأرصدتها؟`)) run(() => revertPolicyPeriodOpening(companyId, revertName), "أُلغيت الوثيقة الجديدة وأُعيدت السابقة بأرصدتها", () => setRevertName("")); }}>
                <span className="font-bold text-amber-900">لم تُسجَّل أي حركة على هذه الوثيقة بعد، فيمكن التراجع عن فتحها. اكتب اسمها للتأكيد:</span>
                <Input value={revertName} onChange={(event) => setRevertName(event.target.value)} placeholder={active.name} className="w-48" aria-label="تأكيد التراجع" />
                <Button type="submit" variant="outline" disabled={busy || revertName.trim() !== active.name}>تراجع عن الفتح</Button>
              </form>
            )}
          </Card>

          <Card className="space-y-2 p-4">
            <h2 className="text-lg font-black">أرشفة أسماء الوثيقة السابقة</h2>
            <p className="text-sm text-slate-500">تؤرشف من كان في الوثيقة السابقة ولم تُسجَّل له حركة في الوثيقة الحالية. الأسماء المضافة حديثًا ومن له حركة هذه الوثيقة لا يتأثرون، وتبقى الأسماء المؤرشفة في الأرشيف وسلة المحذوفات.</p>
            <Button type="button" variant="outline" disabled={busy} onClick={() => {
              setMessage(null);
              startBusy(async () => {
                const result = await archivePreviousPolicyNames(companyId, false);
                if ("error" in result && result.error) { setMessage({ ok: false, text: result.error }); return; }
                if (!("toArchive" in result) || result.toArchive === 0) { setMessage({ ok: true, text: "لا توجد أسماء قابلة للأرشفة" }); return; }
                if (!window.confirm(`أرشفة ${result.toArchive} اسمًا من ${result.previous} (يبقى ${result.remaining} نشطًا)؟`)) return;
                const done = await archivePreviousPolicyNames(companyId, true);
                if ("error" in done && done.error) { setMessage({ ok: false, text: done.error }); return; }
                setMessage({ ok: true, text: "أُرشفت أسماء الوثيقة السابقة" });
                router.refresh();
              });
            }}>أرشفة الأسماء القديمة</Button>
          </Card>

          <Card className="space-y-3 border-amber-200 p-4 dark:border-amber-900">
            <h2 className="text-lg font-black">فتح وثيقة جديدة لـ {active.companyName}</h2>
            <p className="text-sm text-slate-500">تُؤرشف وثيقة هذه الجهة وحدها بلقطة لرصيد كل مستفيد منها، وتتجدد أرصدة مستفيديها فقط حسب السقف العام للجهة. بقية الجهات لا تتأثر.</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
              <Input value={next.name} onChange={(event) => { setNext({ ...next, name: event.target.value }); setPreview(null); }} placeholder="اسم الوثيقة الجديدة (مثال: وثيقة 2027)" aria-label="اسم الوثيقة الجديدة" />
              <label className="flex items-center gap-1 text-xs font-bold">من<Input type="date" value={next.startsOn} onChange={(event) => { setNext({ ...next, startsOn: event.target.value }); setPreview(null); }} dir="ltr" className="w-40" /></label>
              <label className="flex items-center gap-1 text-xs font-bold">إلى<Input type="date" value={next.endsOn} onChange={(event) => { setNext({ ...next, endsOn: event.target.value }); setPreview(null); }} dir="ltr" className="w-40" /></label>
              <Button type="button" variant="outline" disabled={busy || !next.startsOn || !next.endsOn} onClick={loadPreview}>{busy && !preview ? <Loader2 className="h-4 w-4 animate-spin" /> : "معاينة"}</Button>
            </div>

            {preview && (
              <div className="space-y-3">
                {preview.warnings.map((warning) => <p key={warning} className="flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {warning}</p>)}
                <ul className="space-y-1 text-sm">
                  <li>تُؤرشف <strong>{preview.active.name}</strong> ({(preview.active.transactions - preview.moved.transactions).toLocaleString("en")} حركة).</li>
                  {preview.moved.transactions > 0 && <li>تنتقل <strong>{preview.moved.transactions.toLocaleString("en")}</strong> حركة تاريخها من بداية الوثيقة الجديدة فصاعدًا إليها، ويُخصم مصروفها (<strong>{money(preview.moved.spent)} د.ل</strong>) من الرصيد الجديد.</li>}
                  <li>يُجدَّد رصيد <strong>{preview.beneficiaries.toLocaleString("en")}</strong> مستفيد إلى <strong>{money(preview.newBalance)} د.ل</strong> لكل فرد{preview.suspended ? ` (${preview.suspended.toLocaleString("en")} موقوف يبقون موقوفين)` : ""}.</li>
                  <li>المصروف الأساسي في الوثيقة الحالية: <strong>{money(preview.spent)} د.ل</strong> (يبقى في الأرشيف).</li>
                </ul>
                <p className="text-xs text-slate-500">الرصيد الجديد = السقف العام للجهة، أو الرصيد الابتدائي ({money(preview.initialBalance)}) إن لم يُحدد. عدّله من «شركات التأمين» قبل الفتح إن لزم.</p>
                <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="radio" name="carry" checked={!next.startFresh} onChange={() => setNext({ ...next, startFresh: false })} className="mt-1" />
                    <span><strong>نقل الأسماء</strong> إلى الوثيقة الجديدة وتجديد أرصدتهم.</span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="radio" name="carry" checked={next.startFresh} onChange={() => setNext({ ...next, startFresh: true })} className="mt-1" />
                    <span><strong>البدء بأسماء جديدة:</strong> تُؤرشف الأسماء الحالية ({preview.beneficiaries.toLocaleString("en")}) مع حركاتها، فتبقى في الأرشيف والتقارير وتُستعاد من «المحذوفون» عند الحاجة، وتبدأ الوثيقة بقائمة فارغة.</span>
                  </label>
                </div>
                <form className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3 dark:bg-rose-950/30" onSubmit={(event) => { event.preventDefault(); run(() => openNewPolicyPeriod({ companyId, ...next }), `فُتحت ${next.name} لـ ${active.companyName} وأُرشفت السابقة${next.startFresh ? " وبدأت بأسماء جديدة" : ""}`, () => { setPreview(null); setNext(EMPTY_NEXT); }); }}>
                  <span className="text-sm font-bold text-rose-800">للتنفيذ اكتب اسم الوثيقة الجديدة:</span>
                  <Input value={next.confirmName} onChange={(event) => setNext({ ...next, confirmName: event.target.value })} placeholder={next.name} className="w-56" aria-label="تأكيد اسم الوثيقة" />
                  <Button type="submit" disabled={busy || !next.name.trim() || next.confirmName.trim() !== next.name.trim()} className="bg-rose-600 text-white">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "فتح الوثيقة الجديدة"}</Button>
                </form>
              </div>
            )}
          </Card>

          <Card className="p-4">
            <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Archive className="h-5 w-5" /> وثائق {active.companyName}</h2>
            <table className="w-full text-sm">
              <thead><tr className="text-slate-500"><th className="p-2 text-start">الوثيقة</th><th className="p-2 text-start">السريان</th><th className="p-2 text-start">الحالة</th><th className="p-2 text-end">الحركات</th><th className="p-2 text-end">لقطات المستفيدين</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {companyPeriods.map((period) => (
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
        </>
      )}
    </div>
  );
}
