import type { ComponentType } from "react";
import type { ManagerPermissions } from "@/lib/permissions";
import type { ServiceIdentity } from "./service-identity";

/** إعدادات خدمة واحدة لصفحة الشركة المشتركة. أضف خدمة جديدة بإضافة كائن في configs.ts. */
export type ServiceCompanyConfig = ServiceIdentity & {
  /** وسم الخدمة في لوحة حركات المستفيد. */
  contextLabel: string;
  servicePermission: keyof ManagerPermissions;
  viewPermission: keyof ManagerPermissions;
  /** مفتاح إعدادات التصنيفات الفرعية في الشركة (الأسنان فقط). */
  settingsKey?: string;
  /** وسيط تصدير المستفيدين (is_dental…). */
  exportFlag: string;
  remainingLabel: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  DeductForm: ComponentType<any>;
};
