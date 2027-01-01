import type { ManagerPermissions, UserRole } from "./permissions";

export type PermissionKey = keyof ManagerPermissions;
export type PermissionPolicyRole = UserRole | "FACILITY";
export type ManagedPermissionRole = Exclude<PermissionPolicyRole, "ADMIN" | "SUPER_ADMIN">;
export type PermissionGroupId =
  | "beneficiaries"
  | "facilities"
  | "transactions"
  | "reports"
  | "operations"
  | "admin"
  | "companies"
  | "dental"
  | "optics"
  | "equestrian"
  | "pharmacy";

type PermissionDefinition = {
  key: PermissionKey;
  label: string;
  group: PermissionGroupId;
};

export const PERMISSION_DEFINITIONS: ReadonlyArray<PermissionDefinition> = [
  { key: "view_dashboard", label: "عرض الصفحة الرئيسية", group: "reports" },
  { key: "view_transactions", label: "عرض صفحة الحركات", group: "transactions" },
  { key: "import_beneficiaries", label: "استيراد مستفيدين", group: "beneficiaries" },
  { key: "add_beneficiary", label: "إضافة مستفيد جديد", group: "beneficiaries" },
  { key: "edit_beneficiary", label: "تعديل بيانات المستفيدين", group: "beneficiaries" },
  { key: "delete_beneficiary", label: "حذف المستفيدين (نهائياً أو مؤقتاً)", group: "beneficiaries" },
  { key: "manage_recycle_bin", label: "إدارة سلة المحذوفات", group: "beneficiaries" },

  { key: "view_facilities", label: "عرض المرافق الصحية", group: "facilities" },
  { key: "add_facility", label: "إضافة مرفق جديد", group: "facilities" },
  { key: "edit_facility", label: "تعديل بيانات المرافق", group: "facilities" },
  { key: "delete_facility", label: "حذف المرافق من النظام", group: "facilities" },

  { key: "deduct_balance", label: "إمكانية خصم الرصيد (نقطة بيع)", group: "transactions" },
  { key: "cancel_transactions", label: "إلغاء الحركات المالية", group: "transactions" },
  { key: "correct_transactions", label: "إعادة خصم الرصيد / تصحيح حركات", group: "transactions" },
  { key: "edit_transaction", label: "تعديل الحركات المالية", group: "transactions" },
  { key: "delete_transaction", label: "حذف الحركات المالية (نهائياً أو مؤقتاً)", group: "transactions" },
  { key: "add_manual_transaction", label: "إضافة حركات يدوية", group: "transactions" },
  { key: "edit_any_facility_transaction", label: "تعديل الحركات لأي مرفق", group: "transactions" },

  { key: "view_beneficiaries", label: "عرض قائمة المستفيدين", group: "reports" },
  { key: "view_dental_beneficiaries", label: "عرض مستفيدي خدمات الأسنان", group: "dental" },
  { key: "view_reports", label: "عرض التقارير الإحصائية (المفصلة)", group: "reports" },
  { key: "view_customs_facility_reports", label: "عرض وتصدير تقارير المرفق للجمارك", group: "reports" },
  { key: "view_audit_log", label: "عرض سجل المراقبة (Audit Log)", group: "reports" },
  { key: "export_data", label: "تصدير التقارير والبيانات (Excel/PDF)", group: "reports" },

  { key: "print_cards", label: "طباعة الكروت والبطاقات", group: "operations" },
  { key: "manage_card_numbering", label: "إدارة ترقيم البطاقات (استيراد ومعاينة)", group: "operations" },
  { key: "migrate_card_numbering", label: "ترحيل أرقام البطاقات (تنفيذ نهائي)", group: "operations" },
  { key: "cash_claim", label: "إمكانية الكاش العائلي", group: "operations" },

  { key: "manage_users", label: "إدارة الحسابات (إنشاء، تعديل، حذف، صلاحيات)", group: "admin" },
  { key: "manage_facility_staff", label: "إدارة حسابات المرفق (فروع وموظفون وصلاحياتهم)", group: "facilities" },
  { key: "manage_companies", label: "إدارة شركات التأمين والسياسات", group: "companies" },
  { key: "dental_services", label: "صلاحية خدمات الأسنان (خصم، حركات، كشف)", group: "dental" },
  { key: "optics_services", label: "صلاحية خدمات البصريات (خصم، حركات، كشف)", group: "optics" },
  { key: "view_optics_beneficiaries", label: "عرض مستفيدي خدمات البصريات", group: "optics" },
  { key: "physiotherapy_services", label: "صلاحية خدمات العلاج الطبيعي (خصم، حركات، كشف)", group: "optics" }, // Using optics group for now or create a new group
  { key: "view_physiotherapy_beneficiaries", label: "عرض مستفيدي خدمات العلاج الطبيعي", group: "optics" },
  { key: "equestrian_services", label: "صلاحية خدمات الفروسية (خصم، حركات، كشف)", group: "equestrian" },
  { key: "view_equestrian_beneficiaries", label: "عرض مستفيدي خدمات الفروسية", group: "equestrian" },
  { key: "pharmacy_services", label: "صلاحية خدمات الصيدلية (صرف، حركات، كشف)", group: "pharmacy" },
  { key: "cancel_pharmacy_dispense_item", label: "إلغاء بند من فاتورة صيدلية", group: "pharmacy" },
  { key: "view_pharmacy_beneficiaries", label: "عرض مستفيدي خدمات الصيدلية", group: "pharmacy" },
  { key: "manage_pharmacy_chronic", label: "إدارة الأدوية المزمنة (استيراد، إضافة، تعديل، صرف مبكر)", group: "pharmacy" },
  { key: "delete_pharmacy_chronic", label: "حذف (إيقاف) الأدوية المزمنة للمستفيدين وإعادتها", group: "pharmacy" },
  { key: "manage_pharmacy_phones", label: "إدارة هواتف مستفيدي الصيدلية وكلمات مرور الأسر (استيراد وتعديل)", group: "pharmacy" },
  { key: "manual_pharmacy_dispense", label: "خصم صيدلية يدوي (روتيني أو مزمن) باسم مرفق محدد", group: "pharmacy" },
];

