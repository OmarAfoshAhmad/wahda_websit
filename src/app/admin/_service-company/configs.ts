import { DentalDeductForm } from "@/components/dental-deduct-form";
import { OpticsDeductForm } from "@/components/optics-deduct-form";
import { PhysiotherapyDeductForm } from "@/components/physiotherapy-deduct-form";
import type { ServiceCompanyConfig } from "./service-config";
import { SERVICE_IDENTITIES } from "./service-identity";

export const DENTAL_CONFIG: ServiceCompanyConfig = {
  ...SERVICE_IDENTITIES.dental,
  contextLabel: "أسنان",
  servicePermission: "dental_services",
  viewPermission: "view_dental_beneficiaries",
  settingsKey: "dental_settings",
  exportFlag: "is_dental",
  remainingLabel: "الرصيد المتبقي",
  DeductForm: DentalDeductForm,
};

export const OPTICS_CONFIG: ServiceCompanyConfig = {
  ...SERVICE_IDENTITIES.optics,
  contextLabel: "بصريات",
  servicePermission: "optics_services",
  viewPermission: "view_optics_beneficiaries",
  exportFlag: "is_optics",
  remainingLabel: "الرصيد المتبقي",
  DeductForm: OpticsDeductForm,
};

export const PHYSIOTHERAPY_CONFIG: ServiceCompanyConfig = {
  ...SERVICE_IDENTITIES.physiotherapy,
  contextLabel: "علاج طبيعي",
  servicePermission: "physiotherapy_services",
  viewPermission: "view_physiotherapy_beneficiaries",
  exportFlag: "is_physiotherapy",
  remainingLabel: "المتبقي من الجلسات",
  DeductForm: PhysiotherapyDeductForm,
};

/** الخدمات التي تستعمل صفحتي الشركة والقائمة المشتركتين (الفروسية لها صفحاتها). */
export const SERVICE_COMPANY_CONFIGS = {
  dental: DENTAL_CONFIG,
  optics: OPTICS_CONFIG,
  physiotherapy: PHYSIOTHERAPY_CONFIG,
} as const;
