ALTER TABLE "Beneficiary" ADD COLUMN "suspended_at" TIMESTAMP(3),
  ADD COLUMN "suspended_reason" TEXT,
  ADD COLUMN "suspended_by" TEXT;
