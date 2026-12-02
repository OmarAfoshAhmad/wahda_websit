"use client";

import { useState, useTransition } from "react";
import {
  deleteCompanyAttachments, deleteCompanyBeneficiaries, deleteCompanyFully,
  previewCompanyAttachmentsCleanup, previewCompanyBeneficiariesCleanup, previewCompanyFullDelete,
} from "@/app/actions/pharmacy-attachments-cleanup";

type Mode = "images" | "beneficiaries" | "company";
type Preview = { count: number; bytes?: number; skipped?: number };

const INPUT = "h-10 w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-900";
const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

const TEXT: Record<Mode, { title: string; hint: string; button: string }> = {
  images: { title: "حذف صور الصيدلية", hint: "صور البطاقة التأمينية والوصفة المرفقة بحركات الصيدلية تُحذف نهائيًا. الحركات والمبالغ لا تُمس.", button: "حذف الصور نهائيًا" },
  beneficiaries: { title: "حذف أسماء المستفيدين", hint: "المستفيدون بلا حركات يُنقلون إلى سلة المحذوفات (يمكن استعادتهم). من له حركات يُتخطى. «من/إلى» = تاريخ إضافة المستفيد.", button: "حذف المستفيدين" },
  company: { title: "حذف الجهة بالكامل (للمشرف)", hint: "تُحذف الشركة وكل مستفيديها حتى من له حركات (حذف ناعم). الحركات المالية تبقى محفوظة لتقارير المرافق والأرشيف.", button: "حذف الجهة بالكامل" },
};

export function AttachmentsCleanupForm({ companies, mode }: { companies: Array<{ id: string; name: string }>; mode: Mode }) {
  const [companyId, setCompanyId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const company = companies.find((item) => item.id === companyId);
  const reset = () => { setPreview(null); setConfirmName(""); setPassword(""); setError(null); setNotice(null); };

  const check = () => start(async () => {
    setError(null); setNotice(null);
    const result = mode === "images" ? await previewCompanyAttachmentsCleanup({ companyId, from, to })
      : mode === "beneficiaries" ? await previewCompanyBeneficiariesCleanup({ companyId, from, to })
      : await previewCompanyFullDelete({ companyId });
    if ("error" in result && result.error) { setError(result.error); return; }
    if ("count" in result) setPreview({ count: result.count ?? 0, bytes: "bytes" in result ? Number(result.bytes ?? 0) : undefined, skipped: "skipped" in result ? Number(result.skipped ?? 0) : undefined });
  });
  const remove = () => start(async () => {
    setError(null);
    const result = mode === "images" ? await deleteCompanyAttachments({ companyId, from, to, confirmName, password })
      : mode === "beneficiaries" ? await deleteCompanyBeneficiaries({ companyId, from, to, confirmName, password })
      : await deleteCompanyFully({ companyId, confirmName, password });
    if ("error" in result && result.error) { setError(result.error); return; }
    if ("deleted" in result) {
      const n = Number(result.deleted ?? 0).toLocaleString("en");
      reset();
      setNotice(mode === "images" ? `حُذفت ${n} صورة.` : mode === "beneficiaries" ? `حُذف ${n} مستفيد إلى سلة المحذوفات.` : `حُذفت الجهة مع ${n} مستفيد.`);
    }
  });

  const summary = !preview || !company ? null
    : mode === "images" ? `سيُحذف نهائيًا ${preview.count.toLocaleString("en")} صورة (${size(preview.bytes ?? 0)}) لشركة «${company.name}». لا يمكن التراجع.`
    : mode === "beneficiaries" ? `سيُحذف ${preview.count.toLocaleString("en")} مستفيد من «${company.name}»${preview.skipped ? `، ويُتخطى ${preview.skipped.toLocaleString("en")} لهم حركات` : ""}.`
    : `ستُحذف «${company.name}» مع ${preview.count.toLocaleString("en")} مستفيد. حركاتها (${(preview.skipped ?? 0).toLocaleString("en")}) تبقى محفوظة.`;
  const nothing = preview && preview.count === 0 && mode !== "company";

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <div>
        <h2 className="text-lg font-black">{TEXT[mode].title}</h2>
        <p className="text-xs text-slate-500">{TEXT[mode].hint}</p>
      </div>
      <label className="block text-sm font-bold">الشركة
        <select value={companyId} onChange={(event) => { setCompanyId(event.target.value); reset(); }} className={`${INPUT} mt-1`}>
          <option value="">اختر الشركة</option>
          {companies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {mode !== "company" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm font-bold">من (اختياري)<input type="date" value={from} onChange={(event) => { setFrom(event.target.value); reset(); }} className={`${INPUT} mt-1`} /></label>
          <label className="block text-sm font-bold">إلى (اختياري)<input type="date" value={to} onChange={(event) => { setTo(event.target.value); reset(); }} className={`${INPUT} mt-1`} /></label>
        </div>
      )}
      <button type="button" onClick={check} disabled={!companyId || busy} className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-bold disabled:opacity-50">{busy && !preview ? "جارٍ..." : "معاينة"}</button>

      {nothing && <p className="text-sm text-slate-500">لا يوجد ما يُحذف لهذه الشركة في الفترة المحددة.</p>}
      {preview && company && !nothing && (
        <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/50 dark:bg-red-950/20">
          <p className="text-sm font-bold text-red-800 dark:text-red-300">{summary}</p>
          <label className="block text-sm">للتأكيد اكتب اسم الشركة: <strong>{company.name}</strong><input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} className={`${INPUT} mt-1`} /></label>
          <label className="block text-sm">كلمة المرور<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={`${INPUT} mt-1`} /></label>
          <button type="button" onClick={remove} disabled={busy || confirmName.trim() !== company.name.trim() || !password} className="h-10 rounded-lg bg-red-600 px-5 text-sm font-black text-white hover:bg-red-700 disabled:opacity-50">{busy ? "جارٍ الحذف..." : TEXT[mode].button}</button>
        </div>
      )}
      {error && <p className="rounded-md bg-red-50 p-2 text-sm font-bold text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{notice}</p>}
    </div>
  );
}
