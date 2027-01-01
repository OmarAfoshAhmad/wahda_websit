import { DentalDeductForm } from "@/components/dental-deduct-form";
import { OpticsDeductForm } from "@/components/optics-deduct-form";
import { PhysiotherapyDeductForm } from "@/components/physiotherapy-deduct-form";
import type { ServiceCompanyConfig } from "./service-config";

export const DENTAL_CONFIG: ServiceCompanyConfig = {
  code: "DENTAL",
  slug: "dental",
  title: "خدمات الأسنان",
  policyNoun: "أسنان",
  contextLabel: "أسنان",
  servicePermission: "dental_services",
  viewPermission: "view_dental_beneficiaries",
  settingsKey: "dental_settings",
  exportFlag: "is_dental",
  unitLabel: "د.ل",
  remainingLabel: "الرصيد المتبقي",
  sessions: false,
  DeductForm: DentalDeductForm,
};

export const OPTICS_CONFIG: ServiceCompanyConfig = {
  code: "OPTICS",
  slug: "optics",
  title: "خدمات البصريات",
  policyNoun: "بصريات",
  contextLabel: "بصريات",
  servicePermission: "optics_services",
  viewPermission: "view_optics_beneficiaries",
  exportFlag: "is_optics",
  unitLabel: "د.ل",
  remainingLabel: "الرصيد المتبقي",
  sessions: false,
  DeductForm: OpticsDeductForm,
};

export const PHYSIOTHERAPY_CONFIG: ServiceCompanyConfig = {
  code: "PHYSIOTHERAPY",
  slug: "physiotherapy",
  title: "خدمات العلاج الطبيعي",
  policyNoun: "علاج طبيعي",
  contextLabel: "علاج طبيعي",
  servicePermission: "physiotherapy_services",
  viewPermission: "view_physiotherapy_beneficiaries",
  exportFlag: "is_physiotherapy",
  unitLabel: "جلسة",
  remainingLabel: "المتبقي من الجلسات",
  sessions: true,
  DeductForm: PhysiotherapyDeductForm,
};
