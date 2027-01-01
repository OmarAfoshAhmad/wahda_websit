import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import prisma from "@/lib/prisma";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { getFacilityTypeLabel, inferFacilityTypeFromText, normalizeFacilityTypeOverride } from "@/lib/facility-type";
import { PERMISSION_DEFINITIONS, normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";
import { AUDIT_FLAG_LABEL, auditFacilityPermissions, type AuditFlag } from "@/lib/facility-permission-audit";

const LABEL = new Map<string, string>(PERMISSION_DEFINITIONS.map((item) => [item.key, item.label]));
const short = (key: string) => (LABEL.get(key) ?? key).split("(")[0].trim();
const TONE: Record<AuditFlag, string> = {
  sensitive: "bg-red-50 text-red-700 ring-red-600/20",
  extra_service: "bg-amber-50 text-amber-800 ring-amber-600/20",
  missing_service: "bg-orange-50 text-orange-800 ring-orange-600/20",
  no_type: "bg-slate-100 text-slate-700 ring-slate-500/20",
  no_deduct: "bg-slate-100 text-slate-700 ring-slate-500/20",
};
const FILTERS: Array<{ value: "issues" | "all" | AuditFlag; label: string }> = [
  { value: "issues", label: "كل الملاحظات" }, { value: "sensitive", label: AUDIT_FLAG_LABEL.sensitive }, { value: "extra_service", label: AUDIT_FLAG_LABEL.extra_service },
  { value: "missing_service", label: AUDIT_FLAG_LABEL.missing_service }, { value: "no_type", label: AUDIT_FLAG_LABEL.no_type }, { value: "no_deduct", label: AUDIT_FLAG_LABEL.no_deduct }, { value: "all", label: "الكل" },
];
const MAX_ROWS = 400;

/** تدقيق صلاحيات المرافق: من يحمل صلاحية حساسة أو خدمة لا يشملها نوعه أو تنقصه خدمة نوعه. قراءة فقط. */
export default async function FacilityPermissionsAuditPage({ searchParams }: { searchParams: Promise<{ flag?: string }> }) {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  if (!hasPermission(session, "manage_users") || !hasPermission(session, "view_facilities")) redirect("/dashboard");
  const { flag = "issues" } = await searchParams;

  const facilities = await prisma.facility.findMany({
    where: { deleted_at: null, role: "FACILITY", is_admin: false, is_manager: false, is_employee: false },
    select: { id: true, name: true, username: true, facility_type: true, manager_permissions: true, parent_facility_id: true },
    orderBy: { name: "asc" },
  });
  const all = facilities.map((facility) => {
    const override = normalizeFacilityTypeOverride(facility.facility_type);
    const type = override ?? inferFacilityTypeFromText(facility.name, facility.username);
    const permissions = normalizeManagerPermissionsForRole("FACILITY", facility.manager_permissions);
    return { ...facility, type, audit: auditFacilityPermissions(permissions, type, override !== null) };
  });
  const counts = Object.fromEntries((Object.keys(AUDIT_FLAG_LABEL) as AuditFlag[]).map((key) => [key, all.filter((row) => row.audit.flags.includes(key)).length]));
  const selected = FILTERS.some((item) => item.value === flag) ? flag : "issues";
  const rows = all.filter((row) => selected === "all" ? true : selected === "issues" ? row.audit.flags.length > 0 : row.audit.flags.includes(selected as AuditFlag));

  return (
    <Shell facilityName={session.name} session={session}>
      <div className="mx-auto max-w-6xl space-y-4 pb-12">
        <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
          <h1 className="flex items-center gap-2 text-2xl font-black"><ShieldAlert className="h-6 w-6 text-primary" /> تدقيق صلاحيات المرافق</h1>
          <p className="mt-1 text-sm text-slate-500">يعرض ما يحمله كل مرفق فعليًا مقابل ما يتوقعه نوعه. «خدمة لا يشملها نوعه» و«صلاحية حساسة» هما الأرجح أن تكونا ممنوحتين بالخطأ؛ وقد تكون مقصودة لمرفق متعدد الخدمات، فالقرار لك. للتعديل افتح المرفق من صفحة المرافق (زر الصلاحيات) أو استعمل المنح الجماعي.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => {
            const count = item.value === "all" ? all.length : item.value === "issues" ? all.filter((row) => row.audit.flags.length > 0).length : counts[item.value];
            return <Link key={item.value} href={`/admin/facilities/permissions-audit?flag=${item.value}`} className={`rounded-full border px-3 py-1 text-sm font-bold ${selected === item.value ? "border-primary bg-primary/10 text-primary" : "border-slate-200 text-slate-600"}`}>{item.label} <span className="tabular-nums">({count})</span></Link>;
          })}
        </div>
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300"><tr>{["المرفق", "النوع", "الملاحظات", "التفاصيل"].map((title) => <th key={title} className="p-3 text-start">{title}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.slice(0, MAX_ROWS).map((row) => (
                  <tr key={row.id}>
                    <td className="p-3"><Link href={`/admin/facilities?q=${encodeURIComponent(row.username)}`} className="font-bold text-primary hover:underline">{row.name}</Link><span className="block font-mono text-xs text-slate-500" dir="ltr">{row.username}{row.parent_facility_id ? " · فرع" : ""}</span></td>
                    <td className="p-3">{getFacilityTypeLabel(row.type)}</td>
                    <td className="p-3"><div className="flex flex-wrap gap-1">{row.audit.flags.length === 0 ? <span className="text-slate-400">—</span> : row.audit.flags.map((item) => <span key={item} className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${TONE[item]}`}>{AUDIT_FLAG_LABEL[item]}</span>)}</div></td>
                    <td className="p-3 text-xs text-slate-600 dark:text-slate-300">
                      {row.audit.sensitive.length > 0 && <p>حساسة: {row.audit.sensitive.map(short).join("، ")}</p>}
                      {row.audit.extraServices.length > 0 && <p>زائدة: {row.audit.extraServices.map(short).join("، ")}</p>}
                      {row.audit.missingServices.length > 0 && <p>ناقصة: {row.audit.missingServices.map(short).join("، ")}</p>}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={4} className="p-8 text-center text-slate-500">لا توجد مرافق بهذه الملاحظة</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > MAX_ROWS && <p className="border-t p-3 text-center text-xs text-slate-500">عُرض أول {MAX_ROWS} من {rows.length}؛ ضيّق الفلتر.</p>}
        </Card>
      </div>
    </Shell>
  );
}
