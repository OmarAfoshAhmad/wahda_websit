"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { hasPermission, requireActiveFacilitySession } from "@/lib/session-guard";
import {
  PERMISSION_KEYS,
  getAllowedPermissionKeysForRole,
  getDefaultFacilityPermissions,
  normalizeManagerPermissionsForRole,
} from "@/lib/permission-catalog";
import type { ManagerPermissions } from "@/lib/permissions";

/**
 * حسابات المرفق الفرعية (فروع/موظفون): كل حساب فرعي مرفق مستقل يتبع مرفقًا رئيسيًا.
 * لا يمنح المدير إلا ما يملكه هو، ولا يدير إلا حساباته الفرعية.
 */

const MAX_STAFF_PER_FACILITY = 30;
const DEFAULT_TEMP_PASSWORD = "123456";

const staffSchema = z.object({
  name: z.string().trim().min(2, "الاسم يجب أن يكون حرفين على الأقل").max(100, "الاسم طويل جدًا"),
  username: z.string().trim().min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل").max(50, "اسم المستخدم طويل جدًا")
    .regex(/^[a-z0-9_]+$/, "اسم المستخدم: أحرف إنجليزية صغيرة وأرقام وشرطة سفلية فقط"),
});

/** ما يمكن للمدير تفويضه: صلاحيات المرفق المسموحة ما عدا إدارة الحسابات. */
function delegablePermissionKeys(): Set<string> {
  return new Set<string>(getAllowedPermissionKeysForRole("FACILITY").filter((key) => key !== "manage_facility_staff"));
}

async function requireStaffManager() {
  const session = await requireActiveFacilitySession();
  if (!session || session.role !== "FACILITY" || session.parent_facility_id) return null;
  if (!hasPermission(session, "manage_facility_staff")) return null;
  return session;
}

async function ownStaff(managerId: string, staffId: string) {
  return prisma.facility.findFirst({
    where: { id: staffId, parent_facility_id: managerId, role: "FACILITY", is_admin: false, is_manager: false, is_employee: false },
    select: { id: true, name: true, username: true, deleted_at: true, manager_permissions: true },
  });
}

export async function createFacilityStaff(input: { name: string; username: string }) {
  const session = await requireStaffManager();
  if (!session) return { error: "غير مصرح بهذه العملية" };
  const parsed = staffSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  const { name, username } = parsed.data;

  const manager = await prisma.facility.findUnique({ where: { id: session.id }, select: { facility_type: true } });
  const activeStaff = await prisma.facility.count({ where: { parent_facility_id: session.id, deleted_at: null } });
  if (activeStaff >= MAX_STAFF_PER_FACILITY) return { error: `بلغتَ الحد الأقصى للحسابات الفرعية (${MAX_STAFF_PER_FACILITY})` };
  if (await prisma.facility.findUnique({ where: { username }, select: { id: true } })) return { error: "اسم المستخدم محجوز مسبقًا، اختر اسمًا آخر" };

  // الحساب الفرعي يبدأ بالخصم وخدمة نوع المرفق فقط، ولا يرى الحركات؛ بحدود ما يملكه مديره.
  const base = getDefaultFacilityPermissions(manager?.facility_type);
  const ceiling = session.manager_permissions;
  const permissions = {} as ManagerPermissions;
  for (const key of PERMISSION_KEYS) {
    permissions[key] = Boolean(base[key] && ceiling?.[key] && key !== "view_transactions" && key !== "manage_facility_staff");
  }

  const created = await prisma.facility.create({
    data: {
      name,
      username,
      password_hash: await bcrypt.hash(DEFAULT_TEMP_PASSWORD, 10),
      must_change_password: true,
      role: "FACILITY",
      is_admin: false,
      is_manager: false,
      is_employee: false,
      facility_type: manager?.facility_type ?? null,
      parent_facility_id: session.id,
      manager_permissions: normalizeManagerPermissionsForRole("FACILITY", permissions) as unknown as Record<string, boolean>,
    },
    select: { id: true },
  });
  await recordAudit(session, "CREATE_FACILITY_STAFF", { staff_id: created.id, username, name });
  revalidatePath("/facility/staff");
  return { success: true as const, tempPassword: DEFAULT_TEMP_PASSWORD };
}

export async function updateFacilityStaffPermissions(staffId: string, requested: Record<string, boolean>) {
  const session = await requireStaffManager();
  if (!session) return { error: "غير مصرح بهذه العملية" };
  const staff = await ownStaff(session.id, staffId);
  if (!staff) return { error: "الحساب غير موجود ضمن حساباتك" };

  const delegable = delegablePermissionKeys();
  const ceiling = session.manager_permissions;
  const before = normalizeManagerPermissionsForRole("FACILITY", staff.manager_permissions);
  const next = {} as ManagerPermissions;
  for (const key of PERMISSION_KEYS) {
    // يُمنح فقط ما طلبه المدير وما يملكه هو نفسه، ولا تُمنح إدارة الحسابات.
    next[key] = delegable.has(key) && requested[key] === true && Boolean(ceiling?.[key]);
  }
  const normalized = normalizeManagerPermissionsForRole("FACILITY", next);
  await prisma.facility.update({ where: { id: staff.id }, data: { manager_permissions: normalized as unknown as Record<string, boolean> } });
  const changed = PERMISSION_KEYS.filter((key) => before[key] !== normalized[key]);
  await recordAudit(session, "UPDATE_FACILITY_STAFF_PERMISSIONS", { staff_id: staff.id, username: staff.username, changed });
  revalidatePath("/facility/staff");
  return { success: true as const, changed: changed.length };
}

export async function setFacilityStaffActive(staffId: string, active: boolean) {
  const session = await requireStaffManager();
  if (!session) return { error: "غير مصرح بهذه العملية" };
  const staff = await ownStaff(session.id, staffId);
  if (!staff) return { error: "الحساب غير موجود ضمن حساباتك" };
  await prisma.facility.update({ where: { id: staff.id }, data: { deleted_at: active ? null : new Date() } });
  await recordAudit(session, active ? "ACTIVATE_FACILITY_STAFF" : "SUSPEND_FACILITY_STAFF", { staff_id: staff.id, username: staff.username });
  revalidatePath("/facility/staff");
  return { success: true as const };
}

export async function resetFacilityStaffPassword(staffId: string) {
  const session = await requireStaffManager();
  if (!session) return { error: "غير مصرح بهذه العملية" };
  const staff = await ownStaff(session.id, staffId);
  if (!staff) return { error: "الحساب غير موجود ضمن حساباتك" };
  await prisma.facility.update({
    where: { id: staff.id },
    data: { password_hash: await bcrypt.hash(DEFAULT_TEMP_PASSWORD, 10), must_change_password: true },
  });
  await recordAudit(session, "RESET_FACILITY_STAFF_PASSWORD", { staff_id: staff.id, username: staff.username });
  return { success: true as const, tempPassword: DEFAULT_TEMP_PASSWORD };
}
