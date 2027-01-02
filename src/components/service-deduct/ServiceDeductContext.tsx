"use client";

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { deductBalance } from "@/app/actions/deduction";
import { useToast } from "@/components/toast";
import { EQUESTRIAN_CATEGORIES, EQUESTRIAN_CATEGORY_CEILINGS, EQUESTRIAN_CATEGORY_LABELS, type EquestrianCategory } from "@/lib/constants";
import { asDentalSettings, computeDeductShares, coveragePercent } from "@/lib/service-deduct-math";
import type { ServiceSlug } from "@/app/admin/_service-company/service-identity";
import { SERVICE_CLIENTS, type ServiceBeneficiary, type ServiceClient, type ServiceSuggestion } from "@/components/service-client-config";

const EMPTY_CATEGORY_CONSUMPTION: Record<EquestrianCategory, number> = {
  [EQUESTRIAN_CATEGORIES.EMERGENCY]: 0,
  [EQUESTRIAN_CATEGORIES.INPATIENT_SURGERY]: 0,
};

interface ServiceDeductContextValue {
  service: ServiceClient;
  companyId: string;
  companyName: string;
  annualCeiling: number | null;
  copayPercentage: number;

  // Search
  searchInput: string;
  setSearchInput: (v: string) => void;
  cardNumber: string;
  setCardNumber: (v: string) => void;
  suggestions: ServiceSuggestion[];
  showSuggestions: boolean;
  setShowSuggestions: (v: boolean) => void;
  suggestionLoading: boolean;
  loading: boolean;
  searchBoxRef: React.RefObject<HTMLDivElement | null>;
  handleSearch: (e?: React.FormEvent, explicitCard?: string, explicitId?: string) => Promise<void>;
  handleSelectSuggestion: (item: ServiceSuggestion) => void;
  selectedBeneficiaryId: string | null;
  setSelectedBeneficiaryId: (id: string | null) => void;

  // Recent
  recentBeneficiaries: ServiceSuggestion[];
  setRecentBeneficiaries: React.Dispatch<React.SetStateAction<ServiceSuggestion[]>>;
  handlePickRecent: (item: ServiceSuggestion) => void;

  // Beneficiary details
  beneficiary: ServiceBeneficiary | null;
  setBeneficiary: React.Dispatch<React.SetStateAction<ServiceBeneficiary | null>>;
  yearlyConsumed: number;
  setYearlyConsumed: (v: number) => void;
  /** المتبقي من السقف: سقف النوع المختار للفروسية، وإلا السقف السنوي (null = مفتوح). */
  remainingCeiling: number | null;

  // Deduction
  amount: string;
  setAmount: (v: string) => void;
  /** تصنيف الأسنان الفرعي (الأسنان فقط). */
  subCategory: string;
  setSubCategory: (v: string) => void;
  /** نوع خدمة الفروسية (الفروسية فقط): طوارئ أو إيواء وعمليات، لكل منهما سقف واستهلاك. */
  selectedCategory: EquestrianCategory;
  setSelectedCategory: (v: EquestrianCategory) => void;
  selectedCategoryLabel: string;
  selectedCategoryCeiling: number;
  categoryCeilings: Record<EquestrianCategory, number>;
  showConfirm: boolean;
  setShowConfirm: (v: boolean) => void;
  deducting: boolean;
  handleDeduct: () => Promise<void>;

  // Feedback & Reset
  error: string | null;
  setError: (v: string | null) => void;
  success: string | null;
  resetSearchState: () => void;
}

const ServiceDeductContext = createContext<ServiceDeductContextValue | null>(null);

export function useServiceDeductContext() {
  const ctx = useContext(ServiceDeductContext);
  if (!ctx) throw new Error("useServiceDeductContext must be used inside ServiceDeductProvider");
  return ctx;
}

