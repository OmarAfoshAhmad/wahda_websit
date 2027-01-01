import Link from "next/link";
import { redirect } from "next/navigation";
import { Archive } from "lucide-react";
import prisma from "@/lib/prisma";
import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { requireArchiveAccess } from "@/lib/policy-archive";
import { formatDateTripoli } from "@/lib/datetime";

/** أرشيف الوثائق: الوثائق المؤرشفة للبحث والتقارير (الإدارة ضمن شركاتها، والمرفق لحركاته). */
export default async function ArchivePage() {
  const access = await requireArchiveAccess();
  if (!access) redirect("/dashboard");
  // المرفق لا يرى إلا وثائق له فيها حركات (وعددها)، ويسمّيها «حركات + اسم الوثيقة».
  const counts = access.facilityId
    ? await prisma.transaction.groupBy({ by: ["policy_period_id"], where: { facility_id: { in: access.facilityIds ?? [access.facilityId] }, is_cancelled: false, policy_period_id: { not: null } }, _count: { _all: true } })
    : [];
  const countOf = new Map(counts.map((item) => [item.policy_period_id, item._count._all]));
  const periods = await prisma.policyPeriod.findMany({
    where: { status: "ARCHIVED", ...(access.companyIds ? { company_id: { in: access.companyIds } } : {}), ...(access.facilityId ? { id: { in: [...countOf.keys()].filter((id): id is string => id !== null) } } : {}) },
    orderBy: [{ company: { name: "asc" } }, { starts_on: "desc" }],
    include: { company: { select: { name: true } } },
  });

  return (
    <Shell facilityName={access.session.name} session={access.session}>
      <div className="mx-auto max-w-4xl space-y-5 pb-12">
        <h1 className="flex items-center gap-2 border-b border-slate-200 pb-4 text-2xl font-black dark:border-slate-800"><Archive className="h-6 w-6 text-primary" /> {access.facilityId ? "حركاتي السابقة" : "أرشيف الوثائق"}</h1>
        {periods.length === 0 ? (
          <Card className="p-6 text-center text-slate-500">{access.facilityId ? "لا توجد حركات سابقة مسجلة باسم مرفقك." : "لا توجد وثائق مؤرشفة بعد. تظهر هنا الوثيقة السابقة بعد فتح وثيقة جديدة."}</Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {periods.map((period) => (
              <Link key={period.id} href={`/archive/${period.id}`} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-primary dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-primary">{period.company?.name ?? "عام"}</p>
                <p className="text-lg font-black">{access.facilityId ? `حركات ${period.name}` : period.name}</p>
                <p className="text-sm text-slate-500 tabular-nums">{formatDateTripoli(period.starts_on)} — {formatDateTripoli(period.ends_on)}</p>
                <p className="mt-1 text-xs text-slate-400">{access.facilityId ? `${(countOf.get(period.id) ?? 0).toLocaleString("en")} حركة · تقرير وتصدير وطباعة` : "المستفيدون وأرصدتهم والحركات"}</p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </Shell>
  );
}
