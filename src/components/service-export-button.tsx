"use client";

/** زر تصدير كشف حركات خدمة لكل شركة أو جميع الشركات (الأسنان/البصريات/العلاج الطبيعي/الفروسية). */

import React from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui";

interface Props {
  /** جزء المسار: يصدّر من /api/{slug}-export. */
  slug: string;
  companyId?: string;
  companyName?: string;
  searchQuery?: string;
  fromDate?: string;
  toDate?: string;
}

export function ServiceExportButton({ slug, companyId, companyName, searchQuery, fromDate, toDate }: Props) {
  const handleExport = () => {
    const params = new URLSearchParams();
    if (companyId) params.set("company", companyId);
    if (searchQuery) params.set("q", searchQuery);
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);

    window.open(`/api/${slug}-export?${params.toString()}`, "_blank");
  };

  return (
    <Button
      variant="outline"
      onClick={handleExport}
      className="gap-2 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-900/20"
    >
      <Download className="h-4 w-4" />
      {companyName ? `تصدير كشف ${companyName}` : "تصدير الكشف"}
    </Button>
  );
}
