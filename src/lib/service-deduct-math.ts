/**
 * حسابات معاينة الخصم على الشاشة (الحصص والسقف). الخادم يعيد الحساب عند التسجيل ويعتمد قيمه،
 * فهذه للعرض والتحذير فقط، وتُستعمل في شاشة الخصم وفي نافذة الإضافة اليدوية.
 */

/** تصنيفات الأسنان الفرعية وتغطيتها من إعدادات الشركة (dental_settings). */
export type DentalSubSettings = Partial<Record<"ortho" | "implant" | "prosthetics", { enabled?: boolean; coverage?: number | string }>>;

export const DENTAL_SUB_CATEGORIES = [
  { key: "ortho", value: "DENTAL_ORTHO", label: "تقويم الأسنان" },
  { key: "implant", value: "DENTAL_IMPLANT", label: "زراعة الأسنان" },
  { key: "prosthetics", value: "DENTAL_PROSTHETICS", label: "تركيبات الأسنان" },
] as const;

/** إعدادات JSON القادمة من الشركة إلى كائن آمن (أو null). */
export function asDentalSettings(value: unknown): DentalSubSettings | null {
  return value && typeof value === "object" ? (value as DentalSubSettings) : null;
}

/** هل للشركة تصنيف أسنان فرعي مفعّل؟ */
export function hasDentalSubCategories(settings: DentalSubSettings | null): boolean {
  return DENTAL_SUB_CATEGORIES.some((item) => settings?.[item.key]?.enabled);
}

/** نسبة تغطية الشركة: تصنيف الأسنان المختار إن كان مفعّلاً، وإلا التغطية العامة (100 - التحمل). */
export function coveragePercent(settings: DentalSubSettings | null, subCategory: string | null, copayPercentage: number): number {
  const picked = DENTAL_SUB_CATEGORIES.find((item) => item.value === subCategory);
  const custom = picked ? settings?.[picked.key] : undefined;
  return custom?.enabled ? Number(custom.coverage) : 100 - copayPercentage;
}

export type DeductShares = {
  /** المتبقي من السقف (Infinity إن كان مفتوحاً). */
  remaining: number;
  /** حصة الشركة قبل تطبيق السقف. */
  originalCompanyShare: number;
  actualCompanyShare: number;
  actualPatientShare: number;
  /** الجلسات التي تتجاوز المتبقي (العلاج الطبيعي). */
  exceededSessions: number;
  isPartial: boolean;
  isCeilingExhausted: boolean;
};

/**
 * @param sessions العلاج الطبيعي: الرصيد بعدد الجلسات بلا حصص مالية.
 * @param ceiling السقف السنوي (null = مفتوح).
 * @param consumed المستهلك من السقف حتى الآن.
 */
export function computeDeductShares(input: { amountNum: number; coveragePercent: number; ceiling: number | null; consumed: number; sessions: boolean }): DeductShares {
  const { amountNum, ceiling, consumed, sessions } = input;
  const remaining = ceiling !== null ? Math.max(0, ceiling - consumed) : Infinity;
  const isCeilingExhausted = ceiling !== null && remaining <= 0;

  if (sessions) {
    const exceededSessions = ceiling === null ? 0 : Math.max(0, amountNum - remaining);
    return { remaining, originalCompanyShare: amountNum, actualCompanyShare: amountNum, actualPatientShare: 0, exceededSessions, isPartial: exceededSessions > 0 && remaining > 0, isCeilingExhausted };
  }

  const copayFactor = (100 - input.coveragePercent) / 100;
  const originalCompanyShare = amountNum * (1 - copayFactor);
  const actualCompanyShare = ceiling === null ? originalCompanyShare : Math.min(originalCompanyShare, remaining);
  return {
    remaining,
    originalCompanyShare,
    actualCompanyShare,
    actualPatientShare: amountNum - actualCompanyShare,
    exceededSessions: 0,
    isPartial: ceiling !== null && originalCompanyShare > remaining && remaining > 0,
    isCeilingExhausted,
  };
}
