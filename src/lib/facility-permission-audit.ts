import { FACILITY_SENSITIVE_KEYS, FACILITY_SERVICE_KEYS, getFacilityTypeServiceKeys, type PermissionKey } from "@/lib/permission-catalog";
import type { ManagerPermissions } from "@/lib/permissions";

/**
 * تدقيق صلاحيات مرفق: ما يحمله فعليًا (بعد التطبيع) مقابل ما يتوقعه نوعه.
 * «ممنوحة بالخطأ» = خدمة لا يشملها نوعه أو صلاحية حساسة؛ «ناقصة» = خدمة نوعه غير موجودة.
 */
export type AuditFlag = "sensitive" | "extra_service" | "missing_service" | "no_type" | "no_deduct";

export const AUDIT_FLAG_LABEL: Record<AuditFlag, string> = {
  sensitive: "صلاحية حساسة",
  extra_service: "خدمة لا يشملها نوعه",
  missing_service: "تنقصه خدمة نوعه",
  no_type: "نوع غير محدد",
  no_deduct: "لا يملك الخصم",
};

export type FacilityAudit = { flags: AuditFlag[]; sensitive: PermissionKey[]; extraServices: PermissionKey[]; missingServices: PermissionKey[] };

export function auditFacilityPermissions(permissions: ManagerPermissions, facilityType: string | null, typeKnown: boolean): FacilityAudit {
  const expected = new Set<PermissionKey>(getFacilityTypeServiceKeys(facilityType));
  const sensitive = FACILITY_SENSITIVE_KEYS.filter((key) => permissions[key] === true);
  const held = FACILITY_SERVICE_KEYS.filter((key) => permissions[key] === true);
  const extraServices = held.filter((key) => !expected.has(key));
  const missingServices = [...expected].filter((key) => permissions[key] !== true);
  const flags: AuditFlag[] = [];
  if (sensitive.length) flags.push("sensitive");
  if (extraServices.length) flags.push("extra_service");
  if (missingServices.length) flags.push("missing_service");
  if (!typeKnown) flags.push("no_type");
  if (permissions.deduct_balance !== true) flags.push("no_deduct");
  return { flags, sensitive, extraServices, missingServices };
}
