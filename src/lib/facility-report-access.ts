import { canAccessAdmin, hasPermission, type Session } from "@/lib/permissions";

export function canUseFacilityReports(session: Session): boolean {
  return !canAccessAdmin(session) && hasPermission(session, "view_customs_facility_reports");
}
