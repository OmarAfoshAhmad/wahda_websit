/**
 * شرط تبويب سجل المراقبة: «الكل» يعرض كل الإجراءات بلا استثناء (كان قائمة ثابتة تُخفي ما لم يُذكر فيها)،
 * وبقية التبويبات قائمتها مع بادئات الإجراءات الجديدة وسجلات القاعدة (DB_*).
 */
const TARGET_PREFIXES: Record<string, string[]> = {
  beneficiaries: ["DB_BENEFICIARY", "BENEFICIARY_", "CHRONIC_", "PHARMACY_CHRONIC", "PURGE_UNUSED"],
  transactions: ["DB_TRANSACTION", "PHARMACY_", "IMPORT_DENTAL", "IMPORT_OPTICS", "IMPORT_EQUESTRIAN", "IMPORT_PHYSIOTHERAPY"],
  facilities: ["DB_FACILITY", "PHARMACY_PROFILE"],
};

export function auditTargetClause(target: string, actions: string[]) {
  if (target === "all") return {};
  const prefixes = TARGET_PREFIXES[target] ?? [];
  return { OR: [{ action: { in: actions } }, ...prefixes.map((prefix) => ({ action: { startsWith: prefix } }))] };
}
