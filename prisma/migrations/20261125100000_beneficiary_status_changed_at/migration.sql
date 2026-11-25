-- تاريخ آخر تغيير لحالة المستفيد (نشط/موقوف/مكتمل)، يُحدَّث بمشغّل في القاعدة فيلتقط كل المسارات.
ALTER TABLE "Beneficiary" ADD COLUMN "status_changed_at" TIMESTAMP(3);

CREATE OR REPLACE FUNCTION beneficiary_status_changed_at() RETURNS trigger AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    NEW."status_changed_at" := NOW();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS beneficiary_status_changed_at ON "Beneficiary";
CREATE TRIGGER beneficiary_status_changed_at
  BEFORE UPDATE OF "status" ON "Beneficiary"
  FOR EACH ROW EXECUTE FUNCTION beneficiary_status_changed_at();
