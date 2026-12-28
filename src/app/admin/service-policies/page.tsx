import { redirect } from "next/navigation";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { Shell } from "@/components/shell";
import prisma from "@/lib/prisma";
import { getServicePolicies } from "@/app/actions/service-policies";
import { ServicePoliciesClient } from "./service-policies-client";

export default async function ServicePoliciesPage() {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  
  if (!session.is_admin && !hasPermission(session, "manage_companies")) {
    redirect("/dashboard");
  }

  const { policies, serviceTypes, companies, error, warning } = await getServicePolicies();

  if (error || !policies || !serviceTypes || !companies) {
    return (
      <Shell facilityName={session.name} session={session}>
        <div className="p-8 text-center text-red-500 font-bold">
          {error || "حدث خطأ أثناء تحميل البيانات"}
        </div>
      </Shell>
    );
  }

  const pharmacies = await prisma.facility.findMany({ where: { deleted_at: null, facility_type: "PHARMACY" }, orderBy: { name: "asc" }, select: { id: true, name: true } });

  return (
    <Shell facilityName={session.name} session={session}>
      <div className="space-y-4">
        {warning && (
          <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            {warning}
          </div>
        )}
        <ServicePoliciesClient
          initialPolicies={policies}
          serviceTypes={serviceTypes}
          companies={companies}
          pharmacies={pharmacies}
        />
      </div>
    </Shell>
  );
}
