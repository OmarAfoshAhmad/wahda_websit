import { z } from "zod";
import { roundCurrency } from "@/lib/money";

const AMOUNT_EPSILON = 1e-9;
export const MAX_DEDUCTION_AMOUNT = 5000;

// مُوحَّدة مع roundCurrency — المصدر الوحيد للحقيقة في التقريب المالي
export function normalizeMoneyAmount(value: number): number {
  return roundCurrency(value);
}

export function isAllowedDeductionAmount(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0) return false;
  const normalized = normalizeMoneyAmount(value);
  // Reject numbers with more than 2 decimal digits.
  if (Math.abs(value - normalized) > AMOUNT_EPSILON) return false;
  if (normalized >= 1) {
    const integerPart = Math.floor(normalized);
    const fraction = normalizeMoneyAmount(normalized - integerPart);
    return (
      Math.abs(fraction - 0) < AMOUNT_EPSILON
      || Math.abs(fraction - 0.25) < AMOUNT_EPSILON
      || Math.abs(fraction - 0.5) < AMOUNT_EPSILON
    );
  }
  return Math.abs(normalized - 0.25) < AMOUNT_EPSILON || Math.abs(normalized - 0.5) < AMOUNT_EPSILON;
}

export const AMOUNT_POLICY_ERROR = "المسموح فقط: رقم صحيح أو رقم ينتهي بـ 0.25 أو 0.50 (وأقل من 1 فقط 0.25 أو 0.50)";
export const MAX_AMOUNT_POLICY_ERROR = `الحد الأقصى لقيمة الخصم هو ${MAX_DEDUCTION_AMOUNT}`;

export const loginSchema = z.object({
  username: z.string().min(1, "اسم المستخدم مطلوب").max(50, "اسم المستخدم طويل جداً"),
  password: z.string().min(1, "كلمة المرور مطلوبة").max(128, "كلمة المرور طويلة جداً"),
});

export const BASE_BALANCE_DEDUCTION_TYPES = ["MEDICINE", "SUPPLIES", "GENERAL"] as const;

/** الحد الأقصى 5000 وقاعدة الكسور يخصان الخصم من الرصيد الأساسي فقط؛ فواتير الخدمات المعزولة يحكمها السقف السنوي. */
export function isBaseBalanceDeductionType(type: string): boolean {
  return (BASE_BALANCE_DEDUCTION_TYPES as readonly string[]).includes(type);
}

export const INVOICE_PRECISION_ERROR = "الحد الأقصى لكسور المبلغ هو قرشان (رقمان عشريان)";
export const SESSIONS_POLICY_ERROR = "عدد جلسات العلاج الطبيعي يجب أن يكون عدداً صحيحاً أكبر من صفر";

export const deductionSchema = z.object({
  card_number: z.string().min(1, "رقم البطاقة مطلوب").max(50, "رقم البطاقة طويل جداً").regex(/^[A-Za-z0-9؀-ۿ\s\-_]+$/, "رقم البطاقة يحتوي على أحرف غير مسموحة"),
  amount: z.coerce.number().positive("يجب أن يكون المبلغ أكبر من الصفر"),
  type: z.enum(["MEDICINE", "SUPPLIES", "GENERAL", "DENTAL", "OPTICS", "PHYSIOTHERAPY", "EQUESTRIAN"], {
    message: "يرجى اختيار نوع العملية",
  }),
}).superRefine((data, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", path: ["amount"], message });
  if (data.type === "PHYSIOTHERAPY") {
    if (!Number.isInteger(data.amount)) fail(SESSIONS_POLICY_ERROR);
    return;
  }
  if (isBaseBalanceDeductionType(data.type)) {
    if (data.amount > MAX_DEDUCTION_AMOUNT) fail(MAX_AMOUNT_POLICY_ERROR);
    else if (!isAllowedDeductionAmount(data.amount)) fail(AMOUNT_POLICY_ERROR);
    return;
  }
  if (Math.abs(data.amount - normalizeMoneyAmount(data.amount)) > AMOUNT_EPSILON) fail(INVOICE_PRECISION_ERROR);
});

