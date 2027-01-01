import prisma from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { type Session, type ManagerPermissions, type ScopedAccountRole, type UserRole, hasPermission, canAccessAdmin } from "./permissions";
import { normalizeManagerPermissionsForRole, resolvePermissionRole } from "./permission-catalog";

/**
 * سقف صلاحيات الحساب الفرعي: صلاحيته الفعلية = ما منحه له مديره ∩ ما يملكه مديره الآن.
 * فإن سُحبت صلاحية من المدير سقطت عن فروعه فورًا، وإن حُذف المدير أو أُوقف سقطت الصلاحيات كلها.
 * ولا يملك الحساب الفرعي إدارة الحسابات أبدًا (لا تداخل: الفرع لا ينشئ فروعًا).
 */
export async function applyParentFacilityCeiling(
  permissions: ManagerPermissions,
  parentFacilityId: string | null | undefined,
): Promise<ManagerPermissions> {
  if (!parentFacilityId) return permissions;
  const parent = await prisma.facility.findFirst({
    where: { id: parentFacilityId, deleted_at: null },
    select: { manager_permissions: true },
  });
  const ceiling = parent ? normalizeManagerPermissionsForRole("FACILITY", parent.manager_permissions) : null;
  const result = { ...permissions } as ManagerPermissions;
  for (const key of Object.keys(result) as Array<keyof ManagerPermissions>) {
    result[key] = Boolean(ceiling && ceiling[key] && permissions[key]);
  }
  result.manage_facility_staff = false;
  return result;
}

/**
 * يسترجع الجلسة الحالية ويتحقق من أن المرفق لم يُحذف ناعماً.
 * يُستخدم في Server Actions التي تُجري عمليات كتابة حساسة (خصم، استيراد...).
 *
 * - إذا لم توجد جلسة → returns null
 * - يضمن جلب الصلاحيات والدور ونوع المرفق حياً من قاعدة البيانات لضمان المزامنة الفورية.
 */
export async function requireActiveFacilitySession(): Promise<Session | null> {
  const session = await getSession();
  if (!session || !session.id) return null;

  const dbRecord = await prisma.facility.findFirst({
    where: { id: session.id, deleted_at: null },
    select: { 
      is_admin: true,
      is_manager: true, 
      is_employee: true, 
      role: true,
      role_v2: true,
      facility_type: true,
      manager_permissions: true,
      parent_facility_id: true,
      must_change_password: true,
      name: true
    },
  });

  if (!dbRecord) return null;

  if (dbRecord.must_change_password) {
    redirect("/change-password");
  }

  const roleV2 = dbRecord.role_v2 as ScopedAccountRole | null;
  const role = roleV2 ?? resolvePermissionRole({
    role: dbRecord.role,
    is_admin: dbRecord.is_admin,
    is_manager: dbRecord.is_manager,
    is_employee: dbRecord.is_employee,
  }) as UserRole;
  const facilityType = dbRecord.facility_type as Session["facility_type"] | null;
  // توحيد الأعلام اعتماداً على الدور المحسوب (يعالج حالات role غير المتسق بعد الاستعادة/الرفع).
  const isAdmin = role === "SUPER_ADMIN" || (!roleV2 && role === "ADMIN");
  const isManager = role === "COMPANY_ADMIN" || role === "MANAGER";
  const isEmployee = role === "EMPLOYEE";
  const managerPermissions = role === "FACILITY"
    ? await applyParentFacilityCeiling(normalizeManagerPermissionsForRole(role, dbRecord.manager_permissions), dbRecord.parent_facility_id)
    : normalizeManagerPermissionsForRole(role, dbRecord.manager_permissions);

  return {
    ...session,
    id: session.id,
    parent_facility_id: dbRecord.parent_facility_id,
    name: dbRecord.name,
    role,
    role_v2: roleV2,
    is_admin: isAdmin,
    is_manager: isManager,
    is_employee: isEmployee,
    facility_type: facilityType ?? undefined,
    manager_permissions: managerPermissions,
  };
}

/**
 * يسترجع الجلسة مع تحديث الصلاحيات والأدوار ونوع المرفق حياً من قاعدة البيانات.
 * يُستخدم في صفحات Server Components التي تحتاج صلاحيات محدثة فوراً.
 */
export async function getSessionWithFreshPermissions(): Promise<Session | null> {
  let dbRecord: {
    is_admin: boolean;
    is_manager: boolean;
    is_employee: boolean;
    role: string;
    role_v2: ScopedAccountRole | null;
    facility_type: string | null;
    manager_permissions: unknown;
    parent_facility_id: string | null;
    must_change_password: boolean;
    name: string;
    deleted_at: Date | null;
  } | null = null;
  const session = await getSession();

  try {
    if (!session || !session.id) return null;

    dbRecord = await prisma.facility.findUnique({
      where: { id: session.id },
      select: { 
        is_admin: true,
        is_manager: true, 
        is_employee: true, 
        role: true,
        role_v2: true,
        facility_type: true,
        manager_permissions: true,
        parent_facility_id: true,
        must_change_password: true,
        name: true,
        deleted_at: true
      },
    });
  } catch (error) {
    console.error("SESSION_GUARD_ERROR", error);
    return null;
  }

  if (!dbRecord || dbRecord.deleted_at !== null) {
    return null;
  }

  if (dbRecord.must_change_password) {
    redirect("/change-password");
  }

  const roleV2 = dbRecord.role_v2 as ScopedAccountRole | null;
  const role = roleV2 ?? resolvePermissionRole({
    role: dbRecord.role,
    is_admin: dbRecord.is_admin,
    is_manager: dbRecord.is_manager,
    is_employee: dbRecord.is_employee,
  }) as UserRole;
  const facilityType = dbRecord.facility_type as Session["facility_type"] | null;
  const isAdmin = role === "SUPER_ADMIN" || (!roleV2 && role === "ADMIN");
  const isManager = role === "COMPANY_ADMIN" || role === "MANAGER";
  const isEmployee = role === "EMPLOYEE";
  const managerPermissions = role === "FACILITY"
    ? await applyParentFacilityCeiling(normalizeManagerPermissionsForRole(role, dbRecord.manager_permissions), dbRecord.parent_facility_id)
    : normalizeManagerPermissionsForRole(role, dbRecord.manager_permissions);

  return {
    ...session,
    id: session.id,
    parent_facility_id: dbRecord.parent_facility_id,
    name: dbRecord.name,
    role,
    role_v2: roleV2,
    is_admin: isAdmin,
    is_manager: isManager,
    is_employee: isEmployee,
    facility_type: facilityType ?? undefined,
    manager_permissions: managerPermissions,
  };
}

// يتم تصدير canAccessAdmin و hasPermission لضمان إمكانية استخدامهما في المكونات الأمامية
export { canAccessAdmin, hasPermission };
export type { Session, ManagerPermissions };
