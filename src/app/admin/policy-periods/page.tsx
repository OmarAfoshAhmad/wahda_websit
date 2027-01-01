import { redirect } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import { Shell } from "@/components/shell";
import { getPolicyExpiryStatus, listPolicyPeriods } from "@/app/actions/policy-periods";
import { PolicyPeriodsClient } from "./client";

/** الوثائق (فترات التأمين): تعديل سريان الوثيقة الحالية، وفتح وثيقة جديدة مع أرشفة الحالية. للمبرمج فقط. */
export default async function PolicyPeriodsPage() {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  if (session.role_v2 !== "SUPER_ADMIN") redirect("/dashboard");
  const { periods } = await listPolicyPeriods();
  const expiry = await getPolicyExpiryStatus();

  return (
    <Shell facilityName={session.name} session={session}>
      <div className="mx-auto max-w-5xl space-y-5 pb-12">
        <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
          <h1 className="flex items-center gap-2 text-2xl font-black text-slate-900 dark:text-white"><CalendarRange className="h-6 w-6 text-primary" /> الوثائق</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">لكل جهة وثيقتها: تُجدَّد كل جهة في موعد عقدها وحدها. فتح وثيقة جديدة لجهة يؤرشف وثيقتها الحالية بأرصدتها وحركاتها (للبحث والكشوفات) ويجدد أرصدة مستفيديها فقط.</p>
        </div>
        <PolicyPeriodsClient periods={periods} expiry={"error" in expiry ? { enforced: false, expiredCompanies: [] } : expiry} />
      </div>
    </Shell>
  );
}
