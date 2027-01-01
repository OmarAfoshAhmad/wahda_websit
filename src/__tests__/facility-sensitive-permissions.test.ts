import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/prisma", () => ({ default: { facility: { findMany: (...args: unknown[]) => findMany(...args) } } }));

import { canActOnFacilityRecord, facilityTransactionWhere } from "@/lib/facility-group";
import { getAllowedPermissionKeysForRole, getDefaultFacilityPermissions, normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";
import type { Session } from "@/lib/permissions";

const SENSITIVE = ["export_data", "cancel_transactions", "edit_transaction", "delete_transaction"] as const;
const facility = (over: Partial<Session> = {}) => ({ id: "main", name: "المركز", role: "FACILITY", is_admin: false, is_manager: false, is_employee: false, parent_facility_id: null, ...over }) as unknown as Session;

describe("الصلاحيات الحساسة للمرافق", () => {
  it("قابلة للمنح للمرفق لكنها مطفأة افتراضيًا لكل الأنواع", () => {
    const allowed = getAllowedPermissionKeysForRole("FACILITY");
    for (const key of SENSITIVE) expect(allowed).toContain(key);
    for (const type of ["DENTAL", "OPTICS", "PHYSIOTHERAPY", "EQUESTRIAN", "PHARMACY", "HOSPITAL", null]) {
      const defaults = getDefaultFacilityPermissions(type);
      for (const key of SENSITIVE) expect(defaults[key]).toBe(false);
    }
  });
  it("المدير لا يحصل عليها إلا بمنحها، وغير المسموح يُصفَّر", () => {
    const granted = normalizeManagerPermissionsForRole("FACILITY", { cancel_transactions: true, export_data: true });
    expect(granted.cancel_transactions).toBe(true);
    expect(granted.export_data).toBe(true);
    expect(granted.delete_transaction).toBe(false);
    expect(granted.manage_users).toBe(false);
  });
});

describe("نطاق أفعال المرفق على الحركات", () => {
  beforeEach(() => findMany.mockReset());
  it("الحساب الرئيسي يتصرف في حركاته وفروعه فقط", async () => {
    findMany.mockResolvedValue([{ id: "b1", name: "فرع" }]);
    expect(await canActOnFacilityRecord(facility(), "main")).toBe(true);
    expect(await canActOnFacilityRecord(facility(), "b1")).toBe(true);
    expect(await canActOnFacilityRecord(facility(), "stranger")).toBe(false);
    expect(await facilityTransactionWhere(facility())).toEqual({ facility_id: { in: ["main", "b1"] } });
  });
  it("الفرع لا يتصرف إلا في حركاته ولا يُستعلم عن غيره", async () => {
    const branch = facility({ id: "b1", name: "فرع", parent_facility_id: "main" } as Partial<Session>);
    expect(await canActOnFacilityRecord(branch, "b1")).toBe(true);
    expect(await canActOnFacilityRecord(branch, "main")).toBe(false);
    expect(findMany).not.toHaveBeenCalled();
  });
  it("الإدارة بلا قيد", async () => {
    const manager = facility({ is_manager: true, role: "MANAGER" } as Partial<Session>);
    expect(await canActOnFacilityRecord(manager, "anyone")).toBe(true);
    expect(await facilityTransactionWhere(manager)).toEqual({});
  });
});
