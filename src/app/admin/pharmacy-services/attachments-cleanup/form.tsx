"use client";

import { useState, useTransition } from "react";
import { deleteCompanyAttachments, previewCompanyAttachmentsCleanup } from "@/app/actions/pharmacy-attachments-cleanup";

const INPUT = "h-10 w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-900";
const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

export function AttachmentsCleanupForm({ companies }: { companies: Array<{ id: string; name: string }> }) {
  const [companyId, setCompanyId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState<{ count: number; bytes: number } | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const company = companies.find((item) => item.id === companyId);
  const reset = () => { setPreview(null); setConfirmName(""); setPassword(""); setError(null); setNotice(null); };

  const check = () => start(async () => {
    setError(null); setNotice(null);
    const result = await previewCompanyAttachmentsCleanup({ companyId, from, to });
    if ("error" in result && result.error) { setError(result.error); return; }
    if ("count" in result) setPreview({ count: result.count ?? 0, bytes: result.bytes ?? 0 });
  });
  const remove = () => start(async () => {
    setError(null);
    const result = await deleteCompanyAttachments({ companyId, from, to, confirmName, password });
    if ("error" in result && result.error) { setError(result.error); return; }
    if ("deleted" in result) { reset(); setNotice(`حُذفت ${result.deleted?.toLocaleString("en")} صورة.`); }
  });

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <label className="block text-sm font-bold">الشركة
        <select value={companyId} onChange={(event) => { setCompanyId(event.target.value); reset(); }} className={`${INPUT} mt-1`}>
          <option value="">اختر الشركة</option>
          {companies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-bold">من (اختياري)<input type="date" value={from} onChange={(event) => { setFrom(event.target.value); reset(); }} className={`${INPUT} mt-1`} /></label>
        <label className="block text-sm font-bold">إلى (اختياري)<input type="date" value={to} onChange={(event) => { setTo(event.target.value); reset(); }} className={`${INPUT} mt-1`} /></label>
      </div>
      <button type="button" onClick={check} disabled={!companyId || busy} className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-bold disabled:opacity-50">{busy && !preview ? "جارٍ..." : "معاينة"}</button>

      {preview && company && (preview.count === 0 ? <p className="text-sm text-slate-500">لا توجد صور لهذه الشركة في الفترة المحددة.</p> : (
        <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/50 dark:bg-red-950/20">
          <p className="text-sm font-bold text-red-800 dark:text-red-300">سيُحذف نهائيًا {preview.count.toLocaleString("en")} صورة ({size(preview.bytes)}) لشركة «{company.name}». لا يمكن التراجع.</p>
          <label className="block text-sm">للتأكيد اكتب اسم الشركة: <strong>{company.name}</strong><input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} className={`${INPUT} mt-1`} /></label>
          <label className="block text-sm">كلمة المرور<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={`${INPUT} mt-1`} /></label>
          <button type="button" onClick={remove} disabled={busy || confirmName.trim() !== company.name.trim() || !password} className="h-10 rounded-lg bg-red-600 px-5 text-sm font-black text-white hover:bg-red-700 disabled:opacity-50">{busy ? "جارٍ الحذف..." : "حذف الصور نهائيًا"}</button>
        </div>
      ))}
      {error && <p className="rounded-md bg-red-50 p-2 text-sm font-bold text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{notice}</p>}
    </div>
  );
}
