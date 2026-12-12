import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardList, Download, Printer } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireFacilityReportAccess, parseFacilityReportFilters, getFacilityReport, FACILITY_REPORT_PAGE_SIZE, FacilityReportError, type FacilityReportFilters } from "@/lib/facility-reports";
import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { FacilityReportTable } from "@/components/facility-report-table";
import { FacilityReportPrint } from "@/components/facility-report-print";
import { ReportBrand } from "@/components/report-brand";
import { formatDateTripoli } from "@/lib/datetime";

type Params = { from?: string; to?: string; company?: string; page?: string; print?: string };
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function FacilityReportsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const access = await requireFacilityReportAccess();
  if (!access) redirect("/dashboard");
  const params = await searchParams;
  const print = params.print === "1";
  let filters: FacilityReportFilters | undefined;
  let report: Awaited<ReturnType<typeof getFacilityReport>> | undefined;
  let message = "";
  try {
    filters = parseFacilityReportFilters(params);
    report = await getFacilityReport(access, filters, print ? "print" : "screen");
  } catch (error) {
    if (!(error instanceof FacilityReportError)) throw error;
    message = error.message;
  }
  const companies = await prisma.insuranceCompany.findMany({ where: { id: { in: access.companyIds } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const query = new URLSearchParams({ from: filters?.from ?? params.from ?? "", to: filters?.to ?? params.to ?? "", company: filters?.companyId ?? params.company ?? "" });
  const href = (extra: Record<string, string>) => `/my-reports?${new URLSearchParams({ ...Object.fromEntries(query), ...extra })}`;
  const pages = Math.max(1, Math.ceil((report?.total ?? 0) / FACILITY_REPORT_PAGE_SIZE));

  return <Shell facilityName={access.session.name} session={access.session}>
    <div className="mx-auto max-w-7xl space-y-5 pb-12">
      <div className="print:hidden"><h1 className="flex items-center gap-2 text-2xl font-black"><ClipboardList className="h-6 w-6 text-primary" /> تقاريري</h1><p className="mt-1 text-sm text-slate-500">حركات المرفق المنفذة خلال الفترة التي تختارها</p></div>
      <Card className="p-4 print:hidden">
        <form className="flex flex-wrap items-end gap-3" action="/my-reports">
          <label className="space-y-1 text-sm"><span className="block font-bold">من تاريخ</span><input type="date" name="from" defaultValue={filters?.from ?? params.from ?? ""} className="h-10 rounded-lg border border-slate-300 bg-transparent px-3 dark:border-slate-700" /></label>
          <label className="space-y-1 text-sm"><span className="block font-bold">إلى تاريخ</span><input type="date" name="to" defaultValue={filters?.to ?? params.to ?? ""} className="h-10 rounded-lg border border-slate-300 bg-transparent px-3 dark:border-slate-700" /></label>
          <label className="space-y-1 text-sm"><span className="block font-bold">الشركة</span><select name="company" defaultValue={filters?.companyId ?? params.company ?? ""} className="h-10 max-w-full rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-900"><option value="">كل الشركات</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select></label>
          <button className="h-10 rounded-lg bg-primary px-5 text-sm font-bold text-white">عرض التقرير</button>
        </form>
      </Card>
      {message && <Card className="p-5 text-red-600"><p role="alert">{message}</p></Card>}
      {report && filters && <>
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <p className="text-sm text-slate-500">{print ? "نسخة كاملة للطباعة" : `الصفحة ${report.page} من ${pages}`}</p>
          <div className="flex flex-wrap items-center gap-2">
            <a href={`/api/export/facility-report?${query}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-emerald-300 px-4 text-sm font-bold text-emerald-700"><Download className="h-4 w-4" /> تصدير Excel</a>
            {print ? <><Link href={href({})} className="px-3 text-sm font-bold text-primary">العودة للتقرير</Link><PrintButton /></> : <Link href={href({ print: "1" })} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-bold"><Printer className="h-4 w-4" /> نسخة للطباعة</Link>}
          </div>
        </div>
        {print ? <FacilityReportPrint facilityName={access.session.name} companyName={companies.find((company) => company.id === filters.companyId)?.name ?? "كل الشركات"} from={filters.from} to={filters.to} report={report} /> : <Card className="overflow-hidden p-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3"><div><h2 className="text-lg font-black">تقرير حركات {access.session.name}</h2><p className="text-sm text-slate-500">{filters.from ? formatDateTripoli(`${filters.from}T12:00:00+02:00`) : "من البداية"} — {filters.to ? formatDateTripoli(`${filters.to}T12:00:00+02:00`) : "حتى الآن"} | {companies.find((company) => company.id === filters.companyId)?.name ?? "كل الشركات"}</p></div><ReportBrand /></div>
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              {[["عدد الحركات", report.total.toLocaleString("en")], ["الإجمالي (د.ل)", money(report.amount)], ["على الشركة (د.ل)", money(report.companyShare)], ["على المستفيد (د.ل)", money(report.patientShare)]].map(([title, value]) => <div key={title} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800"><p className="text-slate-500">{title}</p><p className="mt-1 text-lg font-black tabular-nums">{value}</p></div>)}
            </div>
            <FacilityReportTable rows={report.rows} />
          </div>
        </Card>}
        {!print && pages > 1 && <nav aria-label="صفحات التقرير" className="flex items-center justify-center gap-4 print:hidden">{report.page > 1 && <Link href={href({ page: String(report.page - 1) })} className="rounded-lg border px-4 py-2">السابق</Link>}<span className="text-sm">{report.page} / {pages}</span>{report.page < pages && <Link href={href({ page: String(report.page + 1) })} className="rounded-lg border px-4 py-2">التالي</Link>}</nav>}
      </>}
    </div>
  </Shell>;
}
