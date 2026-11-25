-- شبكة أمان لسجل المراقبة: كل تعديل أو حذف للبيانات الحساسة يُسجَّل من داخل القاعدة نفسها،
-- مهما كان مصدره (المنظومة، أداة صيانة، استيراد، أو تعديل مباشر على القاعدة).
-- يُسجَّل فقط ما تغيّر فعلًا (القيمة قبل وبعد) في الأعمدة المراقبة. المستخدم من waad.actor إن ضُبط، وإلا "database".

CREATE OR REPLACE FUNCTION audit_row_change() RETURNS trigger AS $$
DECLARE
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  col text;
  changes jsonb := '{}'::jsonb;
  actor text := COALESCE(NULLIF(current_setting('waad.actor', true), ''), 'database');
  company text := NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    FOREACH col IN ARRAY TG_ARGV LOOP
      IF (old_row -> col) IS DISTINCT FROM (new_row -> col) THEN
        IF col = 'password_hash' THEN
          changes := changes || jsonb_build_object(col, jsonb_build_object('changed', true));
        ELSE
          changes := changes || jsonb_build_object(col, jsonb_build_object('before', old_row -> col, 'after', new_row -> col));
        END IF;
      END IF;
    END LOOP;
    IF changes = '{}'::jsonb THEN
      RETURN NEW;
    END IF;
  ELSE
    changes := old_row - 'password_hash' - 'pin_hash';
  END IF;

  IF old_row ? 'company_id' THEN company := old_row ->> 'company_id'; END IF;
  IF TG_TABLE_NAME = 'InsuranceCompany' THEN company := old_row ->> 'id'; END IF;

  INSERT INTO "AuditLog" (id, "user", action, metadata, created_at, company_id)
  VALUES (
    'db_' || replace(gen_random_uuid()::text, '-', ''),
    actor,
    'DB_' || upper(TG_TABLE_NAME) || '_' || TG_OP,
    jsonb_build_object('source', 'database_trigger', 'table', TG_TABLE_NAME, 'record_id', old_row ->> 'id',
                       'card_number', old_row ->> 'card_number', 'name', old_row ->> 'name',
                       CASE WHEN TG_OP = 'DELETE' THEN 'deleted_row' ELSE 'changes' END, changes),
    NOW(),
    CASE WHEN company IS NOT NULL AND EXISTS (SELECT 1 FROM "InsuranceCompany" c WHERE c.id = company) THEN company ELSE NULL END
  );
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

-- المستفيدون (remaining_balance غير مراقب: يتغير مع كل خصم وتسجّله حركاته)
DROP TRIGGER IF EXISTS audit_beneficiary_update ON "Beneficiary";
CREATE TRIGGER audit_beneficiary_update AFTER UPDATE ON "Beneficiary" FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('name', 'card_number', 'status', 'total_balance', 'company_id', 'deleted_at', 'chemical_enabled', 'phone_number', 'birth_date', 'custom_ceilings');
DROP TRIGGER IF EXISTS audit_beneficiary_delete ON "Beneficiary";
CREATE TRIGGER audit_beneficiary_delete AFTER DELETE ON "Beneficiary" FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- الحركات المالية: التعديل والإلغاء والحذف (الإضافة تسجّلها المنظومة مع كل خصم)
DROP TRIGGER IF EXISTS audit_transaction_update ON "Transaction";
CREATE TRIGGER audit_transaction_update AFTER UPDATE ON "Transaction" FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('amount', 'type', 'is_cancelled', 'facility_id', 'beneficiary_id', 'company_id', 'created_at', 'service_category');
DROP TRIGGER IF EXISTS audit_transaction_delete ON "Transaction";
CREATE TRIGGER audit_transaction_delete AFTER DELETE ON "Transaction" FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- الشركات وسياساتها
DROP TRIGGER IF EXISTS audit_company_update ON "InsuranceCompany";
CREATE TRIGGER audit_company_update AFTER UPDATE ON "InsuranceCompany" FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('name', 'code', 'card_pattern', 'is_active', 'deleted_at', 'dental_ceiling', 'dental_coverage', 'general_ceiling', 'general_coverage', 'medicine_ceiling', 'medicine_coverage', 'dental_settings');
DROP TRIGGER IF EXISTS audit_company_delete ON "InsuranceCompany";
CREATE TRIGGER audit_company_delete BEFORE DELETE ON "InsuranceCompany" FOR EACH ROW EXECUTE FUNCTION audit_row_change();

DROP TRIGGER IF EXISTS audit_policy_update ON "ServicePolicy";
CREATE TRIGGER audit_policy_update AFTER UPDATE ON "ServicePolicy" FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('ceiling_amount', 'coverage_percent', 'frequency_months', 'is_active');
DROP TRIGGER IF EXISTS audit_policy_delete ON "ServicePolicy";
CREATE TRIGGER audit_policy_delete AFTER DELETE ON "ServicePolicy" FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- الحسابات والمرافق: الصلاحيات والأدوار وكلمة المرور (بدون قيمتها) والحذف
DROP TRIGGER IF EXISTS audit_facility_update ON "Facility";
CREATE TRIGGER audit_facility_update AFTER UPDATE ON "Facility" FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('name', 'username', 'password_hash', 'is_admin', 'is_manager', 'is_employee', 'role', 'role_v2', 'manager_permissions', 'facility_type', 'deleted_at');
DROP TRIGGER IF EXISTS audit_facility_delete ON "Facility";
CREATE TRIGGER audit_facility_delete AFTER DELETE ON "Facility" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
