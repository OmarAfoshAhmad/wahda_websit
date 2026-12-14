"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireActiveFacilitySession, hasPermission, canAccessAdmin } from "@/lib/session-guard";
import { getAllowedCompanyIds } from "@/lib/company-scope";

export async function setPharmacyCompanyVisibility(form: FormData) {
  const session = await requireActiveFacilitySession();
  const companyId = form.get("companyId");
  const value = form.get("visible");
  if (!session || !canAccessAdmin(session) || !hasPermission(session, "manage_companies")) return;
  if (typeof companyId !== "string" || (value !== "true" && value !== "false")) return;
  if (!(await getAllowedCompanyIds(session)).includes(companyId)) return;
  const visible = value === "true";
  await prisma.$transaction(async (tx) => {
    const result = await tx.insuranceCompany.updateMany({
      where: { id: companyId, deleted_at: null },
      data: { pharmacy_visible_to_facilities: visible },
    });
    if (!result.count) return;
    await tx.auditLog.create({ data: {
      facility_id: session.id, user: session.username, action: "PHARMACY_COMPANY_VISIBILITY",
      metadata: { company_id: companyId, visible_to_facilities: visible },
    } });
  });
  revalidatePath("/admin/pharmacy-services");
}
