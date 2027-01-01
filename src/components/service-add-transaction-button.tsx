"use client";

import React, { useState } from "react";
import { PlusCircle } from "lucide-react";
import { ServiceAddTransactionModal, type ServiceAddTransactionModalProps } from "./service-add-transaction-modal";

type Props = Omit<ServiceAddTransactionModalProps, "isOpen" | "onClose">;

/** زر «إضافة حركة يدوية» لكل الخدمات؛ الفروق (الأسنان/البصريات/العلاج الطبيعي/الفروسية) في service. */
export function ServiceAddTransactionButton(props: Props) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-205 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-xs font-black text-slate-705 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-350 transition-colors shadow-sm cursor-pointer"
      >
        <PlusCircle className="h-4 w-4 text-teal-605" />
        <span>إضافة حركة يدوية</span>
      </button>

      <ServiceAddTransactionModal {...props} isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </>
  );
}
