import prisma from "@/lib/prisma";

/**
 * مجموعة المرفق في الكشوف: الحساب الرئيسي يرى نفسه وكل فروعه (حتى الموقوفة، للتاريخ)،
 * والفرع لا يرى إلا حركاته هو. الفلتر يقتصر دائمًا على أعضاء المجموعة.
 */
export type FacilityGroupMember = { id: string; name: string };

export function pickFacilityIds(group: FacilityGroupMember[], filter?: string | null): string[] {
  const wanted = filter?.trim();
  const match = wanted ? group.find((member) => member.id === wanted || member.name === wanted) : undefined;
  return match ? [match.id] : group.map((member) => member.id);
}

export async function facilityGroupOf(session: { id: string; name: string; parent_facility_id?: string | null }): Promise<FacilityGroupMember[]> {
  const self = { id: session.id, name: session.name };
  if (session.parent_facility_id) return [self];
  const branches = await prisma.facility.findMany({ where: { parent_facility_id: session.id }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return [self, ...branches];
}

/** معرّفات المرافق التي يُقرأ منها كشف هذا الحساب، مع فلتر فرع اختياري. */
export async function facilityIdsFor(session: { id: string; name: string; parent_facility_id?: string | null }, filter?: string | null): Promise<string[]> {
  return pickFacilityIds(await facilityGroupOf(session), filter);
}
