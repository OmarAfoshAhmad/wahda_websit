-- الوثائق لكل جهة: لكل شركة وثيقتها النشطة الخاصة تُجدَّد في موعد عقدها دون بقية الجهات.
ALTER TABLE "PolicyPeriod" ADD COLUMN "company_id" TEXT;
ALTER TABLE "PolicyPeriod" ADD CONSTRAINT "PolicyPeriod_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "InsuranceCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "PolicyPeriod_company_id_status_idx" ON "PolicyPeriod"("company_id", "status");

DROP INDEX IF EXISTS "PolicyPeriod_single_active";

-- تقسيم كل وثيقة عامة قائمة إلى وثيقة لكل شركة لها حركات أو مستفيدون، بنفس الاسم والتواريخ والحالة.
CREATE TEMP TABLE period_split AS
SELECT p.id AS old_id, c.id AS company_id, 'pp_' || replace(gen_random_uuid()::text, '-', '') AS new_id
FROM "PolicyPeriod" p
CROSS JOIN "InsuranceCompany" c
WHERE p.company_id IS NULL
  AND (EXISTS (SELECT 1 FROM "Transaction" t WHERE t.policy_period_id = p.id AND t.company_id = c.id)
       OR (p.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM "Beneficiary" b WHERE b.company_id = c.id AND b.deleted_at IS NULL))
       OR EXISTS (SELECT 1 FROM "BeneficiaryPeriodSnapshot" s WHERE s.policy_period_id = p.id AND s.company_id = c.id));

INSERT INTO "PolicyPeriod" (id, name, starts_on, ends_on, status, late_until, opened_by, archived_at, archived_by, notes, created_at, company_id)
SELECT sp.new_id, p.name, p.starts_on, p.ends_on, p.status, p.late_until, p.opened_by, p.archived_at, p.archived_by, p.notes, p.created_at, sp.company_id
FROM period_split sp JOIN "PolicyPeriod" p ON p.id = sp.old_id;

-- نقل الحركات واللقطات إلى وثيقة شركتها (تخطي سجل المراقبة لكل صف: عملية ترحيل بنيوية).
SELECT set_config('waad.skip_row_audit', '1', true);
UPDATE "Transaction" t SET policy_period_id = sp.new_id
FROM period_split sp WHERE t.policy_period_id = sp.old_id AND t.company_id = sp.company_id;
UPDATE "BeneficiaryPeriodSnapshot" s SET policy_period_id = sp.new_id
FROM period_split sp WHERE s.policy_period_id = sp.old_id AND s.company_id = sp.company_id;

-- الوثيقة العامة القديمة تبقى فقط إن بقيت عليها حركات بلا شركة؛ وإلا تُحذف.
DELETE FROM "PolicyPeriod" p
WHERE p.company_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Transaction" t WHERE t.policy_period_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM "BeneficiaryPeriodSnapshot" s WHERE s.policy_period_id = p.id);

-- وثيقة نشطة واحدة لكل شركة (والحركات بلا شركة لها وثيقة عامة واحدة نشطة).
CREATE UNIQUE INDEX "PolicyPeriod_active_per_company" ON "PolicyPeriod"(COALESCE("company_id", '')) WHERE "status" = 'ACTIVE';

-- الحركة الجديدة تُنسب للوثيقة النشطة لشركتها، وإلا للوثيقة العامة النشطة.
CREATE OR REPLACE FUNCTION transaction_assign_policy_period() RETURNS trigger AS $$
BEGIN
  IF NEW."policy_period_id" IS NULL THEN
    SELECT id INTO NEW."policy_period_id" FROM "PolicyPeriod"
    WHERE "status" = 'ACTIVE' AND ("company_id" = NEW."company_id" OR "company_id" IS NULL)
    ORDER BY ("company_id" IS NULL) ASC
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
