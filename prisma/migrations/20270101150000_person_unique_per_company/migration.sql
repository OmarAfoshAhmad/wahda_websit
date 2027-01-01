-- الفرادة (الاسم + الميلاد) صارت داخل الشركة الواحدة بدل كل الشركات:
-- الشخص نفسه قد يكون مكفولًا من شركتين (موظف في شركة وتابع في أخرى).
DROP INDEX IF EXISTS "Beneficiary_person_active_unique_key";

CREATE UNIQUE INDEX "Beneficiary_person_active_unique_key"
  ON "Beneficiary"(UPPER(REGEXP_REPLACE(BTRIM("name"), '\s+', ' ', 'g')), "birth_date", COALESCE("company_id", ''))
  WHERE "deleted_at" IS NULL AND "birth_date" IS NOT NULL;
