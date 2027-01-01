import { getArabicNormalization, normalizePersonName } from "@/lib/normalize";

/**
 * نقل هواتف الأسماء المؤرشفة إلى نفس الأشخاص في القائمة النشطة (بعد «البدء بأسماء جديدة»).
 * المطابقة بالاسم تقدير: لا نقل عند أي التباس، والأمر للمبرمج بعد معاينة.
 */

export type CarryStatus =
  | "ready" // مطابقة واضحة وجاهزة للنقل
  | "ambiguous_active" // أكثر من اسم نشط بنفس الاسم
  | "ambiguous_archived" // الاسم المؤرشف له أكثر من هاتف مختلف
  | "phone_taken" // الهاتف عند مستفيد نشط آخر
  | "duplicate_phone" // الهاتف نفسه سيُنقل لاسمين في هذه الدفعة
  | "dependent" // بطاقة تابع، والهاتف لصاحب البطاقة
  | "birth_mismatch"; // تاريخا الميلاد معروفان ومختلفان

export type ActivePerson = { id: string; name: string; card_number: string; birth_date: Date | null; birth_year_only: boolean };
export type ArchivedPerson = { name: string; card_number: string; phone_number: string; birth_date: Date | null; birth_year_only: boolean };
export type CarryRow = { id: string; name: string; card: string; oldCard: string; phone: string; status: CarryStatus };

export const CARRY_STATUS_LABEL: Record<CarryStatus, string> = {
  ready: "جاهز للنقل",
  ambiguous_active: "أكثر من اسم نشط بنفس الاسم",
  ambiguous_archived: "للاسم القديم أكثر من هاتف",
  phone_taken: "الهاتف عند مستفيد نشط آخر",
  duplicate_phone: "الهاتف نفسه لاسمين",
  dependent: "تابع (الهاتف لصاحب البطاقة)",
  birth_mismatch: "تاريخ الميلاد مختلف",
};

export const personKey = (name: string) => normalizePersonName(getArabicNormalization(name));

/** بطاقة صاحب الأسرة تنتهي برقم؛ لاحقة حرفية (W/M/F…) تعني تابعًا. */
export const isFamilyHeadCard = (card: string) => /\d$/.test(card.trim());

type Birth = { birth_date: Date | null; birth_year_only: boolean };
export function birthsConflict(a: Birth, b: Birth) {
  if (!a.birth_date || !b.birth_date) return false;
  if (a.birth_year_only || b.birth_year_only) return a.birth_date.getUTCFullYear() !== b.birth_date.getUTCFullYear();
  return a.birth_date.getTime() !== b.birth_date.getTime();
}

/** phonesInUse: هواتف عند مستفيدين نشطين (أي شركة). يُرجع فقط من له اسم مؤرشف مطابق وعليه هاتف. */
export function planPhoneCarryOver(active: ActivePerson[], archived: ArchivedPerson[], phonesInUse: Set<string>): CarryRow[] {
  const archivedByName = new Map<string, ArchivedPerson[]>();
  for (const person of archived) {
    const key = personKey(person.name);
    (archivedByName.get(key) ?? archivedByName.set(key, []).get(key)!).push(person);
  }
  const activeCount = new Map<string, number>();
  for (const person of active) activeCount.set(personKey(person.name), (activeCount.get(personKey(person.name)) ?? 0) + 1);

  const claimed = new Set<string>();
  const rows: CarryRow[] = [];
  for (const person of active) {
    const key = personKey(person.name);
    const olds = archivedByName.get(key);
    if (!olds) continue;
    const phones = [...new Set(olds.map((old) => old.phone_number))];
    const old = olds[0];
    const base = { id: person.id, name: person.name, card: person.card_number, oldCard: old.card_number, phone: phones[0] };
    let status: CarryStatus = "ready";
    if ((activeCount.get(key) ?? 0) > 1) status = "ambiguous_active";
    else if (phones.length > 1) status = "ambiguous_archived";
    else if (!isFamilyHeadCard(person.card_number)) status = "dependent";
    else if (olds.every((o) => birthsConflict(person, o))) status = "birth_mismatch";
    else if (phonesInUse.has(phones[0])) status = "phone_taken";
    else if (claimed.has(phones[0])) status = "duplicate_phone";
    if (status === "ready") claimed.add(phones[0]);
    rows.push({ ...base, status });
  }
  return rows;
}
