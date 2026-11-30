import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import prisma from "@/lib/prisma";
import { Shell } from "@/components/shell";
import { PrintButton } from "@/components/print-button";
import { ArchiveTransactionsTable } from "@/components/archive-transactions-table";
import { archiveTransactions, getPeriod, requireArchiveAccess } from "@/lib/policy-archive";
import { formatDateTripoli } from "@/lib/datetime";

const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS: Record<string, string> = { ACTIVE: "نشط", SUSPENDED: "موقوف", FINISHED: "مكتمل" };
const USAGE: Record<string, string> = { DENTAL: "أسنان", OPTICS: "بصريات", PHYSIOTHERAPY: "علاج طبيعي", EQUESTRIAN: "فروسية", PHARMACY: "صيدلية" };

/** كشف مستفيد في وثيقة مؤرشفة: رصيده عند الأرشفة وحركاته في تلك الوثيقة. للطباعة. للإدارة ضمن شركاتها. */
export default async function ArchivedStatementPage({ params }: { params: Promise<{ periodId: string; beneficiaryId: string }> }) {
  const access = await requireArchiveAccess();
  if (!access || access.facilityId) redirect("/archive");
  const { periodId, beneficiaryId } = await params;
  const period = await getPeriod(periodId);
  if (!period || period.status !== "ARCHIVED") notFound();
  const snapshot = await prisma.beneficiaryPeriodSnapshot.findUnique({ where: { policy_period_id_beneficiary_id: { policy_period_id: periodId, beneficiary_id: beneficiaryId } } });
  if (!snapshot || !snapshot.company_id || !(access.companyIds ?? []).includes(snapshot.company_id)) notFound();
  const [rows, company] = await Promise.all([
    archiveTransactions(periodId, { beneficiaryId }),
    prisma.insuranceCompany.findUnique({ where: { id: snapshot.company_id }, select: { name: true } }),
  ]);
  const usage = (snapshot.service_usage ?? {}) as Record<string, number>;

  return (
    <Shell facilityName={access.session.name} session={access.session}>
      <div id="printable-report" className="mx-auto max-w-5xl space-y-4 bg-white p-4 pb-12 dark:bg-transparent">
        <div className="flex items-center justify-between print:hidden">
          <Link href={`/archive/${periodId}`} className="inline-flex items-center gap-1 text-sm font-bold text-slate-500 hover:text-primary"><ArrowRight className="h-4 w-4" /> {period.name}</Link>
          <PrintButton />
        </div>
        <div className="border-b-2 border-slate-800 pb-3">
          <h1 className="text-2xl font-black">كشف مستفيد — {period.name}</h1>
          <p className="text-sm text-slate-600 tabular-nums">سريان الوثيقة: {formatDateTripoli(period.starts_on)} — {formatDateTripoli(period.ends_on)}</p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div><dt className="text-slate-500">المستفيد</dt><dd className="font-bold">{snapshot.name}</dd></div>
          <div><dt className="text-slate-500">رقم البطاقة</dt><dd className="font-mono font-bold" dir="ltr">{snapshot.card_number}</dd></div>
          <div><dt className="text-slate-500">الشركة</dt><dd className="font-bold">{company?.name ?? "—"}</dd></div>
          <div><dt className="text-slate-500">الحالة عند الأرشفة</dt><dd className="font-bold">{STATUS[snapshot.status] ?? snapshot.status}</dd></div>
          <div><dt className="text-slate-500">الرصيد الكلي</dt><dd className="font-bold tabular-nums">{money(snapshot.total_balance)} د.ل</dd></div>
          <div><dt className="text-slate-500">المصروف / المتبقي</dt><dd className="font-bold tabular-nums">{money(snapshot.spent)} / {money(snapshot.remaining_balance)} د.ل</dd></div>
          {Object.keys(usage).length > 0 && <div className="col-span-full"><dt className="text-slate-500">استهلاك الخدمات</dt><dd className="font-bold">{Object.entries(usage).map(([key, value]) => `${USAGE[key] ?? key}: ${money(value)}`).join(" · ")}</dd></div>}
        </dl>
        <ArchiveTransactionsTable rows={rows} showBeneficiary={false} />
        {rows.length === 0 && <p className="text-center text-sm text-slate-500">لا توجد حركات لهذا المستفيد في هذه الوثيقة.</p>}
      </div>
    </Shell>
  );
}
