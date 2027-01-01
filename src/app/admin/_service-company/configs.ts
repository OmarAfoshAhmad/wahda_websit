import { DentalDeductForm } from "@/components/dental-deduct-form";
import { DentalAddTransactionButton } from "@/components/dental-add-transaction-button";
import { OpticsDeductForm } from "@/components/optics-deduct-form";
import { OpticsAddTransactionButton } from "@/components/optics-add-transaction-button";
import { PhysiotherapyDeductForm } from "@/components/physiotherapy-deduct-form";
import { PhysiotherapyAddTransactionButton } from "@/components/physiotherapy-add-transaction-button";
import type { ServiceCompanyConfig } from "./service-config";

export const DENTAL_CONFIG: ServiceCompanyConfig = {
  code: "DENTAL",
  slug: "dental",
  title: "خدمات الأسنان",
  policyNoun: "أسنان",
  contextLabel: "أسنان",
  servicePermission: "dental_services",
  viewPermission: "view_dental_beneficiaries",
  settingsProp: "dentalSettings",
  settingsKey: "dental_settings",
  exportFlag: "is_dental",
  unitLabel: "د.ل",
  remainingLabel: "الرصيد المتبقي",
  sessions: false,
  DeductForm: DentalDeductForm,
  AddTransactionButton: DentalAddTransactionButton,
};

export const OPTICS_CONFIG: ServiceCompanyConfig = {
  code: "OPTICS",
  slug: "optics",
  title: "خدمات البصريات",
  policyNoun: "بصريات",
  contextLabel: "بصريات",
  servicePermission: "optics_services",
  viewPermission: "view_optics_beneficiaries",
  settingsProp: "opticsSettings",
  settingsKey: "optics_settings",
  exportFlag: "is_optics",
  unitLabel: "د.ل",
  remainingLabel: "الرصيد المتبقي",
  sessions: false,
  DeductForm: OpticsDeductForm,
  AddTransactionButton: OpticsAddTransactionButton,
};

export const PHYSIOTHERAPY_CONFIG: ServiceCompanyConfig = {
  code: "PHYSIOTHERAPY",
  slug: "physiotherapy",
  title: "خدمات العلاج الطبيعي",
  policyNoun: "علاج طبيعي",
  contextLabel: "علاج طبيعي",
  servicePermission: "physiotherapy_services",
  viewPermission: "view_physiotherapy_beneficiaries",
  settingsProp: "physiotherapySettings",
  settingsKey: "physiotherapy_settings",
  exportFlag: "is_physiotherapy",
  unitLabel: "جلسة",
  remainingLabel: "المتبقي من الجلسات",
  sessions: true,
  DeductForm: PhysiotherapyDeductForm,
  AddTransactionButton: PhysiotherapyAddTransactionButton,
};
