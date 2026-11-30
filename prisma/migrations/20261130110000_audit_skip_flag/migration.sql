-- يسمح للعمليات الجماعية الموثقة بسجل واحد بتخطي سجل كل صف.
CREATE OR REPLACE FUNCTION audit_row_change() RETURNS trigger AS $$
DECLARE
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  col text;
  changes jsonb := '{}'::jsonb;
  actor text := COALESCE(NULLIF(current_setting('waad.actor', true), ''), 'database');
  company text := NULL;
BEGIN
  -- عملية جماعية مسجّلة بسجل واحد شامل (مثل فتح وثيقة جديدة) تتخطى سجل كل صف.
  IF current_setting('waad.skip_row_audit', true) = '1' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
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
