import { redirect } from "next/navigation";
import Link from "next/link";
import { User, Download } from "lucide-react";
import prisma from "@/lib/prisma";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { getArabicSearchTerms } from "@/lib/search";
import { getFacilityTypeLabel, type FacilityType } from "@/lib/facility-type";
import { Shell } from "@/components/shell";
import { Card, Input, Button } from "@/components/ui";
import { CreateFacilityForm } from "./create-form";
import { FacilityEditModal } from "@/components/facility-edit-modal";
import { FacilityDeleteButton } from "@/components/facility-delete-button";
import { FacilityRecycleActions } from "@/components/facility-recycle-actions";
import { FacilityImportUploader } from "@/components/facility-import-uploader";
import { FacilityTypeImport } from "@/components/facility-type-import";
import { PaginationButtons } from "@/components/pagination-buttons";
import { PrintButton } from "@/components/print-button";
import { formatDateTripoli } from "@/lib/datetime";
import { ManagerPermissionsModal } from "@/components/manager-permissions-modal";
import { normalizeManagerPermissionsForRole } from "@/lib/permission-catalog";
import { FacilityBulkPermissions } from "@/components/facility-bulk-permissions";

// زيادة عدد العناصر المعروضة إلى 10 على الأقل ومنع التمرير العمودي
const PAGE_SIZE = 10;
const FACILITY_TYPE_BADGE_BASE_CLASS =
  "inline-flex h-8 w-[170px] items-center justify-center whitespace-nowrap rounded-md px-2 text-[11px] font-bold leading-none ring-1 ring-inset";

function getFacilityTypeBadgeClass(fType: FacilityType): string {
  if (fType === "PHARMACY") {
    return "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-900/30 dark:text-emerald-300 dark:ring-emerald-800/60";
  }
  if (fType === "DENTAL") {
    return "bg-purple-50 text-purple-700 ring-purple-600/20 dark:bg-purple-900/30 dark:text-purple-300 dark:ring-purple-800/60";
  }
  if (fType === "OPTICS") {
    return "bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-900/30 dark:text-amber-300 dark:ring-amber-800/60";
  }
  if (fType === "PHYSIOTHERAPY") {
    return "bg-teal-50 text-teal-700 ring-teal-600/20 dark:bg-teal-900/30 dark:text-teal-300 dark:ring-teal-800/60";
  }
  if (fType === "EQUESTRIAN") {
    return "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-900/30 dark:text-rose-300 dark:ring-rose-800/60";
  }
  return "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-900/30 dark:text-sky-300 dark:ring-sky-800/60";
}

