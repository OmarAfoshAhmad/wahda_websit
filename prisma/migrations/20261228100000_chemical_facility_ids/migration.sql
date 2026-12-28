ALTER TABLE "PharmacyPolicyConfig" ADD COLUMN "chemical_facility_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
