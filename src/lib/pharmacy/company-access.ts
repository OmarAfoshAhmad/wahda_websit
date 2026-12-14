import prisma from "@/lib/prisma";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { canAccessAdmin, type Session } from "@/lib/permissions";

export async function getPharmacyCompanyIds(session: Session): Promise<string[]> {
  const allowed = await getAllowedCompanyIds(session);
  if (canAccessAdmin(session)) return allowed;
  const companies = await prisma.insuranceCompany.findMany({
    where: { id: { in: allowed }, pharmacy_visible_to_facilities: true },
    select: { id: true },
  });
  return companies.map(({ id }) => id);
}
