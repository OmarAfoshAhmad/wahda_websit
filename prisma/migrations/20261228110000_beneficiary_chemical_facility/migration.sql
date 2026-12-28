-- الصيدلية تُحدَّد لكل مستفيد (لا في السياسة): نُسقط عمود السياسة الأول إن وُجد.
ALTER TABLE "PharmacyPolicyConfig" DROP COLUMN IF EXISTS "chemical_facility_ids";
ALTER TABLE "Beneficiary" ADD COLUMN "chemical_facility_id" TEXT;
