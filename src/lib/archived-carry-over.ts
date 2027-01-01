import prisma from "@/lib/prisma";
import { planPhoneCarryOver, type CarryRow } from "@/lib/phone-carry-over";
import { planChronicCarryOver, type ChronicCarryRow, type ChronicDrugLink } from "@/lib/chronic-carry-over";
import { ACTIVE_DISPENSE, getChronicLockFloor } from "@/lib/pharmacy/summary";
import { chronicLockAt } from "@/lib/pharmacy/policy";
import { logger } from "@/lib/logger";

/**
 * نقل بيانات الأسماء المؤرشفة (الهاتف والأدوية المزمنة) إلى نفس الأشخاص النشطين بالاسم.
 * onlyIds: يقتصر الناتج على هؤلاء (الجدد من استيراد) مع حساب الالتباس على كل أسماء الجهة.
 */

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
const keep = <T extends { id: string }>(rows: T[], onlyIds?: string[]) => {
  if (!onlyIds) return rows;
  const ids = new Set(onlyIds);
  return rows.filter((row) => ids.has(row.id));
};

export async function planArchivedPhones(companyId: string, onlyIds?: string[]): Promise<CarryRow[]> {
  const [active, archived, used] = await Promise.all([
    prisma.beneficiary.findMany({
      where: { company_id: companyId, deleted_at: null, OR: [{ phone_number: null }, { phone_number: "" }] },
      select: { id: true, name: true, card_number: true, birth_date: true, birth_year_only: true },
    }),
    prisma.beneficiary.findMany({
      where: { company_id: companyId, deleted_at: { not: null }, phone_number: { not: null } },
      select: { name: true, card_number: true, phone_number: true, birth_date: true, birth_year_only: true },
    }),
    prisma.beneficiary.findMany({ where: { deleted_at: null, phone_number: { not: null } }, select: { phone_number: true } }),
  ]);
  const rows = planPhoneCarryOver(
    active,
    archived.filter((item): item is typeof item & { phone_number: string } => Boolean(item.phone_number)),
    new Set(used.map((item) => item.phone_number!).filter(Boolean)),
  );
  return keep(rows, onlyIds);
}

/** الشرط يمنع الكتابة فوق هاتف أُدخل بعد المعاينة. */
export async function applyArchivedPhones(tx: Tx, rows: CarryRow[]) {
  let applied = 0;
  for (const row of rows.filter((item) => item.status === "ready")) {
    const result = await tx.beneficiary.updateMany({ where: { id: row.id, deleted_at: null, OR: [{ phone_number: null }, { phone_number: "" }] }, data: { phone_number: row.phone } });
    applied += result.count;
  }
  return applied;
}

