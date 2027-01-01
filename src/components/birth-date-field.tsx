"use client";

import { useState } from "react";
import { Input } from "@/components/ui";
import { DateInput } from "@/components/date-input";

/** حقل تاريخ الميلاد: تاريخ كامل YYYY-MM-DD أو السنة فقط YYYY (القيمة تحدد الوضع). */
export function BirthDateField({ value, onChange, className, disabled }: { value: string; onChange: (value: string) => void; className?: string; disabled?: boolean }) {
  const [yearOnly, setYearOnly] = useState(() => /^\d{4}$/.test(value));
  const toggle = (checked: boolean) => {
    setYearOnly(checked);
    onChange(checked ? value.slice(0, 4).replace(/\D/g, "") : "");
  };
  return (
    <div className="space-y-1.5">
      {yearOnly ? (
        <Input
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 4))}
          inputMode="numeric"
          placeholder="السنة فقط، مثل 1985"
          dir="ltr"
          className={className}
          disabled={disabled}
        />
      ) : (
        <DateInput value={value} onChange={onChange} className={className} disabled={disabled} />
      )}
      <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
        <input type="checkbox" checked={yearOnly} onChange={(event) => toggle(event.target.checked)} disabled={disabled} />
        السنة فقط (بدون يوم وشهر)
      </label>
    </div>
  );
}
