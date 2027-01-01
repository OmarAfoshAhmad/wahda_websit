import { describe, expect, it } from "vitest";
import {
  getAllowedPermissionKeysForRole,
  getDefaultFacilityPermissions,
  getPermissionGroupsForRole,
  getPermissionPreset,
  isPermissionAllowedForRole,
} from "@/lib/permission-catalog";

const enabled = (type?: string | null) => Object.entries(getDefaultFacilityPermissions(type)).filter(([, value]) => value).map(([key]) => key).sort();

describe("الصلاحيات الافتراضية للمرفق بحسب نوعه", () => {
  it("كل نوع يأخذ الأساسية + خدمته فقط", () => {
    expect(enabled("DENTAL")).toEqual(["dental_services", "deduct_balance", "view_dashboard", "view_transactions"].sort());
    expect(enabled("PHARMACY")).toEqual(["pharmacy_services", "deduct_balance", "view_dashboard", "view_transactions"].sort());
    expect(enabled("OPTICS")).toContain("optics_services");
    expect(enabled("OPTICS")).not.toContain("dental_services");
    expect(enabled("PHYSIOTHERAPY")).toContain("physiotherapy_services");
    expect(enabled("EQUESTRIAN")).toContain("equestrian_services");
  });
  it("النوع العام أو المجهول يأخذ الأساسية فقط بلا خدمات", () => {
    for (const type of ["HOSPITAL", null, undefined, "X"]) {
      expect(enabled(type)).toEqual(["deduct_balance", "view_dashboard", "view_transactions"]);
    }
  });
  it("كل الافتراضيات ضمن المسموح لحسابات المرافق", () => {
    for (const type of ["DENTAL", "OPTICS", "PHARMACY", "HOSPITAL"]) {
      for (const key of enabled(type)) expect(isPermissionAllowedForRole("FACILITY", key as never)).toBe(true);
    }
  });
  it("قالب «افتراضي» للمرفق يحترم نوعه", () => {
    const preset = getPermissionPreset("facility_basic", "FACILITY", "DENTAL");
    expect(preset.dental_services).toBe(true);
    expect(preset.pharmacy_services).toBe(false);
  });
});

describe("فصل صلاحيات المرافق عن المدراء", () => {
  it("المرفق لا يرى إلا المسموح له", () => {
    const allowed = new Set(getAllowedPermissionKeysForRole("FACILITY"));
    const shown = getPermissionGroupsForRole("FACILITY").flatMap((group) => group.keys);
    expect(shown.length).toBe(allowed.size);
    for (const key of shown) expect(allowed.has(key)).toBe(true);
    expect(shown).not.toContain("manage_users");
    expect(shown).not.toContain("manage_companies");
  });
  it("المدير يرى كل الصلاحيات", () => {
    expect(getPermissionGroupsForRole("MANAGER").flatMap((group) => group.keys).length).toBe(getAllowedPermissionKeysForRole("MANAGER").length);
  });
});
