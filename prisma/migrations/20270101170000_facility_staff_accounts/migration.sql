ALTER TABLE "Facility" ADD COLUMN "parent_facility_id" TEXT;
ALTER TABLE "Facility" ADD CONSTRAINT "Facility_parent_facility_id_fkey" FOREIGN KEY ("parent_facility_id") REFERENCES "Facility"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Facility_parent_facility_id_deleted_at_idx" ON "Facility"("parent_facility_id", "deleted_at");