export const PERMISSION_KEYS = PERMISSION_DEFINITIONS.map((d) => d.key);

export const PERMISSION_LABELS: Record<PermissionKey, string> = PERMISSION_DEFINITIONS.reduce(
  (acc, def) => {
    acc[def.key] = def.label;
    return acc;
  },
  {} as Record<PermissionKey, string>,
);

const PERMISSION_GROUP_LABELS: Record<PermissionGroupId, string> = {
  beneficiaries: "المستفيدون",
  facilities: "المرافق",
  transactions: "الحركات",
  reports: "التقارير",
  operations: "التشغيل",
  admin: "إدارة المستخدمين",
  companies: "شركات التأمين",
  dental: "خدمات الأسنان",
  optics: "خدمات البصريات",
  equestrian: "خدمات الفروسية",
  pharmacy: "خدمات الصيدلية",
};

export const PERMISSION_GROUPS = Object.entries(
  PERMISSION_GROUP_LABELS,
).map(([groupId, groupLabel]) => ({
  groupId: groupId as PermissionGroupId,
  groupLabel,
  keys: PERMISSION_DEFINITIONS.filter((d) => d.group === groupId).map((d) => d.key),
}));

function toBooleanPermissionValue(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function buildPermissionsFromEnabledKeys(enabled: ReadonlyArray<PermissionKey>): ManagerPermissions {
  const enabledSet = new Set<PermissionKey>(enabled);
  const result = {} as ManagerPermissions;
  for (const key of PERMISSION_KEYS) {
    result[key] = enabledSet.has(key);
  }
  return result;
}

const EMPLOYEE_ALLOWED_PERMISSION_KEYS = [
  "view_dashboard",
  "view_transactions",
  "view_beneficiaries",
  "view_dental_beneficiaries",
  "view_facilities",
  "cash_claim",
  "dental_services",
  "optics_services",
  "view_optics_beneficiaries",
  "physiotherapy_services",
  "view_physiotherapy_beneficiaries",
  "equestrian_services",
  "view_equestrian_beneficiaries",
  "pharmacy_services",
  "view_pharmacy_beneficiaries",
  "manage_pharmacy_chronic",
  "delete_pharmacy_chronic",
  "manage_pharmacy_phones",
  "manual_pharmacy_dispense",
] as const satisfies ReadonlyArray<PermissionKey>;

/**
 * قوائم المستفيدين (كل صلاحيات «عرض المستفيدين») للإدارة فقط: المرفق يبحث برقم البطاقة ويخصم ولا يتصفح القوائم.
 */
const FACILITY_ALLOWED_PERMISSION_KEYS = [
  "view_dashboard",
  "view_transactions",
  "view_customs_facility_reports",
  "deduct_balance",
  "dental_services",
  "optics_services",
  "physiotherapy_services",
  "equestrian_services",
  "pharmacy_services",
  "cancel_pharmacy_dispense_item",
  "manage_facility_staff",
  // حساسة: لا تُمنح افتراضيًا. تعمل ضمن مجموعة المرفق (حسابه وفروعه) فقط.
  "export_data",
  "cancel_transactions",
  "edit_transaction",
  "delete_transaction",
] as const satisfies ReadonlyArray<PermissionKey>;

/** خاص بالمرفق وحده: لا يظهر في صلاحيات المدير ولا الموظف (تقارير الجمارك، وإدارة فروع المرفق). */
const FACILITY_ONLY_PERMISSION_KEYS: ReadonlyArray<PermissionKey> = ["view_customs_facility_reports", "manage_facility_staff"];
const MANAGER_ALLOWED_PERMISSION_KEYS = PERMISSION_KEYS.filter((key) => !FACILITY_ONLY_PERMISSION_KEYS.includes(key));

const ROLE_ALLOWED_PERMISSION_KEYS: Record<PermissionPolicyRole, ReadonlyArray<PermissionKey>> = {
  ADMIN: PERMISSION_KEYS,
  SUPER_ADMIN: PERMISSION_KEYS,
  COMPANY_ADMIN: MANAGER_ALLOWED_PERMISSION_KEYS,
  MANAGER: MANAGER_ALLOWED_PERMISSION_KEYS,
  EMPLOYEE: EMPLOYEE_ALLOWED_PERMISSION_KEYS,
  FACILITY: FACILITY_ALLOWED_PERMISSION_KEYS,
};

const ROLE_DEFAULT_ENABLED_PERMISSION_KEYS: Record<
  PermissionPolicyRole,
  ReadonlyArray<PermissionKey>
> = {
  ADMIN: PERMISSION_KEYS,
  SUPER_ADMIN: PERMISSION_KEYS,
  COMPANY_ADMIN: PERMISSION_KEYS,
  MANAGER: [
    "view_dashboard",
    "view_transactions",
    "view_beneficiaries",
    "view_dental_beneficiaries",
    "view_optics_beneficiaries",
    "view_physiotherapy_beneficiaries",
    "view_equestrian_beneficiaries",
    "view_pharmacy_beneficiaries",
    "deduct_balance",
    "dental_services",
    "optics_services",
    "physiotherapy_services",
    "equestrian_services",
    "pharmacy_services",
  ],
  EMPLOYEE: [
    "view_dashboard",
    "view_transactions",
    "view_beneficiaries",
    "view_dental_beneficiaries",
    "view_optics_beneficiaries",
    "view_physiotherapy_beneficiaries",
    "view_equestrian_beneficiaries",
    "view_pharmacy_beneficiaries",
    "view_facilities",
    "cash_claim",
    "dental_services",
    "optics_services",
    "physiotherapy_services",
    "equestrian_services",
    "pharmacy_services",
  ],
  FACILITY: [
    "view_dashboard",
    "view_transactions",
    "deduct_balance",
    "dental_services",
    "optics_services",
    "physiotherapy_services",
    "equestrian_services",
    "pharmacy_services",
  ],
};

export const ROLE_LABELS: Record<PermissionPolicyRole, string> = {
  ADMIN: "مبرمج",
  SUPER_ADMIN: "المبرمج",
  COMPANY_ADMIN: "مدير شركة",
  MANAGER: "مدير",
  EMPLOYEE: "موظف",
  FACILITY: "مرفق",
};

export function getEmptyPermissions(): ManagerPermissions {
  return buildPermissionsFromEnabledKeys([]);
}

/**
 * صلاحيات المرفق الافتراضية بحسب نوعه: الأساسية + خدمة نوعه فقط (بدل منحه الخدمات الخمس ثم ضبطه يدويًا).
 * النوع غير المعروف أو العام (مشفى/عيادة) يأخذ الأساسية فقط.
 */
const FACILITY_BASE_DEFAULT_KEYS = ["view_dashboard", "view_transactions", "deduct_balance"] as const satisfies ReadonlyArray<PermissionKey>;
const FACILITY_SERVICE_DEFAULT_KEYS: Record<string, ReadonlyArray<PermissionKey>> = {
  DENTAL: ["dental_services"],
  OPTICS: ["optics_services"],
  PHYSIOTHERAPY: ["physiotherapy_services"],
  EQUESTRIAN: ["equestrian_services"],
  PHARMACY: ["pharmacy_services"],
};

/** مفاتيح الخدمات الخمس، والحساسة التي لا تُمنح افتراضيًا (تستعملها شاشة التدقيق والمنح الجماعي). */
export const FACILITY_SERVICE_KEYS = ["dental_services", "optics_services", "physiotherapy_services", "equestrian_services", "pharmacy_services"] as const satisfies ReadonlyArray<PermissionKey>;
export const FACILITY_SENSITIVE_KEYS = ["export_data", "cancel_transactions", "edit_transaction", "delete_transaction"] as const satisfies ReadonlyArray<PermissionKey>;

export function getFacilityTypeServiceKeys(facilityType?: string | null): ReadonlyArray<PermissionKey> {
  return FACILITY_SERVICE_DEFAULT_KEYS[typeof facilityType === "string" ? facilityType.trim().toUpperCase() : ""] ?? [];
}

export function getDefaultFacilityPermissions(facilityType?: string | null): ManagerPermissions {
  const type = typeof facilityType === "string" ? facilityType.trim().toUpperCase() : "";
  return buildPermissionsFromEnabledKeys([
    ...FACILITY_BASE_DEFAULT_KEYS,
    ...(FACILITY_SERVICE_DEFAULT_KEYS[type] ?? []),
  ]);
}

/** مجموعات الصلاحيات التي يراها هذا الدور فقط (المرفق لا يرى صلاحيات المدراء ولا المقفلة). */
export function getPermissionGroupsForRole(role: PermissionPolicyRole) {
  const allowed = new Set(getAllowedPermissionKeysForRole(role));
  return PERMISSION_GROUPS
    .map((group) => ({ ...group, keys: group.keys.filter((key) => allowed.has(key)) }))
    .filter((group) => group.keys.length > 0);
}

export function getAllPermissionsEnabled(): ManagerPermissions {
  return buildPermissionsFromEnabledKeys(PERMISSION_KEYS);
}

function getRoleAsPolicyRole(role: PermissionPolicyRole): PermissionPolicyRole {
  if (role === "SUPER_ADMIN" || role === "ADMIN" || role === "COMPANY_ADMIN" || role === "MANAGER" || role === "EMPLOYEE" || role === "FACILITY") {
    return role;
  }
  return "FACILITY";
}

export function getAllowedPermissionKeysForRole(
  role: PermissionPolicyRole,
): ReadonlyArray<PermissionKey> {
  return ROLE_ALLOWED_PERMISSION_KEYS[getRoleAsPolicyRole(role)];
}

export function getLockedPermissionKeysForRole(
  role: PermissionPolicyRole,
): ReadonlyArray<PermissionKey> {
  const allowed = new Set(getAllowedPermissionKeysForRole(role));
  return PERMISSION_KEYS.filter((key) => !allowed.has(key));
}

export function isPermissionAllowedForRole(
  role: PermissionPolicyRole,
  permission: PermissionKey,
): boolean {
  return getAllowedPermissionKeysForRole(role).includes(permission);
}

export function getDefaultPermissionsForRole(role: PermissionPolicyRole): ManagerPermissions {
  return buildPermissionsFromEnabledKeys(ROLE_DEFAULT_ENABLED_PERMISSION_KEYS[getRoleAsPolicyRole(role)]);
}

export function normalizeManagerPermissions(
  value: unknown,
  fallback?: Partial<ManagerPermissions>,
): ManagerPermissions {
  let raw = value;

  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = {};
    }
  }

  const rawObj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const result = {} as ManagerPermissions;

  for (const key of PERMISSION_KEYS) {
    const base = fallback?.[key];
    const incoming = rawObj[key];
    result[key] = toBooleanPermissionValue(incoming ?? base ?? false);
  }

  return result;
}

