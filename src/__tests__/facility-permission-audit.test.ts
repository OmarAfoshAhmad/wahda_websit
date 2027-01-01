import { describe, expect, it } from "vitest";
import { auditFacilityPermissions } from "@/lib/facility-permission-audit";
import { getDefaultFacilityPermissions, normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";

const perms = (over: Record<string, boolean>, type: string | null = "DENTAL") => normalizeManagerPermissionsForRole("FACILITY", { ...getDefaultFacilityPermissions(type), ...over });

describe("auditFacilityPermissions", () => {
  it("المرفق الافتراضي لنوعه بلا ملاحظات", () => {
    expect(auditFacilityPermissions(perms({}), "DENTAL", true).flags).toEqual([]);
  });
  it("صلاحية حساسة وخدمة زائدة وناقصة", () => {
    const audit = auditFacilityPermissions(perms({ delete_transaction: true, optics_services: true, dental_services: false }), "DENTAL", true);
    expect(audit.flags).toEqual(["sensitive", "extra_service", "missing_service"]);
    expect(audit.sensitive).toEqual(["delete_transaction"]);
    expect(audit.extraServices).toEqual(["optics_services"]);
    expect(audit.missingServices).toEqual(["dental_services"]);
  });
  it("نوع غير محدد يُعلَّم، والمشفى بلا خدمات متوقعة فأي خدمة زائدة", () => {
    expect(auditFacilityPermissions(perms({}, null), null, false).flags).toEqual(["no_type"]);
    expect(auditFacilityPermissions(perms({ dental_services: true }, "HOSPITAL"), "HOSPITAL", true).flags).toEqual(["extra_service"]);
  });
  it("بلا خصم يُعلَّم", () => {
    expect(auditFacilityPermissions(perms({ deduct_balance: false }), "DENTAL", true).flags).toEqual(["no_deduct"]);
  });
});