export function ServiceDeductProvider({
  service: slug,
  children,
  companyId,
  companyName,
  annualCeiling,
  copayPercentage,
}: {
  service: ServiceSlug;
  children: React.ReactNode;
  companyId: string;
  companyName: string;
  annualCeiling: number | null;
  copayPercentage: number;
}) {
  const service = SERVICE_CLIENTS[slug];
  const isEquestrian = slug === "equestrian";
  const toast = useToast();

  const [searchInput, setSearchInput] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [suggestionLoading, setSuggestionLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<ServiceSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [beneficiary, setBeneficiary] = useState<ServiceBeneficiary | null>(null);
  const [selectedBeneficiaryId, setSelectedBeneficiaryId] = useState<string | null>(null);
  const [yearlyConsumed, setYearlyConsumed] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [subCategory, setSubCategory] = useState("DENTAL");
  const [selectedCategory, setSelectedCategoryState] = useState<EquestrianCategory>(EQUESTRIAN_CATEGORIES.EMERGENCY);
  const [consumptionByCategory, setConsumptionByCategory] = useState<Record<EquestrianCategory, number>>(EMPTY_CATEGORY_CONSUMPTION);
  const [categoryCeilings, setCategoryCeilings] = useState<Record<EquestrianCategory, number>>(EQUESTRIAN_CATEGORY_CEILINGS);
  const [showConfirm, setShowConfirm] = useState(false);
  const [deducting, setDeducting] = useState(false);

  const [recentBeneficiaries, setRecentBeneficiaries] = useState<ServiceSuggestion[]>([]);
  const [recentHydrated, setRecentHydrated] = useState(false);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const RECENT_KEY = `wahda_recent_${slug}_${companyId}`;

  // Load recent beneficiaries from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ServiceSuggestion[];
        setRecentBeneficiaries(Array.isArray(parsed) ? parsed.slice(0, 5) : []);
      }
    } catch {
      setRecentBeneficiaries([]);
    } finally {
      setRecentHydrated(true);
    }
  }, [RECENT_KEY]);

  // Persist recent beneficiaries
  useEffect(() => {
    if (!recentHydrated) return;
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentBeneficiaries.slice(0, 5)));
    } catch {
      // ignore
    }
  }, [recentBeneficiaries, recentHydrated, RECENT_KEY]);

  const saveRecentBeneficiary = useCallback((item: ServiceSuggestion) => {
    setRecentBeneficiaries((prev) =>
      [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 5)
    );
  }, []);

  // Keyboard shortcut Ctrl+K & outside click handler
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (!searchBoxRef.current?.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        const input = searchBoxRef.current?.querySelector("input");
        if (input) {
          input.focus();
          input.select();
        }
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // Debounced search autocomplete
  useEffect(() => {
    const q = searchInput.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSuggestionLoading(true);
      try {
        const res = await service.search(q, companyId);
        if (cancelled) return;
        setSuggestionLoading(false);
        if (res.error || !Array.isArray(res.items)) {
          setSuggestions([]);
          return;
        }
        setSuggestions(res.items);
        setShowSuggestions(true);
      } catch {
        if (!cancelled) {
          setSuggestions([]);
          setSuggestionLoading(false);
        }
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchInput, companyId, service]);

  const resetSearchState = useCallback(() => {
    setSearchInput("");
    setCardNumber("");
    setSuggestions([]);
    setShowSuggestions(false);
    setBeneficiary(null);
    setSelectedBeneficiaryId(null);
    setAmount("");
    setSubCategory("DENTAL");
    setConsumptionByCategory(EMPTY_CATEGORY_CONSUMPTION);
    setShowConfirm(false);
    setError(null);
    setSuccess(null);
    setYearlyConsumed(0);
  }, []);

  const setSelectedCategory = useCallback((category: EquestrianCategory) => {
    setSelectedCategoryState(category);
    setShowConfirm(false);
    setYearlyConsumed(consumptionByCategory[category] ?? 0);
  }, [consumptionByCategory]);

  const handleSelectSuggestion = useCallback((item: ServiceSuggestion) => {
    setCardNumber(item.card_number);
    setSearchInput(`${item.name} - ${item.card_number}`);
    setSelectedBeneficiaryId(item.id);
    setShowSuggestions(false);
    setError(null);
  }, []);

  const handleSearch = useCallback(async (e?: React.FormEvent, explicitCard?: string, explicitId?: string) => {
    e?.preventDefault();
    const candidate = explicitCard?.trim() || cardNumber.trim() || searchInput.trim();
    if (!candidate && !explicitId && !selectedBeneficiaryId) return;

    setLoading(true);
    setError(null);
    setSuccess(null);
    setBeneficiary(null);
    setShowConfirm(false);

    try {
      let matchedId = explicitId || selectedBeneficiaryId;

      if (!matchedId) {
        const searchResults = await service.search(candidate, companyId);
        if (searchResults.error || !searchResults.items || searchResults.items.length === 0) {
          setLoading(false);
          setError("المستفيد غير موجود في هذه الشركة");
          return;
        }

        // Pick the first match or exact match
        const matched = searchResults.items.find(
          (x) => x.card_number.toUpperCase() === candidate.toUpperCase()
        ) || searchResults.items[0];

        matchedId = matched.id;
      }

      const res = await service.detail(matchedId, companyId);
      setLoading(false);

      if (res.error || !res.beneficiary) {
        setError(res.error ?? "تعذر جلب تفاصيل المستفيد");
      } else {
        const b = res.beneficiary;
        setCardNumber(b.card_number);
        setSearchInput(`${b.name} - ${b.card_number}`);
        setBeneficiary(b);
        if (isEquestrian) {
          const nextConsumption = {
            [EQUESTRIAN_CATEGORIES.EMERGENCY]: res.consumptionByCategory?.[EQUESTRIAN_CATEGORIES.EMERGENCY] ?? 0,
            [EQUESTRIAN_CATEGORIES.INPATIENT_SURGERY]: res.consumptionByCategory?.[EQUESTRIAN_CATEGORIES.INPATIENT_SURGERY] ?? 0,
          };
          setConsumptionByCategory(nextConsumption);
          if (res.categoryCeilings) setCategoryCeilings(res.categoryCeilings);
          setYearlyConsumed(nextConsumption[selectedCategory] ?? 0);
        } else {
          setYearlyConsumed(res.yearlyConsumed ?? 0);
        }

        saveRecentBeneficiary({
          id: b.id,
          card_number: b.card_number,
          name: b.name,
          status: b.status,
          remaining_balance: b.remaining_balance,
          total_balance: b.total_balance,
          hasCustomCeiling: b.hasCustomCeiling,
        });

        // Focus on the amount input after load
        setTimeout(() => {
          const input = document.getElementById(`${slug}-amount-input`);
          if (input) input.focus();
        }, 100);
      }
    } catch (error) {
      setLoading(false);
      setError(error instanceof Error && error.name === "UnrecognizedActionError"
        ? "تغيّرت نسخة التطبيق. حدّث الصفحة ثم أعد البحث."
        : "حدث خطأ في الاتصال. حاول مرة أخرى.");
    }
  }, [cardNumber, searchInput, selectedBeneficiaryId, companyId, saveRecentBeneficiary, service, slug, isEquestrian, selectedCategory]);

  const handlePickRecent = useCallback((item: ServiceSuggestion) => {
    handleSelectSuggestion(item);
    void handleSearch(undefined, item.card_number, item.id);
  }, [handleSelectSuggestion, handleSearch]);

  const handleDeduct = useCallback(async () => {
    if (!beneficiary || !amount) return;
    const amountNum = parseFloat(amount);
    if (isNaN(amountNum) || amountNum <= 0) return;

    setDeducting(true);
    setError(null);

    try {
      const res = await deductBalance({
        beneficiary_id: beneficiary.id,
        card_number: beneficiary.card_number,
        amount: amountNum,
        type: service.code,
        ...(slug === "dental" ? { dentalSubCategory: subCategory } : {}),
        ...(isEquestrian ? { equestrianSubCategory: selectedCategory } : {}),
        requestId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
      });

      setDeducting(false);
      setShowConfirm(false);

      if (res.error) {
        setError(res.error);
      } else {
        setSuccess("تمت عملية الاقتطاع بنجاح");
        toast.success(`تم تسجيل خصم بقيمة ${amountNum.toLocaleString("ar-LY")} ${service.unitLabel} بنجاح!`);

        // تحديث المستهلك على الشاشة دون إعادة التحميل
        const ceiling = isEquestrian ? categoryCeilings[selectedCategory] : annualCeiling;
        const settings = slug === "dental" ? asDentalSettings(beneficiary.company?.dental_settings) : null;
        const added = service.sessions
          ? amountNum
          : computeDeductShares({
              amountNum,
              coveragePercent: coveragePercent(settings, slug === "dental" ? subCategory : null, copayPercentage),
              ceiling,
              consumed: yearlyConsumed,
              sessions: false,
            }).actualCompanyShare;

        setYearlyConsumed((prev) => prev + added);
        if (isEquestrian) {
          setConsumptionByCategory((prev) => ({ ...prev, [selectedCategory]: (prev[selectedCategory] ?? 0) + added }));
        }
        setTimeout(() => { setSuccess(null); setAmount(""); }, 5000);
      }
    } catch {
      setDeducting(false);
      setShowConfirm(false);
      setError("حدث خطأ في الاتصال. حاول مرة أخرى.");
    }
  }, [beneficiary, amount, service, slug, isEquestrian, subCategory, selectedCategory, categoryCeilings, yearlyConsumed, annualCeiling, copayPercentage, toast]);

  const selectedCategoryCeiling = categoryCeilings[selectedCategory];
  const selectedCategoryLabel = EQUESTRIAN_CATEGORY_LABELS[selectedCategory];
  const remainingCeiling = isEquestrian
    ? Math.max(0, selectedCategoryCeiling - yearlyConsumed)
    : annualCeiling !== null ? Math.max(0, annualCeiling - yearlyConsumed) : null;

  return (
    <ServiceDeductContext.Provider
      value={{
        service,
        companyId,
        companyName,
        annualCeiling,
        copayPercentage,
        searchInput,
        setSearchInput,
        cardNumber,
        setCardNumber,
        suggestions,
        showSuggestions,
        setShowSuggestions,
        suggestionLoading,
        loading,
        searchBoxRef,
        handleSearch,
        handleSelectSuggestion,
        selectedBeneficiaryId,
        setSelectedBeneficiaryId,
        recentBeneficiaries,
        setRecentBeneficiaries,
        handlePickRecent,
        beneficiary,
        setBeneficiary,
        yearlyConsumed,
        setYearlyConsumed,
        remainingCeiling,
        amount,
        setAmount,
        subCategory,
        setSubCategory,
        selectedCategory,
        setSelectedCategory,
        selectedCategoryLabel,
        selectedCategoryCeiling,
        categoryCeilings,
        showConfirm,
        setShowConfirm,
        deducting,
        handleDeduct,
        error,
        setError,
        success,
        resetSearchState,
      }}
    >
      {children}
    </ServiceDeductContext.Provider>
  );
}
