import { describe, expect, it } from "vitest";
import { assertImportOptionsAccess, resolveAllowedScope, ScopeAccessError } from "@/lib/company-scope";
import type { Session } from "@/lib/permissions";

describe("import option permissions", () => {
  const importer = {
    role_v2: "MANAGER",
    manager_permissions: { import_beneficiaries: true, edit_beneficiary: false, delete_beneficiary: false, manage_companies: false },
  } as Session;

  it("keeps ordinary imports available and checks each privileged option", () => {
    expect(() => assertImportOptionsAccess(importer, {})).not.toThrow();
    for (const option of ["updateBalance", "reactivate", "wipeInactive"]) {
      expect(() => assertImportOptionsAccess(importer, { [option]: true })).toThrow(ScopeAccessError);
    }
    expect(() => assertImportOptionsAccess({ ...importer, role_v2: "SUPER_ADMIN" }, { updateBalance: true, reactivate: true, wipeInactive: true })).not.toThrow();
  });
});

describe("resolveAllowedScope", () => {
  it("deduplicates the server-derived allowed scope", () => {
    expect(resolveAllowedScope(["company-a", "company-a", "company-b"])).toEqual({
      allowedIds: ["company-a", "company-b"],
    });
  });

  it("narrows an allowed requested company", () => {
    expect(resolveAllowedScope(["company-a", "company-b"], "company-b")).toEqual({
      selectedId: "company-b",
      allowedIds: ["company-b"],
    });
  });

  it("rejects a requested company outside the server-derived scope", () => {
    expect(() => resolveAllowedScope(["company-a"], "company-b")).toThrow(ScopeAccessError);
  });

  it("rejects accounts with no delegated scope", () => {
    expect(() => resolveAllowedScope([], null)).toThrow("لا يوجد نطاق مفوض");
  });
});