export const createFacilitySchema = z.object({
  name: z.string().min(2, "الاسم يجب أن يكون حرفين على الأقل").max(100, "الاسم طويل جداً"),
  username: z
    .string()
    .min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل")
    .max(50, "اسم المستخدم طويل جداً")
    .regex(/^[a-z0-9_]+$/, "اسم المستخدم يجب أن يحتوي على أحرف إنجليزية صغيرة وأرقام وشرطة سفلية فقط"),
  password: z
    .string()
    .min(8, "كلمة المرور يجب أن تكون 8 أحرف على الأقل")
    .max(128, "كلمة المرور طويلة جداً")
    .optional(),
  facility_type: z.enum(["AUTO", "HOSPITAL", "PHARMACY", "DENTAL", "OPTICS", "PHYSIOTHERAPY", "EQUESTRIAN"]).optional(),
});

export const updateFacilitySchema = z.object({
  id: z.string().min(1, "معرف المرفق مطلوب"),
  name: z.string().min(2, "الاسم يجب أن يكون حرفين على الأقل").max(100, "الاسم طويل جداً"),
  username: z
    .string()
    .min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل")
    .max(50, "اسم المستخدم طويل جداً")
    .regex(/^[a-z0-9_]+$/, "اسم المستخدم يجب أن يحتوي على أحرف إنجليزية صغيرة وأرقام وشرطة سفلية فقط"),
  facility_type: z.enum(["AUTO", "HOSPITAL", "PHARMACY", "DENTAL", "OPTICS", "PHYSIOTHERAPY", "EQUESTRIAN"]).optional(),
});

export const changePasswordSchema = z.object({
  newPassword: z
    .string()
    .min(8, "كلمة المرور يجب أن تكون 8 أحرف على الأقل")
    .max(128, "كلمة المرور طويلة جداً")
    .regex(/[A-Z]/, "يجب أن تحتوي على حرف كبير على الأقل")
    .regex(/[0-9]/, "يجب أن تحتوي على رقم على الأقل"),
  confirmPassword: z.string().min(1, "تأكيد كلمة المرور مطلوب").max(128, "كلمة المرور طويلة جداً"),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: "كلمتا المرور غير متطابقتين",
  path: ["confirmPassword"],
});

export const voluntaryChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, "كلمة المرور الحالية مطلوبة").max(128, "كلمة المرور طويلة جداً"),
  newPassword: z
    .string()
    .min(8, "كلمة المرور يجب أن تكون 8 أحرف على الأقل")
    .max(128, "كلمة المرور طويلة جداً")
    .regex(/[A-Z]/, "يجب أن تحتوي على حرف كبير على الأقل")
    .regex(/[0-9]/, "يجب أن تحتوي على رقم على الأقل"),
  confirmPassword: z.string().min(1, "تأكيد كلمة المرور مطلوب").max(128, "كلمة المرور طويلة جداً"),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: "كلمتا المرور غير متطابقتين",
  path: ["confirmPassword"],
});

