"use client";

import { useState, useTransition, useEffect } from "react";
import { Button, Input } from "@/components/ui";
import { Loader2, UserPlus } from "lucide-react";
import { createBeneficiary } from "@/app/actions/beneficiary";
import { BirthDateField } from "@/components/birth-date-field";

function isLikelyValidCardNumber(value: string): boolean {
  const v = value.trim();
  if (v.length < 3 || v.length > 50) return false;
  return /^[A-Za-z0-9\u0600-\u06FF\s\-_]+$/.test(v);
}

type BeneficiaryCreateModalProps = {
  companyId?: string;
};

export function BeneficiaryCreateModal({ companyId }: BeneficiaryCreateModalProps) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isPending) setOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isPending]);

  const resetForm = () => {
    setName("");
    setCardNumber("");
    setBirthDate("");
    setError(null);
  };

  const onSubmit = () => {
    setError(null);
    if (!name.trim()) {
      setError("اسم المستفيد مطلوب");
      return;
    }
    if (!isLikelyValidCardNumber(cardNumber)) {
      setError("رقم البطاقة غير صالح");
      return;
    }
    startTransition(async () => {
      try {
        const result = await createBeneficiary({
          name,
          card_number: cardNumber,
          ...(birthDate ? { birth_date: birthDate } : {}),
          ...(companyId ? { company_id: companyId } : {}),
        });

        if (result.error) {
          setError(result.error);
          return;
        }

        resetForm();
        setOpen(false);
      } catch {
        setError("خطأ في الاتصال. حاول مرة أخرى.");
      }
    });
  };

  return (
    <>
      <Button
        type="button"
        className="h-10 w-full gap-1.5 sm:w-auto"
        onClick={() => {
          resetForm();
          setOpen(true);
        }}
      >
        <UserPlus className="h-4 w-4" />
        إضافة مستفيد
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="beneficiary-create-title"
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900 sm:p-5"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 id="beneficiary-create-title" className="text-base font-black text-slate-900 dark:text-white">إضافة مستفيد جديد</h3>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                onClick={() => setOpen(false)}
                disabled={isPending}
              >
                إغلاق
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="beneficiary-create-name" className="mb-1 block text-xs font-black text-slate-500 dark:text-slate-400">الاسم <span className="text-red-500">*</span></label>
                <Input
                  id="beneficiary-create-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="اسم المستفيد"
                  className="h-10"
                  disabled={isPending}
                />
              </div>

              <div>
                <label htmlFor="beneficiary-create-card" className="mb-1 block text-xs font-black text-slate-500 dark:text-slate-400">رقم البطاقة <span className="text-red-500">*</span></label>
                <Input
                  id="beneficiary-create-card"
                  value={cardNumber}
                  onChange={(e) => setCardNumber(e.target.value)}
                  placeholder="رقم البطاقة"
                  className="h-10"
                  disabled={isPending}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-black text-slate-500 dark:text-slate-400">تاريخ الميلاد</label>
                <BirthDateField value={birthDate} onChange={setBirthDate} className="h-10" disabled={isPending} />
              </div>

              {error && <p role="alert" aria-live="assertive" className="text-sm font-bold text-red-600 dark:text-red-400">{error}</p>}
            </div>

            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="w-full sm:flex-1" onClick={() => setOpen(false)} disabled={isPending}>
                إلغاء
              </Button>
              <Button type="button" className="w-full sm:flex-1" onClick={onSubmit} disabled={isPending}>
                {isPending && <Loader2 className="ml-1.5 h-4 w-4 animate-spin" />}
                {isPending ? "جاري الإضافة..." : "إضافة المستفيد"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
