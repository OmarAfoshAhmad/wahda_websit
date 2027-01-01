import type { ComponentType } from "react";
import type { ManagerPermissions } from "@/lib/permissions";

/** إعدادات خدمة واحدة لصفحة الشركة المشتركة. أضف خدمة جديدة بإضافة كائن في configs.ts. */
export type ServiceCompanyConfig = {
  /** رمز نوع الحركة/السياسة في قاعدة البيانات. */
  code: "DENTAL" | "OPTICS" | "PHYSIOTHERAPY";
  /** جزء المسارات: /admin/{slug}-services و/api/{slug}-export و/admin/{slug}-transactions/import. */
  slug: "dental" | "optics" | "physiotherapy";
  /** العنوان الافتراضي للخدمة (يمكن تبديله بمسمّى الشركة عبر getServiceAlias). */
  title: string;
  /** اسم الخدمة داخل الجمل («لا توجد سياسة … نشطة»). */
  policyNoun: string;
  /** وسم الخدمة في لوحة حركات المستفيد. */
  contextLabel: string;
  servicePermission: keyof ManagerPermissions;
  viewPermission: keyof ManagerPermissions;
  /** اسم خاصية الإعدادات في زر إضافة حركة، ومفتاحها في الشركة. */
  settingsProp?: string;
  settingsKey?: string;
  /** وسيط تصدير المستفيدين (is_dental…). */
  exportFlag: string;
  /** وحدة الرصيد: «د.ل» أو «جلسة». */
  unitLabel: string;
  remainingLabel: string;
  /** الرصيد بالجلسات (العلاج الطبيعي): جدول الحركات يعرض عدد الجلسات بدل القيمة والحصص. */
  sessions: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  DeductForm: ComponentType<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  AddTransactionButton: ComponentType<any>;
};