export async function planArchivedChronic(companyId: string, onlyIds?: string[]): Promise<ChronicCarryRow[]> {
  const archivedRaw = await prisma.beneficiary.findMany({
    where: { company_id: companyId, deleted_at: { not: null }, chronic_drugs: { some: { active: true } } },
    select: {
      id: true, name: true, card_number: true, birth_date: true, birth_year_only: true,
      chronic_drugs: { where: { active: true }, orderBy: [{ sort_order: "asc" }, { created_at: "asc" }], select: { drug_id: true, notes: true, sort_order: true, imported_last_dispensed_at: true, imported_last_facility: true, drug: { select: { name: true } } } },
    },
  });
  const archivedIds = archivedRaw.map((person) => person.id);
  const lastItems = archivedIds.length === 0 ? [] : await prisma.pharmacyDispenseItem.findMany({
    where: { drug_id: { not: null }, dispense: { beneficiary_id: { in: archivedIds }, medicine_category: "CHRONIC", ...ACTIVE_DISPENSE } },
    orderBy: { dispense: { created_at: "desc" } },
    select: { drug_id: true, dispense: { select: { beneficiary_id: true, created_at: true, facility: { select: { name: true } } } } },
  });
  const lastBy = new Map<string, { at: Date; facility: string }>();
  for (const item of lastItems) {
    const key = `${item.dispense.beneficiary_id}|${item.drug_id}`;
    if (!lastBy.has(key)) lastBy.set(key, { at: item.dispense.created_at, facility: item.dispense.facility.name });
  }
  // الوثيقة الجديدة تفتح صرفًا جديدًا: لا يُنقل تاريخ صرف سبق بدايتها.
  const floor = await getChronicLockFloor(prisma, companyId);
  const archived = archivedRaw.map((person) => ({
    id: person.id, name: person.name, card_number: person.card_number, birth_date: person.birth_date, birth_year_only: person.birth_year_only,
    drugs: person.chronic_drugs.map((link): ChronicDrugLink => {
      const dispensed = lastBy.get(`${person.id}|${link.drug_id}`);
      const useDispensed = dispensed && (!link.imported_last_dispensed_at || dispensed.at > link.imported_last_dispensed_at);
      const lastAt = chronicLockAt(useDispensed ? dispensed.at : link.imported_last_dispensed_at, floor);
      return {
        drug_id: link.drug_id, drug_name: link.drug.name, notes: link.notes, sort_order: link.sort_order,
        last_at: lastAt,
        last_facility: lastAt === null ? null : useDispensed ? dispensed.facility : link.imported_last_facility,
      };
    }),
  }));
  const activeRaw = await prisma.beneficiary.findMany({
    where: { company_id: companyId, deleted_at: null },
    select: { id: true, name: true, card_number: true, birth_date: true, birth_year_only: true, chronic_drugs: { select: { drug_id: true } } },
  });
  const rows = planChronicCarryOver(activeRaw.map((person) => ({ ...person, drug_ids: person.chronic_drugs.map((link) => link.drug_id) })), archived);
  return keep(rows, onlyIds);
}

export async function applyArchivedChronic(tx: Tx, rows: ChronicCarryRow[]) {
  let people = 0;
  let drugs = 0;
  for (const row of rows.filter((item) => item.status === "ready")) {
    const created = await tx.beneficiaryChronicDrug.createMany({
      data: row.drugs.map((drug) => ({ beneficiary_id: row.id, drug_id: drug.drug_id, notes: drug.notes, sort_order: drug.sort_order, imported_last_dispensed_at: drug.last_at, imported_last_facility: drug.last_facility })),
      skipDuplicates: true,
    });
    if (created.count > 0) { people += 1; drugs += created.count; }
  }
  return { people, drugs };
}

/**
 * بعد الاستيراد: من أُنشئوا حديثًا ولهم اسم مؤرشف مطابق وواضح يأخذون هاتفه وأدويته المزمنة.
 * لا يفشل الاستيراد بسبب هذا النقل أبدًا؛ الملتبس يُترك للأداة اليدوية في صفحة الوثائق.
 */
export async function carryOverForNewPeople(createdIds: string[]) {
  const summary = { phones: 0, chronicPeople: 0, chronicDrugs: 0 };
  if (createdIds.length === 0) return summary;
  try {
    const created = await prisma.beneficiary.findMany({ where: { id: { in: createdIds }, deleted_at: null, company_id: { not: null } }, select: { id: true, company_id: true } });
    const byCompany = new Map<string, string[]>();
    for (const person of created) (byCompany.get(person.company_id!) ?? byCompany.set(person.company_id!, []).get(person.company_id!)!).push(person.id);
    for (const [companyId, ids] of byCompany) {
      const [phoneRows, chronicRows] = await Promise.all([planArchivedPhones(companyId, ids), planArchivedChronic(companyId, ids)]);
      if (!phoneRows.some((row) => row.status === "ready") && !chronicRows.some((row) => row.status === "ready")) continue;
      await prisma.$transaction(async (tx) => {
        summary.phones += await applyArchivedPhones(tx, phoneRows);
        const chronic = await applyArchivedChronic(tx, chronicRows);
        summary.chronicPeople += chronic.people;
        summary.chronicDrugs += chronic.drugs;
      }, { timeout: 60_000 });
    }
  } catch (error) {
    logger.error("Carry-over for imported people failed", { error: String(error) });
  }
  return summary;
}
