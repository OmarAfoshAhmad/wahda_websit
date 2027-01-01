import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** الصفحة الرئيسية بلا واجهة: توجّه كل حساب إلى أول خدمة يملك صلاحيتها. */
export default async function Dashboard() {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");

  if (hasPermission(session, "dental_services") || hasPermission(session, "view_dental_beneficiaries")) redirect("/admin/dental-services");
  if (hasPermission(session, "optics_services") || hasPermission(session, "view_optics_beneficiaries")) redirect("/admin/optics-services");
  if (hasPermission(session, "physiotherapy_services") || hasPermission(session, "view_physiotherapy_beneficiaries")) redirect("/admin/physiotherapy-services");
  if (hasPermission(session, "equestrian_services") || hasPermission(session, "view_equestrian_beneficiaries")) redirect("/admin/equestrian-services");
  if (hasPermission(session, "pharmacy_services") || hasPermission(session, "view_pharmacy_beneficiaries")) redirect("/admin/pharmacy-services");
  if (hasPermission(session, "view_facilities")) redirect("/admin/facilities");
  if (hasPermission(session, "cash_claim")) redirect("/cash-claim");
  if (hasPermission(session, "view_transactions")) redirect("/transactions");
  redirect("/settings");
}
