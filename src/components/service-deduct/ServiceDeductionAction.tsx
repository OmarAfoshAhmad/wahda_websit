"use client";

import React from "react";
import { CreditCard, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { Button, Input, Card, ConfirmationModal } from "@/components/ui";
import { formatCurrency } from "@/lib/money";
import { EQUESTRIAN_CATEGORIES, EQUESTRIAN_CATEGORY_LABELS, type EquestrianCategory } from "@/lib/constants";
import { DENTAL_SUB_CATEGORIES, asDentalSettings, computeDeductShares, coveragePercent, hasDentalSubCategories } from "@/lib/service-deduct-math";
import { useServiceDeductContext } from "./ServiceDeductContext";

export function ServiceDeductionAction() {
  const {
    service,
    beneficiary,
    amount,
    setAmount,
    subCategory,
    setSubCategory,
    selectedCategory,
    setSelectedCategory,
    selectedCategoryLabel,
    categoryCeilings,
    showConfirm,
    setShowConfirm,
    deducting,
    handleDeduct,
    yearlyConsumed,
    companyName,
    error,
    copayPercentage,
    success,
    resetSearchState,
  } = useServiceDeductContext();

  if (!beneficiary) return null;

  const isSuspended = beneficiary.status === "SUSPENDED";
  if (isSuspended) return null;

  const { sessions, unitLabel } = service;
  const isDental = service.slug === "dental";
  const isEquestrian = service.slug === "equestrian";

  const amountNum = parseFloat(amount) || 0;
  const hasAmount = amountNum > 0;

  // مسمّى الشركة للخدمة إن وُجد (service_aliases)، وإلا الاسم الافتراضي
  const settings = isDental ? asDentalSettings(beneficiary.company?.dental_settings) : null;
  const serviceAliases = beneficiary.company?.service_aliases as Record<string, string> | null | undefined;
  const serviceName = serviceAliases?.[service.code] || service.defaultTitle;
  const hasCustomPolicies = isDental && hasDentalSubCategories(settings);

  // السقف: سقف النوع المختار للفروسية، وإلا رصيد المستفيد السنوي
  const actualAnnualCeiling = isEquestrian ? categoryCeilings[selectedCategory] : beneficiary.total_balance;
  const {
    remaining,
    actualCompanyShare,
    actualPatientShare,
    exceededSessions,
    isPartial,
    isCeilingExhausted,
  } = computeDeductShares({
    amountNum,
    coveragePercent: coveragePercent(settings, isDental ? subCategory : null, copayPercentage),
    ceiling: actualAnnualCeiling,
    consumed: yearlyConsumed,
    sessions,
  });

  // اسم السقف في العبارات: نوع الخدمة للفروسية، وإلا اسم الخدمة
  const ceilingName = isEquestrian ? selectedCategoryLabel : service.label;
  const fmtAmount = (value: number) => (sessions ? Math.round(value).toLocaleString("ar-LY") : formatCurrency(value));

  if (success) {
    return (
      <Card className="p-6 border border-emerald-100 dark:border-emerald-950 bg-emerald-50/20 dark:bg-emerald-950/10 text-center rounded-xl flex flex-col items-center justify-center gap-3 min-h-[300px]">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-8 w-8 animate-bounce" />
        </div>
        <h3 className="text-lg font-black text-slate-900 dark:text-white">تم الاقتطاع بنجاح</h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-sm">
          تم تسجيل عملية اقتطاع {service.policyNoun} بقيمة <span className="font-black text-slate-800 dark:text-white">{fmtAmount(amountNum)} {unitLabel}</span> بنجاح للمستفيد {beneficiary.name}
        </p>
        <Button
          variant="outline"
          onClick={resetSearchState}
          className="mt-3 font-bold border-teal-600 text-teal-600 hover:bg-teal-50 dark:border-teal-500 dark:text-teal-400"
        >
          خصم خدمة أخرى
        </Button>
      </Card>
    );
  }

  return (
    <Card className="p-5 border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl shadow-sm space-y-4">
      <div className="pb-3 border-b border-slate-100 dark:border-slate-800 flex justify-between items-start">
        <div>
          <h3 className="font-black text-slate-900 dark:text-white">اقتطاع {serviceName}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {sessions ? "تسجيل عدد الجلسات فقط دون أي حساب مالي" : "تطبيق خصم مالي مباشر وحساب نسب التحمل"}
          </p>
        </div>
        {beneficiary.hasCustomCeiling && (
          <div className="flex items-center gap-1.5 bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400 px-2.5 py-1 rounded-md border border-amber-200 dark:border-amber-800/50">
            <span className="text-sm">🌟</span>
            <span className="text-[10px] font-black uppercase tracking-wider">سقف استثنائي</span>
          </div>
        )}
      </div>

      {/* الفروسية: نوع الخدمة (طوارئ أو إيواء وعمليات) ولكل منهما سقفه */}
      {isEquestrian && (
        <div className="grid grid-cols-2 gap-2">
          {(Object.values(EQUESTRIAN_CATEGORIES) as EquestrianCategory[]).map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => setSelectedCategory(category)}
              className={`rounded-lg border px-3 py-3 text-sm font-black transition-colors ${
                selectedCategory === category
                  ? "border-teal-500 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/30 dark:text-teal-300"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
              }`}
            >
              {EQUESTRIAN_CATEGORY_LABELS[category]}
              <span className="mt-1 block text-[11px] font-bold opacity-75">سقف {categoryCeilings[category].toLocaleString("en-US")} د.ل</span>
            </button>
          ))}
        </div>
      )}

      {/* الأسنان: اختيار التصنيف إذا كان هناك سياسات مخصصة */}
      {hasCustomPolicies && (
        <div className="space-y-1.5">
          <label className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400 dark:text-slate-550">
            تصنيف خدمة الأسنان
          </label>
          <select
            id="dental-subcategory-select"
            className="flex h-11 w-full rounded-md border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 px-3 py-2 text-sm font-bold text-slate-900 focus-visible:outline-none focus-visible:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            value={subCategory}
            onChange={(e) => {
              setSubCategory(e.target.value);
              setShowConfirm(false);
            }}
            disabled={deducting}
          >
            <option value="DENTAL">خدمات أسنان عامة ({100 - copayPercentage}% تغطية)</option>
            {DENTAL_SUB_CATEGORIES.map((item) => settings?.[item.key]?.enabled && (
              <option key={item.value} value={item.value}>{item.label} ({settings[item.key]?.coverage}% تغطية)</option>
            ))}
          </select>
        </div>
      )}

      {/* حقل القيمة */}
      <div className="space-y-1.5">
        <label className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500">
          {sessions ? `عدد جلسات ${serviceName} المقررة` : `قيمة فاتورة ${serviceName}${isEquestrian ? ` - ${selectedCategoryLabel}` : ""}`}
        </label>
        <div className="relative">
          <div className="absolute right-3 top-1/2 -translate-y-1/2 text-teal-600 dark:text-teal-400">
            <CreditCard className="h-4 w-4" />
          </div>
          <Input
            id={`${service.slug}-amount-input`}
            type="number"
            step={sessions ? "1" : "0.25"}
            min="0"
            placeholder="0.00"
            className="h-11 pr-10 text-base font-black focus-visible:ring-teal-500/30 dark:bg-slate-950"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setShowConfirm(false);
            }}
            disabled={deducting}
          />
          <div className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-black text-slate-400">
            {unitLabel}
          </div>
        </div>
      </div>

      {/* محاكاة الحسابات التفاعلية */}
      {hasAmount && (
        <div className={`rounded-xl border p-4 space-y-3 transition-colors ${
          isCeilingExhausted
            ? "border-red-200 bg-red-50 dark:border-red-900/20 dark:bg-red-950/10"
            : isPartial
            ? "border-amber-200 bg-amber-50 dark:border-amber-900/20 dark:bg-amber-950/10"
            : "border-teal-100 bg-teal-50/20 dark:border-teal-900/20 dark:bg-teal-950/10"
        }`}>
          {isCeilingExhausted ? (
            <div className="text-center py-2">
              <p className="font-black text-red-700 dark:text-red-400">
                {isEquestrian ? `انتهى سقف ${selectedCategoryLabel}` : `انتهى السقف السنوي لـ ${serviceName}`}
              </p>
              <p className="text-xs text-red-600 dark:text-red-500 mt-1">
                لا يمكن إجراء اقتطاع — المستهلك: {fmtAmount(yearlyConsumed)} / {actualAnnualCeiling?.toLocaleString("ar-LY")} {unitLabel}
              </p>
            </div>
          ) : (
            <>
              {isPartial && (
                <div className="text-[10px] font-bold text-amber-700 dark:text-amber-400 bg-amber-100/50 dark:bg-amber-900/30 rounded px-2.5 py-1 flex items-center gap-1">
                  {sessions
                    ? `⚠️ العدد المطلوب يزيد عن المتبقي بمقدار ${exceededSessions.toLocaleString("ar-LY")} جلسة.`
                    : `⚠️ سقف ${ceilingName} غير كافٍ لتغطية كامل حصة الشركة. سيتم تطبيق تغطية جزئية.`}
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider">{sessions ? "الجلسات المطلوبة" : `على ${companyName}`}</p>
                  <p className="text-2xl font-black text-teal-700 dark:text-teal-400 leading-tight">
                    {sessions ? amountNum.toLocaleString("ar-LY") : formatCurrency(actualCompanyShare)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">{unitLabel}</p>
                </div>
                <div className="border-r border-slate-200 dark:border-slate-800 pr-4">
                  <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider">{sessions ? "المتبقي قبل التسجيل" : "على المؤمن (كاش)"}</p>
                  <p className="text-2xl font-black text-amber-600 dark:text-amber-450 leading-tight">
                    {sessions ? (remaining === Infinity ? "∞" : remaining.toLocaleString("ar-LY")) : formatCurrency(actualPatientShare)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">{unitLabel}</p>
                </div>
              </div>
              {actualAnnualCeiling !== null && (
                <div className="pt-2.5 border-t border-slate-200/50 dark:border-slate-850 text-xs text-slate-500 dark:text-slate-400">
                  {sessions ? "عدد الجلسات المتبقية بعد الاقتطاع" : "الرصيد المتبقي بعد الاقتطاع"}: <span className="font-black text-slate-700 dark:text-slate-355">
                    {Math.max(0, remaining - (sessions ? amountNum : actualCompanyShare)).toLocaleString("ar-LY")} {unitLabel}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* رسالة الخطأ */}
      {error && !showConfirm && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 dark:border-red-900/30 dark:bg-red-950/10 p-3 text-red-700 dark:text-red-400">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
          <p className="text-xs font-bold leading-relaxed">{error}</p>
        </div>
      )}

      {/* أزرار العمليات */}
      {hasAmount && !isCeilingExhausted && (
        <>
          <Button
            onClick={() => {
              if (isPartial) {
                setShowConfirm(true);
                return;
              }
              handleDeduct();
            }}
            disabled={deducting || Boolean(beneficiary.policy_status?.blocked)}
            className="w-full h-12 bg-teal-600 hover:bg-teal-700 text-white font-black text-base shadow-lg shadow-teal-600/20 rounded-lg transition-all"
          >
            {deducting ? <Loader2 className="h-5 w-5 animate-spin" /> : sessions ? "تأكيد تسجيل الجلسات" : "تأكيد وخصم الآن"}
          </Button>
        </>
      )}

      <ConfirmationModal
        isOpen={showConfirm}
        onClose={() => !deducting && setShowConfirm(false)}
        onConfirm={handleDeduct}
        title={sessions ? "عدد الجلسات المطلوب يتجاوز السقف المتبقي" : "السقف السنوي لا يكفي — تحميل نقدي على المؤمَّن"}
        description={sessions
          ? `السقف المتبقي لـ ${beneficiary.name} هو ${remaining === Infinity ? "غير محدود" : `${remaining.toLocaleString("ar-LY")} جلسة`}، بينما المطلوب تسجيله ${amountNum.toLocaleString("ar-LY")} جلسة — أي بزيادة ${exceededSessions.toLocaleString("ar-LY")} جلسة عن الرصيد المتاح. تأكد من مراجعة هذا التجاوز قبل المتابعة.`
          : `سقف ${isEquestrian ? selectedCategoryLabel : serviceName} المتبقي لـ ${beneficiary.name} لا يكفي لتغطية كامل حصة ${companyName} عن هذه الفاتورة. ستتحمل ${companyName} مبلغ ${formatCurrency(actualCompanyShare)} د.ل فقط (كامل الباقي من السقف)، وسيُحمَّل المؤمَّن نقداً مبلغ ${formatCurrency(actualPatientShare)} د.ل من إجمالي ${formatCurrency(amountNum)} د.ل. تأكد من إبلاغ المؤمَّن والحصول على موافقته قبل المتابعة.`}
        confirmLabel={sessions ? "نعم، أؤكد رغم التجاوز — أكمل التسجيل" : "نعم، أبلغت المؤمَّن ووافق — أكمل الخصم"}
        cancelLabel="إلغاء"
        variant="warning"
        isLoading={deducting}
        error={error}
      />
    </Card>
  );
}
