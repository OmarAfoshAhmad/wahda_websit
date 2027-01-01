CREATE TABLE "PolicyPeriodExtension" (
  "id" TEXT NOT NULL,
  "policy_period_id" TEXT NOT NULL,
  "old_ends_on" DATE NOT NULL,
  "new_ends_on" DATE NOT NULL,
  "reason" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PolicyPeriodExtension_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PolicyPeriodExtension_policy_period_id_created_at_idx" ON "PolicyPeriodExtension"("policy_period_id", "created_at");
ALTER TABLE "PolicyPeriodExtension" ADD CONSTRAINT "PolicyPeriodExtension_policy_period_id_fkey" FOREIGN KEY ("policy_period_id") REFERENCES "PolicyPeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;
