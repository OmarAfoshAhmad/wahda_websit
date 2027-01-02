"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, Tags, Upload } from "lucide-react";
import { Button } from "./ui";
import { importFacilityTypesFromExcel, type FacilityTypeImportResult } from "@/app/actions/facility";
import { getFacilityTypeLabel } from "@/lib/facility-type";

/** تصحيح نوع المرافق الموجودة من ملف: معاينة ما سيتغير أولاً ثم تطبيقه. */
export function FacilityTypeImport() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<FacilityTypeImportResult | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (apply: boolean) => {
    if (!file) return;
    if (apply && !window.confirm(`تطبيق تغيير نوع ${result?.changes?.length ?? 0} مرفق؟ حسابات الصيدليات والأسنان والبصريات تُمنع من تنفيذ غير خدمتها.`)) return;
    const formData = new FormData();
    formData.append("file", file);
    if (apply) formData.append("apply", "1");
    startTransition(async () => {
      try {
        setResult(await importFacilityTypesFromExcel(formData));
        if (apply) router.refresh();
      } catch {
        setResult({ error: "خطأ في الاتصال. حاول مرة أخرى." });
      }
    });
  };

  return (
    <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
      <div className="flex items-center gap-2">
        <Tags className="h-4 w-4 text-primary" />
        <h2 className="text-base font-black text-slate-900 dark:text-white">تصحيح نوع المرافق من Excel</h2>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        عمودان: <b>اسم المستخدم</b> و<b>نوع المرفق</b> (مثل «صيدلية» أو «عيادة أسنان»). تُعرض المعاينة أولاً ولا يتغير شيء قبل التطبيق.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="file"
          id="facility-types-upload"
          className="hidden"
          accept=".xlsx"
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); }}
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => document.getElementById("facility-types-upload")?.click()}
          className="flex h-10 flex-1 items-center justify-center gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 text-sm text-slate-600 hover:border-primary disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
        >
          <Upload className="h-4 w-4" />
          {file ? file.name : "اختيار ملف Excel"}
        </button>
        <Button onClick={() => run(false)} disabled={!file || pending} className="h-10 shrink-0">
          {pending ? <Loader2 className="ml-1.5 h-4 w-4 animate-spin" /> : null}معاينة
        </Button>
      </div>

      {result?.error && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="font-medium">{result.error}</span>
        </div>
      )}

      {result && !result.error && (
        <div className="space-y-2 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-700">
          <p className="flex items-center gap-2 font-black text-slate-900 dark:text-white">
            {result.applied ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : null}
            {result.applied ? "تم التطبيق" : "معاينة (لم يتغير شيء بعد)"}: {(result.changes?.length ?? 0).toLocaleString("ar-LY")} يتغير، {(result.unchanged ?? 0).toLocaleString("ar-LY")} بلا تغيير
            {result.notFound?.length ? `، ${result.notFound.length.toLocaleString("ar-LY")} غير موجود` : ""}
          </p>
          {!result.applied && (result.changes?.length ?? 0) > 0 && (
            <>
              <details>
                <summary className="cursor-pointer text-xs font-bold text-slate-600 dark:text-slate-300">عرض التغييرات</summary>
                <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-xs">
                  {result.changes!.map((change) => (
                    <li key={change.username}>{change.name} ({change.username}): {change.from ? getFacilityTypeLabel(change.from) : "بلا نوع"} ← <b>{getFacilityTypeLabel(change.to)}</b></li>
                  ))}
                </ul>
              </details>
              <Button onClick={() => run(true)} disabled={pending} className="h-9">تطبيق التغييرات</Button>
            </>
          )}
          {result.notFound && result.notFound.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs font-bold text-amber-700">مستخدمون غير موجودون</summary>
              <p className="mt-1 text-xs">{result.notFound.join("، ")}</p>
            </details>
          )}
          {result.errors && result.errors.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs font-bold text-red-600">{result.errors.length} صف بها أخطاء</summary>
              <ul className="mt-1 space-y-1 text-xs text-red-600">{result.errors.map((message, index) => <li key={index}>• {message}</li>)}</ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
