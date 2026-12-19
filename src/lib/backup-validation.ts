import { z } from "zod";

function normalizeTransactionType(value: unknown): unknown {
  if (typeof value === "number") {
    if (value === 1) return "MEDICINE";
    if (value === 2) return "SUPPLIES";
    return value;
  }

  if (typeof value !== "string") return value;

  const v = value.trim().toUpperCase();

  const medicineAliases = new Set([
    "MEDICINE",
    "MEDICATION",
    "MEDICINES",
    "MED",
    "MEDS",
    "DRUG",
    "DRUGS",
    "DOAA",
    "DOA",
    "DWA",
    "DWAYA",
    "ADWIA",
    "DOUAA",
    "\u062F\u0648\u0627\u0621",
    "\u062F\u0648\u0627\u0621\u0020",
    "\u062F\u0648\u0627\u0621\u0020\u0637\u0628\u064A",
    "\u0627\u062F\u0648\u064A\u0629",
    "\u0623\u062F\u0648\u064A\u0629",
    "\u0639\u0644\u0627\u062C",
  ]);

  const suppliesAliases = new Set([
    "SUPPLIES",
    "SUPPLY",
    "MATERIAL",
    "MATERIALS",
    "EQUIPMENT",
    "TOOLS",
    "CONSUMABLES",
    "\u0645\u0633\u062A\u0644\u0632\u0645\u0627\u062A",
    "\u0645\u0633\u062A\u0644\u0632\u0645",
  ]);

  const importAliases = new Set([
    "IMPORT",
    "IMPORTED",
    "INITIAL",
    "OPENING",
    "OPENING_BALANCE",
    "BALANCE_IMPORT",
    "\u0627\u0633\u062A\u064A\u0631\u0627\u062F",
    "\u0631\u0635\u064A\u062F\u0020\u0645\u0633\u062A\u0648\u0631\u062F",
    "\u0631\u0635\u064A\u062F\u0020\u0645\u0633\u062A\u062E\u062F\u0645",
  ]);

  const cancellationAliases = new Set([
    "CANCELLATION",
    "CANCELLED",
    "CANCEL",
    "REVERSAL",
    "REVERSE",
    "إلغاء",
    "الغاء",
    "ملغي",
    "ملغاة",
  ]);

  const settlementAliases = new Set([
    "SETTLEMENT",
    "SETTLE",
    "DEBT_SETTLEMENT",
    "DEBT_SETTLEMENT",
    "تسوية",
    "تسويه",
    "تسوية_مديونية",
    "تسوية مديونية",
  ]);

  const dentalAliases = new Set([
    "DENTAL",
    "DENTISTRY",
    "TEETH",
    "اسنان",
    "أسنان",
    "خدمات الأسنان",
  ]);

  const opticsAliases = new Set([
    "OPTICS",
    "OPTIC",
    "VISION",
    "EYE",
    "بصريات",
    "نظارات",
    "عيون",
  ]);

  const generalAliases = new Set([
    "GENERAL",
    "GENERAL_SERVICE",
    "عام",
    "كشف عام",
  ]);

  const physiotherapyAliases = new Set([
    "PHYSIOTHERAPY",
    "PHYSIO",
    "PHYSICAL_THERAPY",
    "علاج طبيعي",
    "العلاج الطبيعي",
  ]);

  const equestrianAliases = new Set([
    "EQUESTRIAN",
    "HORSE",
    "HORSES",
    "فروسية",
    "الفروسية",
    "خيل",
    "خيول",
  ]);

  if (medicineAliases.has(v)) return "MEDICINE";
  if (suppliesAliases.has(v)) return "SUPPLIES";
  if (importAliases.has(v)) return "IMPORT";
  if (cancellationAliases.has(v)) return "CANCELLATION";
  if (settlementAliases.has(v)) return "SETTLEMENT";
  if (dentalAliases.has(v)) return "DENTAL";
  if (opticsAliases.has(v)) return "OPTICS";
  if (generalAliases.has(v)) return "GENERAL";
  if (physiotherapyAliases.has(v)) return "PHYSIOTHERAPY";
  if (equestrianAliases.has(v)) return "EQUESTRIAN";

  return value;
}

const userSchema = z.object({
  id: z.string(),
  name: z.string(),
  username: z.string(),
  password_hash: z.string().nullable().optional(),
  is_admin: z.boolean().optional().default(false),
  is_manager: z.boolean().optional().default(false),
  manager_permissions: z.any().optional(),
  must_change_password: z.boolean().optional().default(false),
  deleted_at: z.string().nullable().optional(),
  created_at: z.string(),
});

