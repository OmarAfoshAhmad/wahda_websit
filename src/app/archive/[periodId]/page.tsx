import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, Download } from "lucide-react";
import prisma from "@/lib/prisma";
import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { ARCHIVE_PAGE_SIZE, archiveBeneficiaries, archiveCompanySummary, archiveTransactions, getPeriod, requireArchiveAccess } from "@/lib/policy-archive";
import { ArchiveTransactionsTable as TransactionsTable } from "@/components/archive-transactions-table";
import { formatDateTripoli } from "@/lib/datetime";

const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS: Record<string, string> = { ACTIVE: "نشط", SUSPENDED: "موقوف", FINISHED: "مكتمل" };
const USAGE: Record<string, string> = { DENTAL: "أسنان", OPTICS: "بصريات", PHYSIOTHERAPY: "علاج طبيعي", EQUESTRIAN: "فروسية", PHARMACY: "صيدلية" };

/**
 * وثيقة مؤرشفة: للإدارة ملخص الشركات والبحث في أرصدة المستفيدين كما كانت عند الأرشفة،
 * وللمرفق تقرير حركاته في الوثيقة. قراءة فقط.
 */
export default async function ArchivedPeriodPage({ params, searchParams }: { params: Promise<{ periodId: string }>; searchParams: Promise<{ q?: string; company?: string; page?: string; facility?: string; from?: string; to?: string }> }) {
  const access = await requireArchiveAccess();
  if (!access) redirect("/dashboard");
  const { periodId } = await params;
  const { q = "", company = "", page: pageParam, facility = "", from = "", to = "" } = await searchParams;
  const dateQs = `&from=${from}&to=${to}`;
  const dateInputs = (
    <>
      <label className="flex items-center gap-1 text-sm">من <input type="date" name="from" defaultValue={from} className="h-10 rounded-lg border border-slate-300 px-2 text-sm dark:border-slate-700 dark:bg-slate-900" /></label>
      <label className="flex items-center gap-1 text-sm">إلى <input type="date" name="to" defaultValue={to} className="h-10 rounded-lg border border-slate-300 px-2 text-sm dark:border-slate-700 dark:bg-slate-900" /></label>
    </>
  );
  const period = await getPeriod(periodId);
  if (!period || period.status !== "ARCHIVED") notFound();
  if (access.companyIds && period.company_id && !access.companyIds.includes(period.company_id)) notFound();
  const range = `${formatDateTripoli(period.starts_on)} — ${formatDateTripoli(period.ends_on)}`;

  const header = (
    <div className="space-y-2 border-b border-slate-200 pb-4 dark:border-slate-800">
      <Link href="/archive" className="inline-flex items-center gap-1 text-sm font-bold text-slate-500 hover:text-primary print:hidden"><ArrowRight className="h-4 w-4" /> أرشيف الوثائق</Link>
      <h1 className="text-2xl font-black">{access.facilityId ? `حركات ${period.name}` : period.name} <span className="text-base font-normal text-slate-500 tabular-nums">{range}</span></h1>
    </div>
  );

  // المرفق: تقرير حركاته فقط
  if (access.facilityId) {
    const rows = await archiveTransactions(period.id, { facilityIds: access.facilityIds, q, from, to });
    const live = rows.filter((row) => !row.is_cancelled);
    return (
      <Shell facilityName={access.session.name} session={access.session}>
        <div id="printable-report" className="mx-auto max-w-5xl space-y-4 pb-12">
          {header}
          <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
            <form className="flex flex-wrap items-center gap-2"><input name="q" defaultValue={q} placeholder="بحث بالاسم أو البطاقة" className="h-10 rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />{dateInputs}<button className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-white">بحث</button></form>
            <div className="flex gap-2">
              <a href={`/api/export/policy-period?period=${period.id}&kind=transactions&q=${encodeURIComponent(q)}${dateQs}`} className="inline-flex h-10 items-center gap-1 rounded-lg border border-emerald-300 px-3 text-sm font-bold text-emerald-700"><Download className="h-4 w-4" /> Excel</a>
              <PrintButton />
            </div>
          </div>
          <p className="text-sm">عدد الحركات: <strong>{live.length.toLocaleString("en")}</strong> · الإجمالي: <strong>{money(live.reduce((sum, row) => sum + Number(row.amount), 0))}</strong> د.ل · على الشركة: <strong>{money(live.reduce((sum, row) => sum + Number(row.actual_company_share ?? row.amount), 0))}</strong> د.ل</p>
          <TransactionsTable rows={rows} />
        </div>
      </Shell>
    );
  }

  const companyIds = access.companyIds ?? [];
  const page = Math.max(1, Number(pageParam) || 1);
  const txFiltered = Boolean(facility || from || to);
  const [summary, list, companies, facilityGroups, txRows] = await Promise.all([
    archiveCompanySummary(period.id, companyIds),
    archiveBeneficiaries(period.id, companyIds, { q, companyId: company || undefined, page }),
    prisma.insuranceCompany.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.transaction.groupBy({ by: ["facility_id"], where: { policy_period_id: period.id, company_id: { in: companyIds } }, _count: { _all: true } }),
    txFiltered ? archiveTransactions(period.id, { facilityId: facility || null, companyIds, q, from, to }) : Promise.resolve([]),
  ]);
  const facilityNames = await prisma.facility.findMany({ where: { id: { in: facilityGroups.map((item) => item.facility_id) } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const liveTx = txRows.filter((row) => !row.is_cancelled);
  const pages = Math.max(1, Math.ceil(list.total / ARCHIVE_PAGE_SIZE));
  const link = (next: number) => `/archive/${period.id}?q=${encodeURIComponent(q)}&company=${company}&page=${next}`;

  return (
    <Shell facilityName={access.session.name} session={access.session}>
      <div id="printable-report" className="mx-auto max-w-6xl space-y-5 pb-12">
        {header}
        <Card className="overflow-x-auto p-4">
          <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-black">ملخص الشركات (عند الأرشفة)</h2><span className="print:hidden"><PrintButton /></span></div>
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-50 text-slate-500 dark:bg-slate-800"><th className="p-2 text-start">الشركة</th><th className="p-2 text-end">المستفيدون</th><th className="p-2 text-end">الأرصدة</th><th className="p-2 text-end">المصروف</th><th className="p-2 text-end">المتبقي</th><th className="p-2 text-start">الخدمات</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {summary.map((row) => (
                <tr key={row.company_id ?? "none"}>
                  <td className="p-2 font-bold">{row.company_name ?? "بلا شركة"}</td>
                  <td className="p-2 text-end tabular-nums">{row.beneficiaries.toLocaleString("en")}</td>
                  <td className="p-2 text-end tabular-nums">{money(row.total)}</td>
                  <td className="p-2 text-end tabular-nums">{money(row.spent)}</td>
                  <td className="p-2 text-end tabular-nums">{money(row.remaining)}</td>
                  <td className="p-2 text-xs">{Object.entries(row.usage ?? {}).map(([key, value]) => `${USAGE[key] ?? key}: ${money(value)}`).join(" · ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card className="space-y-3 p-4">
          <h2 className="text-lg font-black">تقرير الحركات</h2>
          <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
            <form className="flex flex-wrap items-center gap-2">
              <select name="facility" defaultValue={facility} className="h-10 rounded-lg border border-slate-300 px-2 text-sm dark:border-slate-700 dark:bg-slate-900">
                <option value="">كل المرافق</option>
                {facilityNames.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {dateInputs}
              <input name="q" defaultValue={q} placeholder="الاسم أو البطاقة (اختياري)" className="h-10 w-52 rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />
              <button className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-white">عرض</button>
            </form>
            {txFiltered && <div className="flex gap-2">
              <a href={`/api/export/policy-period?period=${period.id}&kind=transactions&q=${encodeURIComponent(q)}&facility=${facility}${dateQs}`} className="inline-flex h-10 items-center gap-1 rounded-lg border border-emerald-300 px-3 text-sm font-bold text-emerald-700"><Download className="h-4 w-4" /> Excel</a>
              <PrintButton />
            </div>}
          </div>
          {txFiltered ? (
            <>
              <p className="text-sm">عدد الحركات: <strong>{liveTx.length.toLocaleString("en")}</strong> · الإجمالي: <strong>{money(liveTx.reduce((sum, row) => sum + Number(row.amount), 0))}</strong> د.ل · على الشركة: <strong>{money(liveTx.reduce((sum, row) => sum + Number(row.actual_company_share ?? row.amount), 0))}</strong> د.ل{txRows.length >= 5000 ? " · (أول 5000 حركة؛ ضيّق الفترة أو استخدم Excel)" : ""}</p>
              <TransactionsTable rows={txRows} />
            </>
          ) : <p className="text-sm text-slate-500">اختر مرفقًا أو فترة (من/إلى) ثم «عرض».</p>}
        </Card>

        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
            <form className="flex flex-wrap gap-2">
              <input name="q" defaultValue={q} placeholder="بحث بالاسم أو رقم البطاقة" className="h-10 w-64 rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />
              <select name="company" defaultValue={company} className="h-10 rounded-lg border border-slate-300 px-2 text-sm dark:border-slate-700 dark:bg-slate-900">
                <option value="">كل الشركات</option>
                {companies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              <button className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-white">بحث</button>
            </form>
            <div className="flex gap-2">
              <a href={`/api/export/policy-period?period=${period.id}&kind=beneficiaries&q=${encodeURIComponent(q)}&company=${company}`} className="inline-flex h-10 items-center gap-1 rounded-lg border border-emerald-300 px-3 text-sm font-bold text-emerald-700"><Download className="h-4 w-4" /> المستفيدون Excel</a>
              <a href={`/api/export/policy-period?period=${period.id}&kind=transactions&q=${encodeURIComponent(q)}&company=${company}`} className="inline-flex h-10 items-center gap-1 rounded-lg border border-emerald-300 px-3 text-sm font-bold text-emerald-700"><Download className="h-4 w-4" /> الحركات Excel</a>
            </div>
          </div>
          <p className="text-sm text-slate-500">{list.total.toLocaleString("en")} مستفيد · الأرصدة كما كانت عند أرشفة الوثيقة</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-slate-500 dark:bg-slate-800"><th className="p-2 text-start">المستفيد</th><th className="p-2 text-start">البطاقة</th><th className="p-2 text-start">الحالة</th><th className="p-2 text-end">الرصيد الكلي</th><th className="p-2 text-end">المصروف</th><th className="p-2 text-end">المتبقي</th><th className="p-2 print:hidden" /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {list.rows.map((row) => (
                  <tr key={row.id}>
                    <td className="p-2 font-bold">{row.name}</td>
                    <td className="p-2 font-mono text-xs" dir="ltr">{row.card_number}</td>
                    <td className="p-2">{STATUS[row.status] ?? row.status}</td>
                    <td className="p-2 text-end tabular-nums">{money(row.total_balance)}</td>
                    <td className="p-2 text-end tabular-nums">{money(row.spent)}</td>
                    <td className="p-2 text-end tabular-nums">{money(row.remaining_balance)}</td>
                    <td className="p-2 print:hidden"><Link href={`/archive/${period.id}/${row.beneficiary_id}`} className="text-xs font-bold text-primary underline">الكشف</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm print:hidden">
              {page > 1 && <Link href={link(page - 1)} className="font-bold text-primary">السابق</Link>}
              <span>صفحة {page} من {pages}</span>
              {page < pages && <Link href={link(page + 1)} className="font-bold text-primary">التالي</Link>}
            </div>
          )}
        </Card>
      </div>
    </Shell>
  );
}
