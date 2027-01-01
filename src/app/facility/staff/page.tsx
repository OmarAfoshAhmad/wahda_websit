import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { Shell } from "@/components/shell";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { PERMISSION_LABELS, getPermissionGroupsForRole, normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";
import { FacilityStaffPanel } from "@/components/facility-staff-panel";

export const dynamic = "force-dynamic";

export default async function FacilityStaffPage() {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  if (session.role !== "FACILITY" || session.parent_facility_id || !hasPermission(session, "manage_facility_staff")) redirect("/dashboard");

  const staff = await prisma.facility.findMany({
    where: { parent_facility_id: session.id, role: "FACILITY" },
    orderBy: [{ deleted_at: { sort: "asc", nulls: "first" } }, { name: "asc" }],
    select: { id: true, name: true, username: true, deleted_at: true, manager_permissions: true, must_change_password: true },
  });

  // ما يستطيع المدير تفويضه: ما يملكه هو فقط، ما عدا إدارة الحسابات.
  const ceiling = session.manager_permissions;
  const groups = getPermissionGroupsForRole("FACILITY")
    .map((group) => ({
      id: group.groupId,
      label: group.groupLabel,
      keys: group.keys
        .filter((key) => key !== "manage_facility_staff" && ceiling?.[key])
        .map((key) => ({ key, label: PERMISSION_LABELS[key] })),
    }))
    .filter((group) => group.keys.length > 0);

  return (
    <Shell facilityName={session.name} session={session}>
      <div className="space-y-5">
        <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">الفروع والموظفون</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            أنشئ حسابات لموظفيك أو فروعك. يبدأ كل حساب بالخصم فقط، وتمنحه أنت من صلاحياتك ما تشاء وتسحب ما تشاء.
          </p>
        </div>
        <FacilityStaffPanel
          groups={groups}
          staff={staff.map((item) => ({
            id: item.id,
            name: item.name,
            username: item.username,
            active: item.deleted_at === null,
            mustChangePassword: item.must_change_password,
            permissions: normalizeManagerPermissionsForRole("FACILITY", item.manager_permissions) as unknown as Record<string, boolean>,
          }))}
        />
      </div>
    </Shell>
  );
}