export const updateBeneficiarySchema = z.object({
  id: z.string().min(1, "معرف المستفيد مطلوب"),
  name: z.string().min(2, "الاسم يجب أن يكون حرفين على الأقل").max(100, "الاسم طويل جداً"),
  card_number: z.string().min(3, "رقم البطاقة غير صالح").max(50, "رقم البطاقة طويل جداً").regex(/^[A-Za-z0-9\u0600-\u06FF\s\-_]+$/, "رقم البطاقة يحتوي على أحرف غير مسموحة"),
  birth_date: z.string().max(20, "تاريخ غير صالح").regex(/^(\d{4}(-\d{2}-\d{2})?)?$/, "صيغة التاريخ يجب أن تكون YYYY-MM-DD أو السنة فقط YYYY").optional(),
  status: z.enum(["ACTIVE", "FINISHED", "SUSPENDED"], {
    message: "حالة المستفيد غير صحيحة",
  }),
  is_legacy_card: z.boolean().optional(),
  suspended_reason: z.string().trim().max(300, "سبب الإيقاف طويل جدًا").optional(),
  total_balance: z.coerce.number().min(0, "الرصيد الكلي لا يمكن أن يكون سالباً").optional(),
  remaining_balance: z.coerce.number().min(0, "الرصيد المتبقي لا يمكن أن يكون سالباً").optional(),
  custom_ceilings: z.record(z.string(), z.union([z.number(), z.null()])).nullable().optional(),
}).refine(
  (data) => {
    if (data.remaining_balance !== undefined && data.total_balance !== undefined) {
      // FIX: منع الرصيد المتبقي من تجاوز الرصيد الكلي
      return data.remaining_balance <= data.total_balance;
    }
    return true;
  },
  { message: "الرصيد المتبقي لا يمكن أن يتجاوز الرصيد الكلي", path: ["remaining_balance"] }
);

export const createBeneficiarySchema = z.object({
  name: z.string().min(2, "الاسم يجب أن يكون حرفين على الأقل").max(100, "الاسم طويل جداً"),
  card_number: z.string().min(3, "رقم البطاقة غير صالح").max(50, "رقم البطاقة طويل جداً").regex(/^[A-Za-z0-9\u0600-\u06FF\s\-_]+$/, "رقم البطاقة يحتوي على أحرف غير مسموحة"),
  birth_date: z.string().max(20, "تاريخ غير صالح").regex(/^(\d{4}(-\d{2}-\d{2})?)?$/, "صيغة التاريخ يجب أن تكون YYYY-MM-DD أو السنة فقط YYYY").optional(),
  company_id: z.string().min(1, "معرف الشركة غير صالح").max(100, "معرف الشركة غير صالح").optional(),
});

export const updateInitialBalanceSchema = z.object({
  initialBalance: z.coerce
    .number()
    .int("يجب إدخال رقم صحيح")
    .min(1, "الحد الأدنى 1")
    .max(1_000_000, "الحد الأقصى 1,000,000"),
});

export const beneficiaryAuthSchema = z.object({
  card_number: z.string().min(1, "رقم البطاقة مطلوب").max(50, "رقم البطاقة طويل جداً"),
  pin: z.string().max(6, "PIN يجب أن يكون 6 أرقام").optional(),
});

export const setupPinSchema = z.object({
  card_number: z.string().min(1, "رقم البطاقة مطلوب").max(50, "رقم البطاقة طويل جداً"),
  pin: z.string().length(6, "PIN يجب أن يكون 6 أرقام").regex(/^\d{6}$/, "PIN يجب أن يكون أرقاماً فقط"),
  confirm_pin: z.string().length(6, "تأكيد PIN يجب أن يكون 6 أرقام").regex(/^\d{6}$/, "تأكيد PIN يجب أن يكون أرقاماً فقط"),
}).refine((data) => data.pin === data.confirm_pin, { message: "رمز PIN غير متطابق", path: ["confirm_pin"] });

export const requestOtpSchema = z.object({
  phone_number: z.string().min(7, "رقم الهاتف قصير جداً").max(20, "رقم الهاتف طويل جداً"),
});

export const verifyOtpSchema = z.object({
  phone_number: z.string().min(7, "رقم الهاتف قصير جداً").max(20, "رقم الهاتف طويل جداً"),
  code: z.string().length(6, "رمز التحقق يجب أن يكون 6 أرقام"),
});

export const beneficiaryLinkSchema = z.object({
  card_number: z.string().min(1, "رقم البطاقة مطلوب").max(50, "رقم البطاقة طويل جداً"),
});

export type CreateFacilityInput = z.infer<typeof createFacilitySchema>;
export type UpdateFacilityInput = z.infer<typeof updateFacilitySchema>;
export type CreateBeneficiaryInput = z.infer<typeof createBeneficiarySchema>;