export default async function FacilitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; sort?: string; order?: string; view?: string; type?: string }>;
}) {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  if (!hasPermission(session, "view_facilities")) {
    redirect("/dashboard");
  }

  const { q, page: pageParam, sort, order, view, type } = await searchParams;
  const page = Math.max(1, parseInt(pageParam ?? "1", 10) || 1);
  const isDeletedView = view === "deleted";

  const ALLOWED_SORT = ["name", "username", "created_at", "transactions", "facility_type"] as const;
  type SortCol = typeof ALLOWED_SORT[number];
  const sortCol: SortCol = (ALLOWED_SORT as ReadonlyArray<string>).includes(sort ?? "") ? sort as SortCol : "created_at";
  const sortDir: "asc" | "desc" = order === "asc" ? "asc" : "desc";

  const where = {
    deleted_at: isDeletedView ? { not: null } : null,
    role: "FACILITY",
    ...(type && ["HOSPITAL", "PHARMACY", "DENTAL", "OPTICS", "PHYSIOTHERAPY", "EQUESTRIAN"].includes(type) ? { facility_type: type } : {}),
    ...(q && q.trim()
      ? {
        OR: getArabicSearchTerms(q.trim()).flatMap(t => [
          { name: { contains: t, mode: "insensitive" as const } },
          { username: { contains: t, mode: "insensitive" as const } },
        ]),
      }
      : {}),
  };

  const allWhere = {
    deleted_at: isDeletedView ? { not: null } : null,
    role: "FACILITY",
    ...(type && ["HOSPITAL", "PHARMACY", "DENTAL", "OPTICS", "PHYSIOTHERAPY", "EQUESTRIAN"].includes(type) ? { facility_type: type } : {}),
  };

  const [facilities, totalCount, allFacilities, untypedCount] = await Promise.all([
    prisma.facility.findMany({
      where,
      orderBy:
        sortCol === "transactions"
          ? { transactions: { _count: sortDir } }
          : sortCol === "facility_type"
            ? { facility_type: sortDir }
            : { [sortCol]: sortDir },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        username: true,
        role: true,
        facility_type: true,
        must_change_password: true,
        created_at: true,
        _count: { select: { transactions: { where: { is_cancelled: false } } } },
        deleted_at: true,
        manager_permissions: true,
      },
    }),
    prisma.facility.count({ where }),
    prisma.facility.findMany({
      where: allWhere,
      orderBy: { created_at: "asc" },
      select: {
        id: true,
        name: true,
        username: true,
        role: true,
        facility_type: true,
        created_at: true,
        _count: { select: { transactions: { where: { is_cancelled: false } } } },
        deleted_at: true,
        manager_permissions: true,
      },
    }),
    // المرافق التي يشملها المنح الجماعي ولا نوع محفوظاً لها (لا تدخل في أي منح لنوع محدد).
    prisma.facility.count({
      where: {
        deleted_at: null, role: "FACILITY", is_admin: false, is_manager: false, is_employee: false,
        OR: [{ facility_type: null }, { facility_type: "" }],
      },
    }),
  ]);

  const canAdd = hasPermission(session, "add_facility");
  const canEdit = hasPermission(session, "edit_facility");
  const canDelete = hasPermission(session, "delete_facility");
  const canExport = hasPermission(session, "export_data");
  const canManagePermissions = hasPermission(session, "manage_users");

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const buildHref = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (type) params.set("type", type);
    if (isDeletedView) params.set("view", "deleted");
    params.set("sort", sortCol);
    params.set("order", sortDir);
    params.set("page", String(p));
    return `/admin/facilities?${params.toString()}`;
  };

  const sortHref = (col: SortCol) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (type) params.set("type", type);
    if (isDeletedView) params.set("view", "deleted");
    params.set("sort", col);
    params.set("order", sortCol === col && sortDir === "asc" ? "desc" : "asc");
    params.set("page", "1");
    return `/admin/facilities?${params.toString()}`;
  };

  return (
    <Shell facilityName={session.name} session={session}>
      <div id="printable-report" className="space-y-6 pb-24">

        {/* ترويسة الطباعة فقط */}
        <div className="hidden print:flex flex-col items-center justify-center mb-6 text-center border-b pb-4 pt-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Waha Health Care" className="h-16 w-auto object-contain mb-3" />
          <h1 className="text-xl font-black text-black">Waha Health Care</h1>
          <h2 className="text-lg font-bold text-black mt-1">تقرير المرافق الصحية المسجلة</h2>
          <p className="text-sm text-black mt-1 opacity-75">تاريخ استخراج التقرير: {formatDateTripoli(new Date(), "en-GB")}</p>
        </div>

        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center print:hidden">
          <div>
            <h1 className="section-title text-2xl font-black text-slate-950 dark:text-white">إدارة المرافق الصحية</h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              {isDeletedView
                ? "قائمة بالمرافق المحذوفة ناعما."
                : "قائمة بالمرافق الصحية النشطة فقط (غير المحذوفة) في النظام."}
            </p>
          </div>
          <div className="no-print flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <Link
              href={isDeletedView ? "/admin/facilities" : "/admin/facilities?view=deleted"}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#0f2a4a] px-4 py-2 text-sm font-black text-white! transition-colors hover:bg-[#0b1f38] sm:w-auto"
            >
              {isDeletedView ? "العودة للنشطين" : "المحذوفات"}
            </Link>
            {canExport && (
              <a
                href={`/api/export/facilities?type=${type ?? ""}`}
                target="_blank"
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-black text-white! transition-colors hover:bg-emerald-700 dark:hover:bg-emerald-600 sm:w-auto"
              >
                <Download className="h-4 w-4" />
                تصدير Excel
              </a>
            )}
            <PrintButton />
          </div>
        </div>

        {canManagePermissions && !isDeletedView ? <FacilityBulkPermissions untypedCount={untypedCount} /> : null}

        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          {/* قائمة المرافق */}
          <div className="space-y-4">

            <form method="get" className="flex flex-col gap-2 sm:flex-row print:hidden">
              <input type="hidden" name="page" value="1" />
              <Input
                name="q"
                defaultValue={q ?? ""}
                placeholder="ابحث باسم المرفق أو اسم المستخدم..."
                className="h-10 w-full text-sm"
                autoComplete="off"
              />
              <select
                name="type"
                defaultValue={type ?? ""}
                className="flex h-10 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-950 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950 dark:focus-visible:ring-slate-300 sm:w-auto"
              >
                <option value="">كل المرافق</option>
                <option value="HOSPITAL">مشفى / عيادة عامة</option>
                <option value="PHARMACY">صيدلية</option>
                <option value="DENTAL">عيادة أسنان</option>
                <option value="OPTICS">مركز بصريات / عيون</option>
                <option value="PHYSIOTHERAPY">مركز علاج طبيعي</option>
                <option value="EQUESTRIAN">الفروسية</option>
              </select>
              <Button type="submit" className="h-10 w-full px-5 sm:w-auto sm:shrink-0">بحث</Button>
            </form>

            <Card className="overflow-hidden p-0">
              {/* عرض الجدول للطباعة والشاشات الكبيرة */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-5 py-3 text-center text-xs font-black text-slate-500 dark:text-slate-400 uppercase w-12">#</th>
                      <th className="px-5 py-3 text-center text-xs font-black text-slate-500 dark:text-slate-400 uppercase">
                        <Link href={sortHref("name")} className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
                          اسم المرفق {sortCol === "name" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                        </Link>
                      </th>
                      <th className="px-5 py-3 text-center text-xs font-black text-slate-500 dark:text-slate-400 uppercase">
                        <Link href={sortHref("username")} className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
                          اسم المستخدم {sortCol === "username" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                        </Link>
                      </th>
                      <th className="px-5 py-3 text-center text-xs font-black text-slate-500 dark:text-slate-400 uppercase">
                        <Link href={sortHref("transactions")} className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
                          عدد المعاملات {sortCol === "transactions" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                        </Link>
                      </th>
                      <th className="px-5 py-3 text-center text-xs font-black text-slate-500 dark:text-slate-400 uppercase">
                        <Link href={sortHref("facility_type")} className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
                          نوع المرفق {sortCol === "facility_type" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                        </Link>
                      </th>
                      {(canEdit || canDelete || session.role === "ADMIN") && <th className="px-5 py-3 text-center text-xs font-black text-slate-500 dark:text-slate-400 uppercase no-print">إجراءات</th>}
                    </tr>
                  </thead>
                  {/* صفوف الشاشة (الصفحة الحالية فقط) */}
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 print:hidden">
                    {facilities.length === 0 ? (
                      <tr><td colSpan={6} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">لا توجد مرافق مسجلة.</td></tr>
                    ) : (
                      facilities.map((f, idx) => (
                        <tr key={f.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="px-5 py-3 text-sm font-bold text-slate-500 dark:text-slate-400 text-center font-mono">{(page - 1) * PAGE_SIZE + idx + 1}</td>
                          <td className="px-5 py-3 text-sm font-bold text-slate-900 dark:text-white text-center">{f.name}</td>
                          <td className="px-5 py-3 text-sm font-mono text-slate-600 dark:text-slate-300 text-center">{f.username}</td>
                          <td className="px-5 py-3 text-sm text-slate-900 dark:text-white text-center">{f._count.transactions}</td>
                          <td className="px-5 py-3 text-center">
                            {(() => {
                              const fType = (f.facility_type as FacilityType) || "HOSPITAL";
                              const badgeClass = getFacilityTypeBadgeClass(fType);
                              return (
                                <span className={`${FACILITY_TYPE_BADGE_BASE_CLASS} ${badgeClass}`}>
                                  {getFacilityTypeLabel(fType)}
                                </span>
                              );
                            })()}
                          </td>
                          {(canEdit || canDelete || session.role === "ADMIN") && (
                            <td className="px-5 py-3 no-print">
                              <div className="flex items-center justify-center gap-2">
                                {f.role !== "ADMIN" && (
                                  <>
                                    {!isDeletedView && canEdit && (
                                      <>
                                        <FacilityEditModal facility={{ id: f.id, name: f.name, username: f.username, facility_type_override: f.facility_type as FacilityType | null }} />
                                        <ManagerPermissionsModal
                                          managerId={f.id}
                                          managerName={f.name}
                                          permissions={normalizeManagerPermissionsForRole("FACILITY", f.manager_permissions)}
                                          accountRole="FACILITY"
                                          facilityType={f.facility_type}
                                        />
                                      </>
                                    )}
                                    {!isDeletedView && canDelete && f.id !== session.id && (
                                      <FacilityDeleteButton
                                        id={f.id}
                                        name={f.name}
                                        transactionCount={f._count.transactions}
                                      />
                                    )}
                                    {isDeletedView && (
                                      <FacilityRecycleActions
                                        id={f.id}
                                        name={f.name}
                                        transactionCount={f._count.transactions}
                                      />
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                  {/* صفوف الطباعة (كل المرافق) */}
                  <tbody className="divide-y divide-slate-100 hidden print:table-row-group">
                    {allFacilities.map((f, idx) => (
                      <tr key={f.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 text-sm font-bold text-slate-500 text-center font-mono">{idx + 1}</td>
                        <td className="px-5 py-3 text-sm font-bold text-slate-900 dark:text-white text-center">{f.name}</td>
                        <td className="px-5 py-3 text-sm font-mono text-slate-600 text-center">{f.username}</td>
                        <td className="px-5 py-3 text-sm text-slate-900 dark:text-white text-center">{f._count.transactions}</td>
                        <td className="px-5 py-3 text-center">{getFacilityTypeLabel((f.facility_type as FacilityType) || "HOSPITAL")}</td>
                        <td className="px-5 py-3 no-print"></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* عرض الموبايل (يختفي في الطباعة) */}
              <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800 block no-print">
                {facilities.length === 0 ? (
                  <p className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">لا توجد مرافق مسجلة بعد.</p>
                ) : (
                  facilities.map((f) => (
                    <div key={f.id} className="flex items-center justify-between px-5 py-4 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                          <User className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{f.name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono">{f.username}</span>
                            {" · "}
                            {f._count.transactions} عملية
                          </p>
                          <p className="mt-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                            {getFacilityTypeLabel((f.facility_type as FacilityType) || "HOSPITAL")}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 no-print">
                        {(() => {
                          const fType = (f.facility_type as FacilityType) || "HOSPITAL";
                          return (
                            <span className={`${FACILITY_TYPE_BADGE_BASE_CLASS} ${getFacilityTypeBadgeClass(fType)}`}>
                              {getFacilityTypeLabel(fType)}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          {/* استيراد وإنشاء (عمود جانبي) — متاح للمشرف فقط */}
          <div className="space-y-4 no-print">
            {(session.role === "ADMIN" || canAdd) && (
              <Card className="p-4">
                <FacilityImportUploader />
                {canEdit ? <div className="mt-4"><FacilityTypeImport /></div> : null}
                <div className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-4">
                  <h3 className="mb-3 text-sm font-black text-slate-900 dark:text-white">إضافة مرفق جديد يدوياً</h3>
                  <CreateFacilityForm />
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* ══ شريط الـ Pagination الثابت في الأسفل ══ */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shadow-[0_-1px_8px_rgba(0,0,0,0.06)] print:hidden">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-4 py-3">
            <span className="text-sm text-slate-500 dark:text-slate-400">
              الإجمالي:{" "}
              <strong className="font-black text-slate-900 dark:text-white">{totalCount.toLocaleString("ar-LY")}</strong>{" "}
              مرفق
              {totalPages > 1 && (
                <span className="hidden sm:inline text-slate-400 dark:text-slate-500 mr-3">
                  · صفحة <strong className="text-slate-700 dark:text-slate-300">{page}</strong> من{" "}
                  <strong className="text-slate-700 dark:text-slate-300">{totalPages}</strong>
                </span>
              )}
            </span>

            <div className="flex gap-2">
              <PaginationButtons page={page} totalPages={totalPages} hrefForPage={buildHref} />
            </div>
          </div>
        </div>
      </div>
    </Shell>
  );
}
