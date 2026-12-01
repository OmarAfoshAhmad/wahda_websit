import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, ShoppingBag } from "lucide-react";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { canAccessAdmin } from "@/lib/permissions";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { formatDateTripoli, getEndOfDayTripoli, getStartOfDayTripoli } from "@/lib/datetime";

const STATUS: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "بانتظار الصيدلية", cls: "bg-amber-100 text-amber-800" },
  AVAILABLE: { label: "متوفر — بانتظار المستفيد", cls: "bg-sky-100 text-sky-800" },
  CONFIRMED: { label: "مؤكد", cls: "bg-indigo-100 text-indigo-800" },
  OUT_FOR_DELIVERY: { label: "قيد التوصيل", cls: "bg-violet-100 text-violet-800" },
  COMPLETED: { label: "مكتمل", cls: "bg-emerald-100 text-emerald-800" },
  REJECTED: { label: "مرفوض", cls: "bg-red-100 text-red-800" },
  CANCELLED: { label: "ملغى", cls: "bg-slate-200 text-slate-700" },
};
const CATEGORY: Record<string, string> = { ROUTINE: "روتيني", CHRONIC: "مزمن", CHEMICAL: "كيميائي" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZE = 100;
const INPUT = "h-10 rounded-lg border border-slate-300 px-2 text-sm dark:border-slate-700 dark:bg-slate-900";

/** كل طلبات المستفيدين من البوابة (لكل الصيدليات): للإدارة ضمن شركاتها، مع فلاتر وأعداد حسب الحالة. */
export default async function BeneficiaryOrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; facility?: string; from?: string; to?: string; q?: string; page?: string }> }) {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  if (!canAccessAdmin(session) || !hasPermission(session, "pharmacy_services")) redirect("/admin/pharmacy-services");
  const { status = "", facility = "", from = "", to = "", q = "", page: pageParam } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);
  const companyIds = await getAllowedCompanyIds(session);

  const base: Prisma.PharmacyOrderWhereInput = {
    company_id: { in: companyIds },
    ...(facility ? { facility_id: facility } : {}),
    ...(DAY.test(from) || DAY.test(to) ? { created_at: { ...(DAY.test(from) ? { gte: getStartOfDayTripoli(from) } : {}), ...(DAY.test(to) ? { lte: getEndOfDayTripoli(to) } : {}) } } : {}),
    ...(q.trim() ? { beneficiary: { OR: [{ name: { contains: q.trim(), mode: "insensitive" } }, { card_number: { contains: q.trim(), mode: "insensitive" } }] } } : {}),
  };
  const where: Prisma.PharmacyOrderWhereInput = { ...base, ...(status && STATUS[status] ? { status: status as never } : {}) };

  const [byStatus, total, orders, facilityGroups] = await Promise.all([
    prisma.pharmacyOrder.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    prisma.pharmacyOrder.count({ where }),
    prisma.pharmacyOrder.findMany({
      where, orderBy: { created_at: "desc" }, take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE,
      select: {
        id: true, medicine_category: true, fulfillment: true, status: true, delivery_address: true, created_at: true, status_changed_at: true,
        beneficiary: { select: { name: true, card_number: true, phone_number: true } },
        facility: { select: { name: true } },
      },
    }),
    prisma.pharmacyOrder.groupBy({ by: ["facility_id"], where: { company_id: { in: companyIds } }, _count: { _all: true } }),
  ]);
  const facilities = await prisma.facility.findMany({ where: { id: { in: facilityGroups.map((item) => item.facility_id) } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const counts = new Map(byStatus.map((row) => [row.status, row._count._all]));
  const all = byStatus.reduce((sum, row) => sum + row._count._all, 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (patch: Record<string, string>) => {
    const params = new URLSearchParams({ status, facility, from, to, q, ...patch });
    for (const [key, value] of [...params]) if (!value) params.delete(key);
    return `?${params.toString()}`;
  };

  return (
    <Shell facilityName={session.name} session={session}>
      <div className="mx-auto max-w-6xl space-y-4 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <h1 className="flex items-center gap-2 text-2xl font-black"><ShoppingBag className="h-6 w-6 text-teal-600" /> كل طلبات المستفيدين</h1>
          <Link href="/admin/pharmacy-services" className="inline-flex items-center gap-1 text-sm font-bold text-slate-500 hover:text-teal-700"><ArrowRight className="h-4 w-4" /> خدمات الصيدلية</Link>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link href={qs({ status: "", page: "" })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${!status ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>الكل {all.toLocaleString("en")}</Link>
          {Object.entries(STATUS).map(([key, meta]) => (
            <Link key={key} href={qs({ status: key, page: "" })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${status === key ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>{meta.label} {(counts.get(key as never) ?? 0).toLocaleString("en")}</Link>
          ))}
        </div>

        <Card className="p-4">
          <form className="flex flex-wrap items-center gap-2">
            {status && <input type="hidden" name="status" value={status} />}
            <select name="facility" defaultValue={facility} className={INPUT}>
              <option value="">كل الصيدليات</option>
              {facilities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <label className="flex items-center gap-1 text-sm">من <input type="date" name="from" defaultValue={from} className={INPUT} /></label>
            <label className="flex items-center gap-1 text-sm">إلى <input type="date" name="to" defaultValue={to} className={INPUT} /></label>
            <input name="q" defaultValue={q} placeholder="اسم المستفيد أو البطاقة" className={`${INPUT} w-56 px-3`} />
            <button className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-white">عرض</button>
          </form>
        </Card>

        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-50 text-slate-500 dark:bg-slate-800">
              <th className="p-3 text-start">التاريخ</th><th className="p-3 text-start">المستفيد</th><th className="p-3 text-start">الصيدلية</th>
              <th className="p-3 text-start">النوع</th><th className="p-3 text-start">الاستلام</th><th className="p-3 text-start">الحالة</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((order) => (
                <tr key={order.id}>
                  <td className="p-3 tabular-nums">{formatDateTripoli(order.created_at)}</td>
                  <td className="p-3"><p className="font-bold">{order.beneficiary.name}</p><p className="font-mono text-xs text-slate-500" dir="ltr">{order.beneficiary.card_number}{order.beneficiary.phone_number ? ` · ${order.beneficiary.phone_number}` : ""}</p></td>
                  <td className="p-3">{order.facility.name}</td>
                  <td className="p-3">{CATEGORY[order.medicine_category] ?? order.medicine_category}</td>
                  <td className="p-3">{order.fulfillment === "DELIVERY" ? <span title={order.delivery_address ?? ""}>توصيل</span> : "من الصيدلية"}</td>
                  <td className="p-3"><span title={`آخر تغيير: ${formatDateTripoli(order.status_changed_at)}`} className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS[order.status]?.cls ?? ""}`}>{STATUS[order.status]?.label ?? order.status}</span></td>
                </tr>
              ))}
              {orders.length === 0 && <tr><td colSpan={6} className="p-10 text-center text-slate-500">لا توجد طلبات مطابقة.</td></tr>}
            </tbody>
          </table>
        </Card>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-3 text-sm">
            {page > 1 && <Link href={qs({ page: String(page - 1) })} className="font-bold text-primary">السابق</Link>}
            <span>صفحة {page} من {pages} ({total.toLocaleString("en")} طلب)</span>
            {page < pages && <Link href={qs({ page: String(page + 1) })} className="font-bold text-primary">التالي</Link>}
          </div>
        )}
      </div>
    </Shell>
  );
}
