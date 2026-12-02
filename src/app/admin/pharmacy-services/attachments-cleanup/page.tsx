import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, ImageOff } from "lucide-react";
import prisma from "@/lib/prisma";
import { Shell } from "@/components/shell";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import { canAccessAdmin } from "@/lib/permissions";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { AttachmentsCleanupForm } from "./form";

/** حذف بيانات شركة دفعة واحدة (للإدارة فقط): صور الصيدلية، أسماء المستفيدين، أو الجهة بالكامل (للمشرف). */
export default async function AttachmentsCleanupPage() {
  const session = await getSessionWithFreshPermissions();
  if (!session) redirect("/login");
  if (!canAccessAdmin(session)) redirect("/dashboard");
  const companies = await prisma.insuranceCompany.findMany({ where: { id: { in: await getAllowedCompanyIds(session) }, deleted_at: null }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return (
    <Shell facilityName={session.name} session={session}>
      <div className="mx-auto max-w-2xl space-y-4 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <h1 className="flex items-center gap-2 text-2xl font-black"><ImageOff className="h-6 w-6 text-red-600" /> حذف بيانات شركة</h1>
          <Link href="/admin/pharmacy-services" className="inline-flex items-center gap-1 text-sm font-bold text-slate-500 hover:text-teal-700"><ArrowRight className="h-4 w-4" /> خدمات الصيدلية</Link>
        </div>
        <AttachmentsCleanupForm companies={companies} mode="images" />
        <AttachmentsCleanupForm companies={companies} mode="beneficiaries" />
        {session.is_admin && <AttachmentsCleanupForm companies={companies} mode="company" />}
      </div>
    </Shell>
  );
}
