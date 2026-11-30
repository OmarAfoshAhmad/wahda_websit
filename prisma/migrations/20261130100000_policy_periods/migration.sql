-- الوثائق (فترات التأمين): وثيقة واحدة لكل الشركات، نشطة واحدة فقط، والسابقة أرشيف للقراءة والبحث.
CREATE TYPE "PolicyPeriodStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "PolicyPeriod" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" "PolicyPeriodStatus" NOT NULL DEFAULT 'ACTIVE',
    "late_until" DATE,
    "opened_by" TEXT,
    "archived_at" TIMESTAMP(3),
    "archived_by" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PolicyPeriod_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PolicyPeriod_status_idx" ON "PolicyPeriod"("status");
-- وثيقة نشطة واحدة فقط في أي وقت
CREATE UNIQUE INDEX "PolicyPeriod_single_active" ON "PolicyPeriod"("status") WHERE "status" = 'ACTIVE';

CREATE TABLE "BeneficiaryPeriodSnapshot" (
    "id" TEXT NOT NULL,
    "policy_period_id" TEXT NOT NULL,
    "beneficiary_id" TEXT NOT NULL,
    "company_id" TEXT,
    "card_number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "total_balance" DECIMAL(12,2) NOT NULL,
    "remaining_balance" DECIMAL(12,2) NOT NULL,
    "spent" DECIMAL(12,2) NOT NULL,
    "service_usage" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BeneficiaryPeriodSnapshot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BeneficiaryPeriodSnapshot_policy_period_id_beneficiary_id_key" ON "BeneficiaryPeriodSnapshot"("policy_period_id", "beneficiary_id");
CREATE INDEX "BeneficiaryPeriodSnapshot_policy_period_id_card_number_idx" ON "BeneficiaryPeriodSnapshot"("policy_period_id", "card_number");
CREATE INDEX "BeneficiaryPeriodSnapshot_policy_period_id_company_id_idx" ON "BeneficiaryPeriodSnapshot"("policy_period_id", "company_id");
ALTER TABLE "BeneficiaryPeriodSnapshot" ADD CONSTRAINT "BeneficiaryPeriodSnapshot_policy_period_id_fkey" FOREIGN KEY ("policy_period_id") REFERENCES "PolicyPeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Transaction" ADD COLUMN "policy_period_id" TEXT;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_policy_period_id_fkey" FOREIGN KEY ("policy_period_id") REFERENCES "PolicyPeriod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- الوثيقة الأولى: كل البيانات الحالية. تبدأ من أقدم حركة وتنتهي آخر السنة الحالية (يعدّلها المسؤول لاحقًا).
INSERT INTO "PolicyPeriod" ("id", "name", "starts_on", "ends_on", "status", "opened_by", "notes")
SELECT 'period_initial', 'الوثيقة الأولى',
       COALESCE((SELECT MIN((created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Tripoli')::date) FROM "Transaction"), CURRENT_DATE),
       make_date(EXTRACT(YEAR FROM CURRENT_DATE)::int, 12, 31),
       'ACTIVE', 'migration', 'أُنشئت تلقائيًا لكل البيانات الموجودة قبل نظام الوثائق';

UPDATE "Transaction" SET "policy_period_id" = 'period_initial' WHERE "policy_period_id" IS NULL;
CREATE INDEX "Transaction_policy_period_id_beneficiary_id_idx" ON "Transaction"("policy_period_id", "beneficiary_id");

-- كل حركة جديدة تُنسب تلقائيًا للوثيقة النشطة (من أي مسار في المنظومة، دون تعديل كل مسارات الخصم).
CREATE OR REPLACE FUNCTION transaction_assign_policy_period() RETURNS trigger AS $$
BEGIN
  IF NEW."policy_period_id" IS NULL THEN
    SELECT id INTO NEW."policy_period_id" FROM "PolicyPeriod" WHERE "status" = 'ACTIVE' LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS transaction_assign_policy_period ON "Transaction";
CREATE TRIGGER transaction_assign_policy_period BEFORE INSERT ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION transaction_assign_policy_period();