export function normalizeManagerPermissionsForRole(
  role: PermissionPolicyRole,
  value: unknown,
  fallback?: Partial<ManagerPermissions>,
): ManagerPermissions {
  const policyRole = getRoleAsPolicyRole(role);
  const normalized = normalizeManagerPermissions(
    value,
    fallback ?? getDefaultPermissionsForRole(policyRole),
  );

  if (policyRole === "ADMIN" || policyRole === "SUPER_ADMIN") {
    return getAllPermissionsEnabled();
  }

  const allowedSet = new Set(getAllowedPermissionKeysForRole(policyRole));
  const result = {} as ManagerPermissions;
  for (const key of PERMISSION_KEYS) {
    result[key] = allowedSet.has(key) ? normalized[key] : false;
  }
  return result;
}

export function resolvePermissionRole(account: {
  role?: string | null;
  is_admin?: boolean | null;
  is_manager?: boolean | null;
  is_employee?: boolean | null;
}): PermissionPolicyRole {
  if (account.role === "SUPER_ADMIN") return "SUPER_ADMIN";
  if (account.role === "COMPANY_ADMIN") return "COMPANY_ADMIN";
  if (account.role === "ADMIN" || account.is_admin) return "ADMIN";
  if (account.role === "MANAGER" || account.is_manager) return "MANAGER";
  if (account.role === "EMPLOYEE" || account.is_employee) return "EMPLOYEE";
  if (account.role === "FACILITY") return "FACILITY";
  return "FACILITY";
}

