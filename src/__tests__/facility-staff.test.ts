import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEmptyPermissions, normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";
import type { ManagerPermissions } from "@/lib/permissions";

const perms = (keys: Array<keyof ManagerPermissions>): ManagerPermissions => {
  const base = getEmptyPermissions();
  for (const key of keys) base[key] = true;
  return base;
};

const findFirst = vi.fn();
const findUnique = vi.fn();
const update = vi.fn();
const create = vi.fn();
const count = vi.fn();
vi.mock("@/lib/prisma", () => ({ default: { facility: { findFirst: (...a: unknown[]) => findFirst(...a), findUnique: (...a: unknown[]) => findUnique(...a), update: (...a: unknown[]) => update(...a), create: (...a: unknown[]) => create(...a), count: (...a: unknown[]) => count(...a) } } }));
vi.mock("@/lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "hash") } }));
const sessionMock = vi.fn();
vi.mock("@/lib/session-guard", async () => {
  const actual = await vi.importActual<typeof import("@/lib/session-guard")>("@/lib/session-guard");
  return { ...actual, requireActiveFacilitySession: () => sessionMock() };
});

import { applyParentFacilityCeiling } from "@/lib/session-guard";
import { createFacilityStaff, updateFacilityStaffPermissions } from "@/app/actions/facility-staff";

describe("سقف صلاحيات الحساب الفرعي", () => {
  beforeEach(() => { findFirst.mockReset(); });

  it("لا يتجاوز ما يملكه مديره ولا يملك إدارة الحسابات", async () => {
    findFirst.mockResolvedValue({ manager_permissions: perms(["deduct_balance", "dental_services", "manage_facility_staff"]) });
    const child = perms(["deduct_balance", "dental_services", "view_transactions", "manage_facility_staff"]);
    const effective = await applyParentFacilityCeiling(child, "parent");
    expect(effective.deduct_balance).toBe(true);
    expect(effective.dental_services).toBe(true);
    expect(effective.view_transactions).toBe(false);
    expect(effective.manage_facility_staff).toBe(false);
  });
  it("تسقط كل الصلاحيات إن حُذف المدير أو أُوقف", async () => {
    findFirst.mockResolvedValue(null);
    const effective = await applyParentFacilityCeiling(perms(["deduct_balance", "dental_services"]), "parent");
    expect(Object.values(effective).some(Boolean)).toBe(false);
  });
  it("الحساب الرئيسي بلا سقف", async () => {
    const own = perms(["deduct_balance"]);
    expect(await applyParentFacilityCeiling(own, null)).toBe(own);
  });
});

describe("إدارة الحسابات الفرعية", () => {
  const manager = (extra: Partial<Record<keyof ManagerPermissions, boolean>> = {}) => ({
    id: "mgr", username: "mgr", role: "FACILITY", parent_facility_id: null,
    manager_permissions: { ...perms(["deduct_balance", "dental_services", "view_dashboard", "manage_facility_staff"]), ...extra },
  });
  beforeEach(() => { sessionMock.mockReset(); findFirst.mockReset(); findUnique.mockReset(); update.mockReset(); create.mockReset(); count.mockReset(); });

  it("يرفض من لا يملك صلاحية إدارة الحسابات أو كان حسابًا فرعيًا", async () => {
    sessionMock.mockResolvedValue({ ...manager(), manager_permissions: perms(["deduct_balance"]) });
    expect(await updateFacilityStaffPermissions("s1", {})).toEqual({ error: "غير مصرح بهذه العملية" });
    sessionMock.mockResolvedValue({ ...manager(), parent_facility_id: "p" });
    expect(await createFacilityStaff({ name: "موظف", username: "staff1" })).toEqual({ error: "غير مصرح بهذه العملية" });
  });

  it("لا يمنح الموظف إلا ما يملكه المدير ولا يمنحه إدارة الحسابات", async () => {
    sessionMock.mockResolvedValue(manager());
    findFirst.mockResolvedValue({ id: "s1", username: "s1", name: "x", deleted_at: null, manager_permissions: perms(["deduct_balance"]) });
    update.mockResolvedValue({});
    const result = await updateFacilityStaffPermissions("s1", { deduct_balance: true, dental_services: true, view_transactions: true, edit_transaction: true, manage_facility_staff: true });
    expect(result).toMatchObject({ success: true });
    const saved = normalizeManagerPermissionsForRole("FACILITY", update.mock.calls[0][0].data.manager_permissions);
    expect(saved.deduct_balance).toBe(true);
    expect(saved.dental_services).toBe(true);
    expect(saved.view_transactions).toBe(false); // لا يملكها المدير
    expect(saved.edit_transaction).toBe(false);
    expect(saved.manage_facility_staff).toBe(false);
  });

  it("لا يدير حسابًا لا يتبعه", async () => {
    sessionMock.mockResolvedValue(manager());
    findFirst.mockResolvedValue(null);
    expect(await updateFacilityStaffPermissions("other", { deduct_balance: true })).toEqual({ error: "الحساب غير موجود ضمن حساباتك" });
    expect(update).not.toHaveBeenCalled();
  });

  it("الحساب الجديد يبدأ بالخصم وخدمة نوع المرفق فقط دون رؤية الحركات", async () => {
    sessionMock.mockResolvedValue(manager({ view_transactions: true }));
    findUnique.mockResolvedValueOnce({ facility_type: "DENTAL" }).mockResolvedValueOnce(null);
    count.mockResolvedValue(0);
    create.mockResolvedValue({ id: "new" });
    const result = await createFacilityStaff({ name: "موظف جديد", username: "staff_a" });
    expect(result).toMatchObject({ success: true });
    const data = create.mock.calls[0][0].data;
    expect(data.parent_facility_id).toBe("mgr");
    expect(data.facility_type).toBe("DENTAL");
    const saved = normalizeManagerPermissionsForRole("FACILITY", data.manager_permissions);
    expect(saved.deduct_balance).toBe(true);
    expect(saved.dental_services).toBe(true);
    expect(saved.view_transactions).toBe(false);
    expect(saved.manage_facility_staff).toBe(false);
  });
});
