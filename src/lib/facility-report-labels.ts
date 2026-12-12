import { TX_TYPE_LABELS } from "@/lib/constants";

const labels: Record<string, string> = {
  ...TX_TYPE_LABELS,
  DENTAL: "أسنان",
  OPTICS: "بصريات",
  GENERAL: "خدمات عامة",
  PHARMACY: "صيدلية",
};

export function facilityReportTypeLabel(type: string): string {
  return labels[type] ?? type;
}