export type PermissionPresetId =
  | "none"
  | "facility_basic"
  | "manager_basic"
  | "employee_cash"
  | "full_access";

export const PERMISSION_PRESETS: ReadonlyArray<{
  id: PermissionPresetId;
  label: string;
  description: string;
}> = [
  { id: "manager_basic", label: "مدير افتراضي", description: "عرض المستفيدين + خصم الرصيد" },
  { id: "employee_cash", label: "موظف كاش", description: "كاش عائلي + عرض المستفيدين والمرافق" },
  { id: "facility_basic", label: "افتراضي حسب نوع المرفق", description: "الأساسية + خدمة نوع المرفق فقط" },
  { id: "full_access", label: "كل الصلاحيات", description: "منح جميع الصلاحيات" },
  { id: "none", label: "إلغاء الكل", description: "إيقاف جميع الصلاحيات" },
];

const PRESET_IDS_BY_ROLE: Record<PermissionPolicyRole, ReadonlyArray<PermissionPresetId>> = {
  ADMIN: ["full_access", "none"],
  SUPER_ADMIN: ["full_access", "none"],
  COMPANY_ADMIN: ["manager_basic", "full_access", "none"],
  MANAGER: ["manager_basic", "full_access", "none"],
  EMPLOYEE: ["employee_cash", "full_access", "none"],
  FACILITY: ["facility_basic", "full_access", "none"],
};

export function getPermissionPresetsForRole(
  role: PermissionPolicyRole,
): ReadonlyArray<(typeof PERMISSION_PRESETS)[number]> {
  const ids = new Set(PRESET_IDS_BY_ROLE[getRoleAsPolicyRole(role)]);
  return PERMISSION_PRESETS.filter((preset) => ids.has(preset.id));
}

export function getPermissionPreset(
  presetId: PermissionPresetId,
  role?: PermissionPolicyRole,
  facilityType?: string | null,
): ManagerPermissions {
  const rawPreset =
    presetId === "full_access"
      ? { ...getAllPermissionsEnabled(), cancel_pharmacy_dispense_item: role !== "FACILITY" }
      : presetId === "manager_basic"
        ? getDefaultPermissionsForRole("MANAGER")
        : presetId === "employee_cash"
          ? getDefaultPermissionsForRole("EMPLOYEE")
          : presetId === "facility_basic"
            ? getDefaultFacilityPermissions(facilityType)
            : getEmptyPermissions();

  if (!role) return rawPreset;
  return normalizeManagerPermissionsForRole(role, rawPreset, getDefaultPermissionsForRole(role));
}
