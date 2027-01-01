import { describe, expect, it } from "vitest";
import { getAllowedPermissionKeysForRole, getPermissionGroupsForRole, normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";

const VIEW_KEYS = ["view_beneficiaries", "view_dental_beneficiaries", "view_optics_beneficiaries", "view_physiotherapy_beneficiaries", "view_equestrian_beneficiaries", "view_pharmacy_beneficiaries"] as const;
const FACILITY_ONLY = ["view_customs_facility_reports", "manage_facility_staff"] as const;

describe("فصل صلاحيات المرافق عن الموظفين والمدراء", () => {
  it("المرفق لا يحمل أي صلاحية عرض للمستفيدين ولو خُزّنت له", () => {
    const allowed = getAllowedPermissionKeysForRole("FACILITY");
    for (const key of VIEW_KEYS) expect(allowed).not.toContain(key);
    const stored = normalizeManagerPermissionsForRole("FACILITY", Object.fromEntries(VIEW_KEYS.map((key) => [key, true])));
    for (const key of VIEW_KEYS) expect(stored[key]).toBe(false);
  });
  it("الإدارة (مدير/موظف) تحتفظ بصلاحيات عرض المستفيدين", () => {
    const manager = getAllowedPermissionKeysForRole("MANAGER");
    const employee = getAllowedPermissionKeysForRole("EMPLOYEE");
    for (const key of VIEW_KEYS) { expect(manager).toContain(key); expect(employee).toContain(key); }
  });
  it("ما هو خاص بالمرفق لا يظهر للمدير ولا الموظف ولا يُفعَّل لهما", () => {
    for (const role of ["MANAGER", "COMPANY_ADMIN", "EMPLOYEE"] as const) {
      const allowed = getAllowedPermissionKeysForRole(role);
      for (const key of FACILITY_ONLY) expect(allowed).not.toContain(key);
      const grouped = getPermissionGroupsForRole(role).flatMap((group) => group.keys as readonly string[]);
      for (const key of FACILITY_ONLY) expect(grouped).not.toContain(key);
      const stored = normalizeManagerPermissionsForRole(role, Object.fromEntries(FACILITY_ONLY.map((key) => [key, true])));
      for (const key of FACILITY_ONLY) expect(stored[key]).toBe(false);
    }
    for (const key of FACILITY_ONLY) expect(getAllowedPermissionKeysForRole("FACILITY")).toContain(key);
  });
});