const providerSchema = z.object({
  id: z.string(),
  card_number: z.string(),
  name: z.string(),
  birth_date: z.string().nullable().optional(),
  total_balance: z.number(),
  remaining_balance: z.number(),
  status: z.enum(["ACTIVE", "FINISHED", "SUSPENDED"]),
  pin_hash: z.string().nullable().optional(),
  failed_attempts: z.number().optional().default(0),
  locked_until: z.string().nullable().optional(),
  deleted_at: z.string().nullable().optional(),
  created_at: z.string(),
  company_id: z.string().nullable().optional(),
});

const transactionSchema = z.object({
  id: z.string(),
  beneficiary_id: z.string(),
  facility_id: z.string(),
  amount: z.number(),
  type: z.preprocess(normalizeTransactionType, z.enum([
    "MEDICINE",
    "SUPPLIES",
    "IMPORT",
    "CANCELLATION",
    "SETTLEMENT",
    "DENTAL",
    "OPTICS",
    "GENERAL",
    "PHYSIOTHERAPY",
    "EQUESTRIAN",
    "PHARMACY",
  ])),
  is_cancelled: z.boolean().optional().default(false),
  original_transaction_id: z.string().nullable().optional(),
  created_at: z.string(),
  company_id: z.string().nullable().optional(),
  policy_period_id: z.string().nullable().optional(),
  service_type_id: z.string().nullable().optional(),
  idempotency_key: z.string().nullable().optional(),
  service_category: z.string().nullable().optional(),
  actual_company_share: z.number().nullable().optional(),
  actual_patient_share: z.number().nullable().optional(),
  original_company_share: z.number().nullable().optional(),
  original_patient_share: z.number().nullable().optional(),
  ceiling_consumed: z.number().nullable().optional(),
  remaining_ceiling_before: z.number().nullable().optional(),
  remaining_ceiling_after: z.number().nullable().optional(),
  consumed_before: z.number().nullable().optional(),
  consumed_after: z.number().nullable().optional(),
  policy_snapshot: z.unknown().optional(),
  calc_metadata: z.unknown().optional(),
});

const auditLogSchema = z.object({
  id: z.string(),
  facility_id: z.string().nullable().optional(),
  user: z.string(),
  action: z.string(),
  metadata: z.any().optional(),
  created_at: z.string(),
});

const notificationSchema = z.object({
  id: z.string(),
  beneficiary_id: z.string(),
  title: z.string(),
  message: z.string(),
  amount: z.number().nullable().optional(),
  is_read: z.boolean().optional().default(false),
  created_at: z.string(),
});

export const backupSchema = z.object({
  version: z.literal("1.0"),
  scope: z.enum(["full", "company"]).optional(),
  exported_at: z.string(),
  created_by: z.string().optional(),
  includes_sensitive: z.boolean(),
  data: z.object({
    companies: z.array(z.object({
      id: z.string(), name: z.string(), code: z.string(), is_active: z.boolean().optional(),
      general_ceiling: z.number().nullable().optional(), general_coverage: z.number().optional(),
      medicine_ceiling: z.number().nullable().optional(), medicine_coverage: z.number().optional(),
      dental_ceiling: z.number().nullable().optional(), dental_coverage: z.number().optional(),
      card_pattern: z.string().nullable().optional(), deleted_at: z.coerce.date().nullable().optional(),
    })).optional(),
    service_types: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), is_active: z.boolean().optional() })).optional(),
    policy_periods: z.array(z.object({
      id: z.string(), name: z.string(), company_id: z.string().nullable(),
      status: z.enum(["ACTIVE", "ARCHIVED"]), starts_on: z.coerce.date(), ends_on: z.coerce.date(),
      late_until: z.coerce.date().nullable().optional(), created_at: z.coerce.date(),
      opened_by: z.string().nullable().optional(), archived_at: z.coerce.date().nullable().optional(),
      archived_by: z.string().nullable().optional(), notes: z.string().nullable().optional(),
    })).optional(),
    policy_period_snapshots: z.array(z.object({
      id: z.string(), policy_period_id: z.string(), beneficiary_id: z.string(), company_id: z.string().nullable(),
      card_number: z.string(), name: z.string(), status: z.enum(["ACTIVE", "FINISHED", "SUSPENDED"]),
      completed_via: z.string().nullable(), total_balance: z.number(), remaining_balance: z.number(), spent: z.number(),
      service_usage: z.unknown().optional(), created_at: z.coerce.date(),
    })).optional(),
    users: z.array(userSchema),
    providers: z.array(providerSchema),
    transactions: z.array(transactionSchema),
    audit_logs: z.array(auditLogSchema),
    notifications: z.array(notificationSchema),
  }),
});

export type BackupData = z.infer<typeof backupSchema>;
