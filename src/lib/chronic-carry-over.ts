import { birthsConflict, personKey, type ActivePerson } from "@/lib/phone-carry-over";

/**
 * نقل الأدوية المزمنة (وآخر صرف لكل دواء ليبقى قفل الموعد) من الاسم المؤرشف إلى نفس الشخص النشط.
 * المطابقة بالاسم تقدير: لا نقل عند أي التباس، والأمر للمبرمج بعد معاينة.
 */

export type ChronicCarryStatus = "ready" | "ambiguous_active" | "ambiguous_archived" | "birth_mismatch";

export const CHRONIC_STATUS_LABEL: Record<ChronicCarryStatus, string> = {
  ready: "جاهز للنقل",
  ambiguous_active: "أكثر من اسم نشط بنفس الاسم",
  ambiguous_archived: "أكثر من سجل مؤرشف بنفس الاسم",
  birth_mismatch: "تاريخ الميلاد مختلف",
};

export type ChronicDrugLink = { drug_id: string; drug_name: string; notes: string | null; sort_order: number; last_at: Date | null; last_facility: string | null };
export type ActiveWithDrugs = ActivePerson & { drug_ids: string[] };
export type ArchivedWithDrugs = { id: string; name: string; card_number: string; birth_date: Date | null; birth_year_only: boolean; drugs: ChronicDrugLink[] };
export type ChronicCarryRow = { id: string; name: string; card: string; oldCard: string; status: ChronicCarryStatus; drugs: ChronicDrugLink[] };

export function planChronicCarryOver(active: ActiveWithDrugs[], archived: ArchivedWithDrugs[]): ChronicCarryRow[] {
  const archivedByName = new Map<string, ArchivedWithDrugs[]>();
  for (const person of archived) {
    if (person.drugs.length === 0) continue;
    const key = personKey(person.name);
    (archivedByName.get(key) ?? archivedByName.set(key, []).get(key)!).push(person);
  }
  const activeCount = new Map<string, number>();
  for (const person of active) activeCount.set(personKey(person.name), (activeCount.get(personKey(person.name)) ?? 0) + 1);

  const rows: ChronicCarryRow[] = [];
  for (const person of active) {
    const key = personKey(person.name);
    const olds = archivedByName.get(key);
    if (!olds) continue;
    const have = new Set(person.drug_ids);
    const drugs = olds[0].drugs.filter((drug) => !have.has(drug.drug_id));
    if (drugs.length === 0) continue; // لديه أدويته كاملة
    let status: ChronicCarryStatus = "ready";
    if ((activeCount.get(key) ?? 0) > 1) status = "ambiguous_active";
    else if (olds.length > 1) status = "ambiguous_archived";
    else if (birthsConflict(person, olds[0])) status = "birth_mismatch";
    rows.push({ id: person.id, name: person.name, card: person.card_number, oldCard: olds[0].card_number, status, drugs });
  }
  return rows;
}
