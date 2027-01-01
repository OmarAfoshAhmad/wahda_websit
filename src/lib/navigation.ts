import { 
  WalletCards,
  CalendarRange,
  Archive,
  Building2, 
  ClipboardList, 
  DatabaseBackup, 
  TriangleAlert, 
  ListOrdered, 
  UserCog,
  Home,
  Stethoscope,
  Shield
} from "lucide-react";
import type { ManagerPermissions } from "./permissions";

export const BASE_NAV = [
  { name: "المخصص", href: "/dashboard", icon: WalletCards, perm: undefined },
  { name: "أرشيف الوثائق", href: "/archive", icon: Archive, perm: undefined },
];

export const MANAGER_NAV = [
  { name: "المرافق الصحية", href: "/admin/facilities", icon: Building2, perm: "view_facilities" as keyof ManagerPermissions },
];

export const MAINTENANCE_NAV = [
  { name: "المديرون", href: "/admin/managers", icon: UserCog, perms: ["manage_users"] as Array<keyof ManagerPermissions> },
  { name: "سجل المراقبة", href: "/admin/audit-log", icon: ClipboardList, perms: ["view_audit_log"] as Array<keyof ManagerPermissions> },
  { name: "شركات التأمين", href: "/admin/companies", icon: Building2, perms: ["manage_companies"] as Array<keyof ManagerPermissions> },
  { name: "سياسات التأمين", href: "/admin/service-policies", icon: Shield, perms: ["manage_companies"] as Array<keyof ManagerPermissions> },
  { name: "ترقيم البطاقات", href: "/admin/card-numbering", icon: ListOrdered, perms: ["manage_card_numbering", "migrate_card_numbering"] as Array<keyof ManagerPermissions> },
  { name: "الوثائق", href: "/admin/policy-periods", icon: CalendarRange, perms: [] },
  { name: "النسخ الاحتياطي", href: "/admin/backup", icon: DatabaseBackup, perms: [] },
  { name: "إدارة المشاكل", href: "/admin/duplicates", icon: TriangleAlert, perms: [] },
];

/** تبويب "خدمات الأسنان" — يظهر في الشريط الرئيسي للمشرف والمدير */
export const DENTAL_NAV = { name: "خدمات الأسنان", href: "/admin/dental-services", icon: Stethoscope };

/** تبويب "خدمات البصريات" */
export const OPTICS_NAV = { name: "خدمات البصريات", href: "/admin/optics-services", icon: Stethoscope };

/** تبويب "خدمات العلاج الطبيعي" */
export const PHYSIOTHERAPY_NAV = { name: "خدمات العلاج الطبيعي", href: "/admin/physiotherapy-services", icon: Stethoscope };

/** تبويب "الفروسية" — طوارئ وعمليات */
export const EQUESTRIAN_NAV = { name: "الفروسية", href: "/admin/equestrian-services", icon: Stethoscope };

/** تبويب "خدمات الصيدلية" — يتبع نفس مدخل الشركات والسياسات لبقية الخدمات */
export const PHARMACY_NAV = { name: "خدمات الصيدلية", href: "/admin/pharmacy-services", icon: Stethoscope };

export const EMPLOYEE_HOME_NAV = { name: "الرئيسية", href: "/cash-claim", icon: Home };
export const FACILITY_STAFF_NAV = { name: "الفروع والموظفون", href: "/facility/staff", icon: UserCog };
export const FACILITY_REPORTS_NAV = { name: "تقاريري", href: "/my-reports", icon: ClipboardList };
