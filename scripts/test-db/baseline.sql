-- قاعدة أساس لقواعد الاختبار فقط (لا تُستعمل على الإنتاج). مولَّدة من قاعدة مطبّق عليها الـmigrations حتى 20261214120000،
-- لأن الـmigrations القديمة لا تعمل بالترتيب على قاعدة فارغة. ما بعدها يُطبَّق بـ prisma migrate deploy (انظر scripts/create-test-db.js).
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.4
-- Dumped by pg_dump version 18.4

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: AccountRole; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AccountRole" AS ENUM (
    'SUPER_ADMIN',
    'COMPANY_ADMIN',
    'MANAGER',
    'EMPLOYEE',
    'FACILITY'
);


--
-- Name: BeneficiaryStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BeneficiaryStatus" AS ENUM (
    'ACTIVE',
    'FINISHED',
    'SUSPENDED'
);


--
-- Name: CardNumberingStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CardNumberingStatus" AS ENUM (
    'READY',
    'MIGRATED',
    'DUPLICATE',
    'DUPLICATE_FILE',
    'DUPLICATE_SYSTEM',
    'ERROR'
);


--
-- Name: ClaimStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ClaimStatus" AS ENUM (
    'APPROVED',
    'PARTIAL',
    'REJECTED'
);


--
-- Name: ImportJobStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ImportJobStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'FAILED',
    'ROLLED_BACK'
);


--
-- Name: MedicineCategory; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MedicineCategory" AS ENUM (
    'ROUTINE',
    'CHRONIC',
    'CHEMICAL'
);


--
-- Name: PharmacyAttachmentKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyAttachmentKind" AS ENUM (
    'INSURANCE_CARD',
    'PRESCRIPTION'
);


--
-- Name: PharmacyChatSender; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyChatSender" AS ENUM (
    'BENEFICIARY',
    'FACILITY'
);


--
-- Name: PharmacyDispenseStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyDispenseStatus" AS ENUM (
    'COMPLETED',
    'CANCELLED'
);


--
-- Name: PharmacyFulfillment; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyFulfillment" AS ENUM (
    'PICKUP',
    'DELIVERY'
);


--
-- Name: PharmacyOrderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyOrderStatus" AS ENUM (
    'PENDING',
    'AVAILABLE',
    'CONFIRMED',
    'OUT_FOR_DELIVERY',
    'COMPLETED',
    'REJECTED',
    'CANCELLED'
);


--
-- Name: PharmacyPrescriptionItemStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyPrescriptionItemStatus" AS ENUM (
    'AVAILABLE',
    'RESERVED',
    'DISPENSED'
);


--
-- Name: PharmacyPrescriptionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PharmacyPrescriptionStatus" AS ENUM (
    'OPEN',
    'COMPLETED',
    'CANCELLED'
);


--
-- Name: PolicyPeriodStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PolicyPeriodStatus" AS ENUM (
    'ACTIVE',
    'ARCHIVED'
);


--
-- Name: RestoreJobStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RestoreJobStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'FAILED'
);


--
-- Name: TransactionType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TransactionType" AS ENUM (
    'MEDICINE',
    'SUPPLIES',
    'CANCELLATION',
    'IMPORT',
    'SETTLEMENT',
    'DENTAL',
    'OPTICS',
    'GENERAL',
    'PHYSIOTHERAPY',
    'EQUESTRIAN',
    'PHARMACY'
);


--
-- Name: audit_row_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.audit_row_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: beneficiary_status_changed_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.beneficiary_status_changed_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    NEW."status_changed_at" := NOW();
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: transaction_assign_policy_period(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.transaction_assign_policy_period() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."policy_period_id" IS NULL THEN
    SELECT id INTO NEW."policy_period_id" FROM "PolicyPeriod"
    WHERE "status" = 'ACTIVE' AND ("company_id" = NEW."company_id" OR "company_id" IS NULL)
    ORDER BY ("company_id" IS NULL) ASC
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: AccountCompanyAccess; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AccountCompanyAccess" (
    id text NOT NULL,
    account_id text NOT NULL,
    company_id text NOT NULL,
    created_by_id text,
    permissions jsonb,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AccountServiceAccess; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AccountServiceAccess" (
    id text NOT NULL,
    account_id text NOT NULL,
    service_type_id text NOT NULL,
    created_by_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AuditLog" (
    id text NOT NULL,
    "user" text NOT NULL,
    action text NOT NULL,
    metadata jsonb,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    facility_id text,
    ip_address text,
    company_id text
);


--
-- Name: Beneficiary; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Beneficiary" (
    id text NOT NULL,
    card_number text NOT NULL,
    name text NOT NULL,
    total_balance numeric(12,2) DEFAULT 600 NOT NULL,
    remaining_balance numeric(12,2) DEFAULT 600 NOT NULL,
    status public."BeneficiaryStatus" DEFAULT 'ACTIVE'::public."BeneficiaryStatus" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    birth_date timestamp(3) without time zone,
    deleted_at timestamp(3) without time zone,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp(3) without time zone,
    pin_hash text,
    completed_via text,
    is_legacy_card boolean DEFAULT false NOT NULL,
    city text,
    batch_number text,
    birth_date_synced_from_truth boolean DEFAULT false NOT NULL,
    company_id text,
    phone_number text,
    custom_ceilings jsonb,
    chemical_enabled boolean DEFAULT false NOT NULL,
    status_changed_at timestamp(3) without time zone
);


--
-- Name: BeneficiaryChronicDrug; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BeneficiaryChronicDrug" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    drug_id text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    notes text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    imported_last_dispensed_at timestamp(3) without time zone,
    unlocked_at timestamp(3) without time zone,
    imported_last_facility text
);


--
-- Name: BeneficiaryPeriodSnapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BeneficiaryPeriodSnapshot" (
    id text NOT NULL,
    policy_period_id text NOT NULL,
    beneficiary_id text NOT NULL,
    company_id text,
    card_number text NOT NULL,
    name text NOT NULL,
    status text NOT NULL,
    total_balance numeric(12,2) NOT NULL,
    remaining_balance numeric(12,2) NOT NULL,
    spent numeric(12,2) NOT NULL,
    service_usage jsonb,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    completed_via text
);


--
-- Name: BeneficiaryPushSubscription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BeneficiaryPushSubscription" (
    id text NOT NULL,
    account_id text NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: CardNumberingArchive; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CardNumberingArchive" (
    id text NOT NULL,
    name text NOT NULL,
    employee_number text NOT NULL,
    relationship text,
    birth_date timestamp(3) without time zone,
    card_number text NOT NULL,
    status public."CardNumberingStatus" DEFAULT 'READY'::public."CardNumberingStatus" NOT NULL,
    error_message text,
    field3 text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    migrated_at timestamp(3) without time zone,
    deleted_at timestamp(3) without time zone,
    source_file text,
    city text,
    batch_number text,
    match_percentage double precision,
    mismatch_reasons text,
    original_city text,
    original_date text,
    phone_number text,
    beneficiary_status text
);


--
-- Name: Claim; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Claim" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    company_id text,
    service_type text NOT NULL,
    wallet_type text NOT NULL,
    requested_amount numeric(12,2) NOT NULL,
    approved_amount numeric(12,2) NOT NULL,
    status public."ClaimStatus" DEFAULT 'APPROVED'::public."ClaimStatus" NOT NULL,
    transaction_id text,
    idempotency_key text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: ClaimAuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ClaimAuditLog" (
    id text NOT NULL,
    claim_id text NOT NULL,
    action text NOT NULL,
    wallet_type text,
    limit_annual numeric(12,2),
    consumed_before numeric(12,2),
    consumed_after numeric(12,2),
    requested numeric(12,2),
    approved numeric(12,2),
    remaining numeric(12,2),
    notes text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: DrugCatalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DrugCatalog" (
    id text NOT NULL,
    name text NOT NULL,
    normalized_name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: EquestrianPolicyConfig; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."EquestrianPolicyConfig" (
    id text NOT NULL,
    service_policy_id text NOT NULL,
    emergency_ceiling numeric(12,2) DEFAULT 3000 NOT NULL,
    inpatient_surgery_ceiling numeric(12,2) DEFAULT 7000 NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: Facility; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Facility" (
    id text NOT NULL,
    name text NOT NULL,
    username text NOT NULL,
    password_hash text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    deleted_at timestamp(3) without time zone,
    must_change_password boolean DEFAULT false NOT NULL,
    is_manager boolean DEFAULT false NOT NULL,
    manager_permissions jsonb,
    is_employee boolean DEFAULT false NOT NULL,
    facility_type text,
    role text DEFAULT 'FACILITY'::text NOT NULL,
    role_v2 public."AccountRole",
    parent_manager_id text,
    created_by_id text
);


--
-- Name: FacilityPushSubscription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."FacilityPushSubscription" (
    id text NOT NULL,
    facility_id text NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: FacilityServiceCapability; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."FacilityServiceCapability" (
    id text NOT NULL,
    facility_id text NOT NULL,
    service_type_id text NOT NULL,
    created_by_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: FamilyImportArchive; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."FamilyImportArchive" (
    family_base_card text NOT NULL,
    family_count_from_file integer,
    total_balance_from_file numeric(12,2),
    used_balance_from_file numeric(12,2),
    source_row_number integer,
    imported_by text NOT NULL,
    last_imported_at timestamp(3) without time zone NOT NULL,
    created_at timestamp(3) without time zone DEFAULT now() NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    source_file_name text,
    id text NOT NULL,
    company_id text NOT NULL
);


--
-- Name: ImportJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ImportJob" (
    id text NOT NULL,
    created_by text NOT NULL,
    status public."ImportJobStatus" DEFAULT 'PENDING'::public."ImportJobStatus" NOT NULL,
    payload jsonb NOT NULL,
    total_rows integer DEFAULT 0 NOT NULL,
    processed_rows integer DEFAULT 0 NOT NULL,
    inserted_rows integer DEFAULT 0 NOT NULL,
    duplicate_rows integer DEFAULT 0 NOT NULL,
    failed_rows integer DEFAULT 0 NOT NULL,
    error_message text,
    started_at timestamp(3) without time zone,
    completed_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    skipped_rows_report jsonb,
    options jsonb,
    rollback_data jsonb,
    company_id text
);


--
-- Name: InsuranceCompany; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."InsuranceCompany" (
    id text NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    logo text,
    card_pattern text,
    service_type_mappings jsonb,
    is_active boolean DEFAULT true NOT NULL,
    deleted_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    dental_ceiling numeric(12,2),
    dental_coverage numeric(5,2) DEFAULT 100.00 NOT NULL,
    general_ceiling numeric(12,2),
    general_coverage numeric(5,2) DEFAULT 80.00 NOT NULL,
    medicine_ceiling numeric(12,2),
    medicine_coverage numeric(5,2) DEFAULT 80.00 NOT NULL,
    dental_settings jsonb,
    service_aliases jsonb,
    pharmacy_visible_to_facilities boolean DEFAULT true NOT NULL
);


--
-- Name: Notification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Notification" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    amount numeric(12,2),
    is_read boolean DEFAULT false NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OtpCode; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OtpCode" (
    id text NOT NULL,
    phone_number text NOT NULL,
    code text NOT NULL,
    expires_at timestamp(3) without time zone NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_used boolean DEFAULT false NOT NULL
);


--
-- Name: PharmacyDispense; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyDispense" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    company_id text NOT NULL,
    facility_id text NOT NULL,
    medicine_category public."MedicineCategory" NOT NULL,
    item_count integer NOT NULL,
    gross_total numeric(12,2) NOT NULL,
    company_total numeric(12,2) NOT NULL,
    patient_total numeric(12,2) NOT NULL,
    transaction_id text NOT NULL,
    idempotency_key text NOT NULL,
    status public."PharmacyDispenseStatus" DEFAULT 'COMPLETED'::public."PharmacyDispenseStatus" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    cancelled_at timestamp(3) without time zone,
    cancellation_reason text,
    prescription_id text
);


--
-- Name: PharmacyDispenseAttachment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyDispenseAttachment" (
    id text NOT NULL,
    dispense_id text,
    uploaded_by_id text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    file_size integer NOT NULL,
    storage_path text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    prescription_id text,
    kind public."PharmacyAttachmentKind"
);


--
-- Name: PharmacyDispenseItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyDispenseItem" (
    id text NOT NULL,
    dispense_id text NOT NULL,
    sequence integer NOT NULL,
    drug_id text,
    price numeric(12,2) NOT NULL,
    coverage_percent numeric(5,2) NOT NULL,
    company_share numeric(12,2) NOT NULL,
    patient_share numeric(12,2) NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    prescription_id text,
    prescription_item_id text
);


--
-- Name: PharmacyOrder; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyOrder" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    facility_id text NOT NULL,
    company_id text NOT NULL,
    medicine_category public."MedicineCategory" NOT NULL,
    fulfillment public."PharmacyFulfillment" NOT NULL,
    status public."PharmacyOrderStatus" DEFAULT 'PENDING'::public."PharmacyOrderStatus" NOT NULL,
    delivery_fee numeric(10,2),
    delivery_distance_km double precision,
    delivery_latitude double precision,
    delivery_longitude double precision,
    delivery_address text,
    chronic_drug_ids jsonb,
    note text,
    prescription_id text,
    status_changed_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: PharmacyOrderMessage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyOrderMessage" (
    id text NOT NULL,
    order_id text NOT NULL,
    sender public."PharmacyChatSender" NOT NULL,
    body text,
    attachment_kind public."PharmacyAttachmentKind",
    file_name text,
    mime_type text,
    storage_path text,
    read_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    latitude double precision,
    longitude double precision
);


--
-- Name: PharmacyPolicyConfig; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyPolicyConfig" (
    id text NOT NULL,
    service_policy_id text NOT NULL,
    routine_enabled boolean DEFAULT true NOT NULL,
    chronic_enabled boolean DEFAULT true NOT NULL,
    chemical_enabled boolean DEFAULT false NOT NULL,
    chemical_attachment_required boolean DEFAULT true NOT NULL,
    max_attachments integer DEFAULT 2 NOT NULL,
    sequence_pricing_rules jsonb,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    routine_ceiling numeric(12,2),
    chronic_ceiling numeric(12,2),
    chemical_ceiling numeric(12,2),
    routine_coverage_percent numeric(5,2),
    routine_frequency_months integer,
    chronic_coverage_percent numeric(5,2),
    chronic_frequency_months integer,
    chemical_coverage_percent numeric(5,2),
    chemical_frequency_months integer,
    default_prescription_limit integer,
    routine_prescription_limit integer,
    chronic_prescription_limit integer,
    chemical_prescription_limit integer,
    routine_daily_limit integer DEFAULT 2 NOT NULL,
    chemical_daily_limit integer DEFAULT 2 NOT NULL,
    chronic_interval_days integer DEFAULT 28 NOT NULL,
    policy_year_start_month integer DEFAULT 1 NOT NULL,
    CONSTRAINT "PharmacyPolicyConfig_chemical_coverage_check" CHECK (((chemical_coverage_percent IS NULL) OR ((chemical_coverage_percent >= (0)::numeric) AND (chemical_coverage_percent <= (100)::numeric)))),
    CONSTRAINT "PharmacyPolicyConfig_chemical_frequency_check" CHECK (((chemical_frequency_months IS NULL) OR ((chemical_frequency_months >= 1) AND (chemical_frequency_months <= 12)))),
    CONSTRAINT "PharmacyPolicyConfig_chemical_prescription_limit_check" CHECK (((chemical_prescription_limit IS NULL) OR (chemical_prescription_limit > 0))),
    CONSTRAINT "PharmacyPolicyConfig_chronic_coverage_check" CHECK (((chronic_coverage_percent IS NULL) OR ((chronic_coverage_percent >= (0)::numeric) AND (chronic_coverage_percent <= (100)::numeric)))),
    CONSTRAINT "PharmacyPolicyConfig_chronic_frequency_check" CHECK (((chronic_frequency_months IS NULL) OR ((chronic_frequency_months >= 1) AND (chronic_frequency_months <= 12)))),
    CONSTRAINT "PharmacyPolicyConfig_chronic_prescription_limit_check" CHECK (((chronic_prescription_limit IS NULL) OR (chronic_prescription_limit > 0))),
    CONSTRAINT "PharmacyPolicyConfig_default_prescription_limit_check" CHECK (((default_prescription_limit IS NULL) OR (default_prescription_limit > 0))),
    CONSTRAINT "PharmacyPolicyConfig_routine_coverage_check" CHECK (((routine_coverage_percent IS NULL) OR ((routine_coverage_percent >= (0)::numeric) AND (routine_coverage_percent <= (100)::numeric)))),
    CONSTRAINT "PharmacyPolicyConfig_routine_frequency_check" CHECK (((routine_frequency_months IS NULL) OR ((routine_frequency_months >= 1) AND (routine_frequency_months <= 12)))),
    CONSTRAINT "PharmacyPolicyConfig_routine_prescription_limit_check" CHECK (((routine_prescription_limit IS NULL) OR (routine_prescription_limit > 0)))
);


--
-- Name: PharmacyPrescription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyPrescription" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    company_id text NOT NULL,
    created_by_facility_id text NOT NULL,
    medicine_category public."MedicineCategory" NOT NULL,
    prescription_number integer NOT NULL,
    total_item_count integer NOT NULL,
    status public."PharmacyPrescriptionStatus" DEFAULT 'OPEN'::public."PharmacyPrescriptionStatus" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    completed_at timestamp(3) without time zone
);


--
-- Name: PharmacyPrescriptionItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyPrescriptionItem" (
    id text NOT NULL,
    prescription_id text NOT NULL,
    sequence integer NOT NULL,
    status public."PharmacyPrescriptionItemStatus" DEFAULT 'AVAILABLE'::public."PharmacyPrescriptionItemStatus" NOT NULL,
    reserved_by_facility_id text,
    reserved_at timestamp(3) without time zone,
    reservation_expires_at timestamp(3) without time zone,
    dispensed_by_facility_id text,
    dispensed_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: PharmacyProfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PharmacyProfile" (
    id text NOT NULL,
    facility_id text NOT NULL,
    accepts_orders boolean DEFAULT false NOT NULL,
    address text,
    city text,
    phone text,
    latitude double precision,
    longitude double precision,
    opens_at text,
    closes_at text,
    delivery_enabled boolean DEFAULT false NOT NULL,
    delivery_base_fee numeric(10,2) DEFAULT 0 NOT NULL,
    delivery_per_km numeric(10,2) DEFAULT 0 NOT NULL,
    delivery_max_km numeric(6,2),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: PolicyPeriod; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PolicyPeriod" (
    id text NOT NULL,
    name text NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    status public."PolicyPeriodStatus" DEFAULT 'ACTIVE'::public."PolicyPeriodStatus" NOT NULL,
    late_until date,
    opened_by text,
    archived_at timestamp(3) without time zone,
    archived_by text,
    notes text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    company_id text
);


--
-- Name: RestoreJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RestoreJob" (
    id text NOT NULL,
    created_by text NOT NULL,
    status public."RestoreJobStatus" DEFAULT 'PENDING'::public."RestoreJobStatus" NOT NULL,
    encrypted_payload bytea NOT NULL,
    total_steps integer DEFAULT 0 NOT NULL,
    completed_steps integer DEFAULT 0 NOT NULL,
    current_phase text,
    added_facilities integer DEFAULT 0 NOT NULL,
    updated_facilities integer DEFAULT 0 NOT NULL,
    added_beneficiaries integer DEFAULT 0 NOT NULL,
    updated_beneficiaries integer DEFAULT 0 NOT NULL,
    added_transactions integer DEFAULT 0 NOT NULL,
    skipped_transactions integer DEFAULT 0 NOT NULL,
    added_audit_logs integer DEFAULT 0 NOT NULL,
    added_notifications integer DEFAULT 0 NOT NULL,
    skipped_notifications integer DEFAULT 0 NOT NULL,
    error_message text,
    started_at timestamp(3) without time zone,
    completed_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    added_admins integer DEFAULT 0 NOT NULL,
    updated_admins integer DEFAULT 0 NOT NULL,
    removed_beneficiaries integer DEFAULT 0 NOT NULL,
    company_id text
);


--
-- Name: ServicePolicy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ServicePolicy" (
    id text NOT NULL,
    company_id text NOT NULL,
    service_type_id text NOT NULL,
    ceiling_amount numeric(12,2),
    coverage_percent numeric(5,2) NOT NULL,
    frequency_months integer,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: ServiceType; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ServiceType" (
    id text NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);


--
-- Name: ServiceTypeMapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ServiceTypeMapping" (
    id text NOT NULL,
    company_id text NOT NULL,
    service_type text NOT NULL,
    mapped_to text NOT NULL
);


--
-- Name: SystemSetting; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SystemSetting" (
    key text NOT NULL,
    value text NOT NULL,
    description text,
    updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Transaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Transaction" (
    id text NOT NULL,
    beneficiary_id text NOT NULL,
    facility_id text NOT NULL,
    amount numeric(12,2) NOT NULL,
    type public."TransactionType" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_cancelled boolean DEFAULT false NOT NULL,
    original_transaction_id text,
    idempotency_key text,
    actual_company_share numeric(12,2),
    actual_patient_share numeric(12,2),
    calc_metadata jsonb,
    ceiling_consumed numeric(12,2),
    company_id text,
    consumed_after numeric(12,2),
    consumed_before numeric(12,2),
    original_company_share numeric(12,2),
    original_patient_share numeric(12,2),
    policy_snapshot jsonb,
    remaining_ceiling_after numeric(12,2),
    remaining_ceiling_before numeric(12,2),
    service_category text,
    service_type_id text,
    policy_period_id text
);


--
-- Name: _prisma_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public._prisma_migrations (
    id character varying(36) NOT NULL,
    checksum character varying(64) NOT NULL,
    finished_at timestamp with time zone,
    migration_name character varying(255) NOT NULL,
    logs text,
    rolled_back_at timestamp with time zone,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_steps_count integer DEFAULT 0 NOT NULL
);


--
-- Name: AccountCompanyAccess AccountCompanyAccess_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountCompanyAccess"
    ADD CONSTRAINT "AccountCompanyAccess_pkey" PRIMARY KEY (id);


--
-- Name: AccountServiceAccess AccountServiceAccess_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountServiceAccess"
    ADD CONSTRAINT "AccountServiceAccess_pkey" PRIMARY KEY (id);


--
-- Name: AuditLog AuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AuditLog"
    ADD CONSTRAINT "AuditLog_pkey" PRIMARY KEY (id);


--
-- Name: BeneficiaryChronicDrug BeneficiaryChronicDrug_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BeneficiaryChronicDrug"
    ADD CONSTRAINT "BeneficiaryChronicDrug_pkey" PRIMARY KEY (id);


--
-- Name: BeneficiaryPeriodSnapshot BeneficiaryPeriodSnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BeneficiaryPeriodSnapshot"
    ADD CONSTRAINT "BeneficiaryPeriodSnapshot_pkey" PRIMARY KEY (id);


--
-- Name: BeneficiaryPushSubscription BeneficiaryPushSubscription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BeneficiaryPushSubscription"
    ADD CONSTRAINT "BeneficiaryPushSubscription_pkey" PRIMARY KEY (id);


--
-- Name: Beneficiary Beneficiary_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Beneficiary"
    ADD CONSTRAINT "Beneficiary_pkey" PRIMARY KEY (id);


--
-- Name: CardNumberingArchive CardNumberingArchive_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CardNumberingArchive"
    ADD CONSTRAINT "CardNumberingArchive_pkey" PRIMARY KEY (id);


--
-- Name: ClaimAuditLog ClaimAuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ClaimAuditLog"
    ADD CONSTRAINT "ClaimAuditLog_pkey" PRIMARY KEY (id);


--
-- Name: Claim Claim_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Claim"
    ADD CONSTRAINT "Claim_pkey" PRIMARY KEY (id);


--
-- Name: DrugCatalog DrugCatalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DrugCatalog"
    ADD CONSTRAINT "DrugCatalog_pkey" PRIMARY KEY (id);


--
-- Name: EquestrianPolicyConfig EquestrianPolicyConfig_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EquestrianPolicyConfig"
    ADD CONSTRAINT "EquestrianPolicyConfig_pkey" PRIMARY KEY (id);


--
-- Name: FacilityPushSubscription FacilityPushSubscription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FacilityPushSubscription"
    ADD CONSTRAINT "FacilityPushSubscription_pkey" PRIMARY KEY (id);


--
-- Name: FacilityServiceCapability FacilityServiceCapability_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FacilityServiceCapability"
    ADD CONSTRAINT "FacilityServiceCapability_pkey" PRIMARY KEY (id);


--
-- Name: Facility Facility_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Facility"
    ADD CONSTRAINT "Facility_pkey" PRIMARY KEY (id);


--
-- Name: FamilyImportArchive FamilyImportArchive_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FamilyImportArchive"
    ADD CONSTRAINT "FamilyImportArchive_pkey" PRIMARY KEY (id);


--
-- Name: ImportJob ImportJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ImportJob"
    ADD CONSTRAINT "ImportJob_pkey" PRIMARY KEY (id);


--
-- Name: InsuranceCompany InsuranceCompany_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InsuranceCompany"
    ADD CONSTRAINT "InsuranceCompany_pkey" PRIMARY KEY (id);


--
-- Name: Notification Notification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Notification"
    ADD CONSTRAINT "Notification_pkey" PRIMARY KEY (id);


--
-- Name: OtpCode OtpCode_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OtpCode"
    ADD CONSTRAINT "OtpCode_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyDispenseAttachment PharmacyDispenseAttachment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseAttachment"
    ADD CONSTRAINT "PharmacyDispenseAttachment_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyDispenseItem PharmacyDispenseItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseItem"
    ADD CONSTRAINT "PharmacyDispenseItem_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyDispense PharmacyDispense_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispense"
    ADD CONSTRAINT "PharmacyDispense_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyOrderMessage PharmacyOrderMessage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyOrderMessage"
    ADD CONSTRAINT "PharmacyOrderMessage_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyOrder PharmacyOrder_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyOrder"
    ADD CONSTRAINT "PharmacyOrder_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyPolicyConfig PharmacyPolicyConfig_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPolicyConfig"
    ADD CONSTRAINT "PharmacyPolicyConfig_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyPrescriptionItem PharmacyPrescriptionItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescriptionItem"
    ADD CONSTRAINT "PharmacyPrescriptionItem_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyPrescription PharmacyPrescription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescription"
    ADD CONSTRAINT "PharmacyPrescription_pkey" PRIMARY KEY (id);


--
-- Name: PharmacyProfile PharmacyProfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyProfile"
    ADD CONSTRAINT "PharmacyProfile_pkey" PRIMARY KEY (id);


--
-- Name: PolicyPeriod PolicyPeriod_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PolicyPeriod"
    ADD CONSTRAINT "PolicyPeriod_pkey" PRIMARY KEY (id);


--
-- Name: RestoreJob RestoreJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RestoreJob"
    ADD CONSTRAINT "RestoreJob_pkey" PRIMARY KEY (id);


--
-- Name: ServicePolicy ServicePolicy_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ServicePolicy"
    ADD CONSTRAINT "ServicePolicy_pkey" PRIMARY KEY (id);


--
-- Name: ServiceTypeMapping ServiceTypeMapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ServiceTypeMapping"
    ADD CONSTRAINT "ServiceTypeMapping_pkey" PRIMARY KEY (id);


--
-- Name: ServiceType ServiceType_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ServiceType"
    ADD CONSTRAINT "ServiceType_pkey" PRIMARY KEY (id);


--
-- Name: SystemSetting SystemSetting_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SystemSetting"
    ADD CONSTRAINT "SystemSetting_pkey" PRIMARY KEY (key);


--
-- Name: Transaction Transaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_pkey" PRIMARY KEY (id);


--
-- Name: _prisma_migrations _prisma_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public._prisma_migrations
    ADD CONSTRAINT _prisma_migrations_pkey PRIMARY KEY (id);


--
-- Name: Beneficiary ck_beneficiary_remaining_le_total; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public."Beneficiary"
    ADD CONSTRAINT ck_beneficiary_remaining_le_total CHECK ((remaining_balance <= total_balance)) NOT VALID;


--
-- Name: Beneficiary ck_beneficiary_remaining_non_negative; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public."Beneficiary"
    ADD CONSTRAINT ck_beneficiary_remaining_non_negative CHECK ((remaining_balance >= (0)::numeric)) NOT VALID;


--
-- Name: AccountCompanyAccess_account_id_company_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AccountCompanyAccess_account_id_company_id_key" ON public."AccountCompanyAccess" USING btree (account_id, company_id);


--
-- Name: AccountCompanyAccess_company_id_account_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AccountCompanyAccess_company_id_account_id_idx" ON public."AccountCompanyAccess" USING btree (company_id, account_id);


--
-- Name: AccountCompanyAccess_created_by_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AccountCompanyAccess_created_by_id_idx" ON public."AccountCompanyAccess" USING btree (created_by_id);


--
-- Name: AccountServiceAccess_account_id_service_type_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AccountServiceAccess_account_id_service_type_id_key" ON public."AccountServiceAccess" USING btree (account_id, service_type_id);


--
-- Name: AccountServiceAccess_created_by_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AccountServiceAccess_created_by_id_idx" ON public."AccountServiceAccess" USING btree (created_by_id);


--
-- Name: AccountServiceAccess_service_type_id_account_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AccountServiceAccess_service_type_id_account_id_idx" ON public."AccountServiceAccess" USING btree (service_type_id, account_id);


--
-- Name: AuditLog_action_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AuditLog_action_created_at_idx" ON public."AuditLog" USING btree (action, created_at);


--
-- Name: AuditLog_company_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AuditLog_company_id_created_at_idx" ON public."AuditLog" USING btree (company_id, created_at);


--
-- Name: AuditLog_facility_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AuditLog_facility_id_created_at_idx" ON public."AuditLog" USING btree (facility_id, created_at);


--
-- Name: AuditLog_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AuditLog_user_idx" ON public."AuditLog" USING btree ("user");


--
-- Name: BeneficiaryChronicDrug_beneficiary_id_active_sort_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BeneficiaryChronicDrug_beneficiary_id_active_sort_order_idx" ON public."BeneficiaryChronicDrug" USING btree (beneficiary_id, active, sort_order);


--
-- Name: BeneficiaryChronicDrug_beneficiary_id_drug_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BeneficiaryChronicDrug_beneficiary_id_drug_id_key" ON public."BeneficiaryChronicDrug" USING btree (beneficiary_id, drug_id);


--
-- Name: BeneficiaryPeriodSnapshot_policy_period_id_beneficiary_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BeneficiaryPeriodSnapshot_policy_period_id_beneficiary_id_key" ON public."BeneficiaryPeriodSnapshot" USING btree (policy_period_id, beneficiary_id);


--
-- Name: BeneficiaryPeriodSnapshot_policy_period_id_card_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BeneficiaryPeriodSnapshot_policy_period_id_card_number_idx" ON public."BeneficiaryPeriodSnapshot" USING btree (policy_period_id, card_number);


--
-- Name: BeneficiaryPeriodSnapshot_policy_period_id_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BeneficiaryPeriodSnapshot_policy_period_id_company_id_idx" ON public."BeneficiaryPeriodSnapshot" USING btree (policy_period_id, company_id);


--
-- Name: BeneficiaryPushSubscription_account_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BeneficiaryPushSubscription_account_id_idx" ON public."BeneficiaryPushSubscription" USING btree (account_id);


--
-- Name: BeneficiaryPushSubscription_endpoint_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BeneficiaryPushSubscription_endpoint_key" ON public."BeneficiaryPushSubscription" USING btree (endpoint);


--
-- Name: Beneficiary_card_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Beneficiary_card_number_idx" ON public."Beneficiary" USING btree (card_number);


--
-- Name: Beneficiary_card_number_unique_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Beneficiary_card_number_unique_key" ON public."Beneficiary" USING btree (upper(btrim(card_number)));


--
-- Name: Beneficiary_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Beneficiary_company_id_idx" ON public."Beneficiary" USING btree (company_id);


--
-- Name: Beneficiary_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Beneficiary_deleted_at_idx" ON public."Beneficiary" USING btree (deleted_at);


--
-- Name: Beneficiary_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Beneficiary_name_idx" ON public."Beneficiary" USING btree (name);


--
-- Name: Beneficiary_person_active_unique_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Beneficiary_person_active_unique_key" ON public."Beneficiary" USING btree (upper(regexp_replace(btrim(name), '\s+'::text, ' '::text, 'g'::text)), birth_date) WHERE ((deleted_at IS NULL) AND (birth_date IS NOT NULL));


--
-- Name: Beneficiary_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Beneficiary_status_idx" ON public."Beneficiary" USING btree (status);


--
-- Name: CardNumberingArchive_card_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CardNumberingArchive_card_number_idx" ON public."CardNumberingArchive" USING btree (card_number);


--
-- Name: CardNumberingArchive_card_number_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CardNumberingArchive_card_number_key" ON public."CardNumberingArchive" USING btree (card_number);


--
-- Name: CardNumberingArchive_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CardNumberingArchive_created_at_idx" ON public."CardNumberingArchive" USING btree (created_at);


--
-- Name: CardNumberingArchive_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CardNumberingArchive_deleted_at_idx" ON public."CardNumberingArchive" USING btree (deleted_at);


--
-- Name: CardNumberingArchive_employee_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CardNumberingArchive_employee_number_idx" ON public."CardNumberingArchive" USING btree (employee_number);


--
-- Name: ClaimAuditLog_claim_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ClaimAuditLog_claim_id_idx" ON public."ClaimAuditLog" USING btree (claim_id);


--
-- Name: ClaimAuditLog_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ClaimAuditLog_created_at_idx" ON public."ClaimAuditLog" USING btree (created_at);


--
-- Name: Claim_beneficiary_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Claim_beneficiary_id_idx" ON public."Claim" USING btree (beneficiary_id);


--
-- Name: Claim_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Claim_company_id_idx" ON public."Claim" USING btree (company_id);


--
-- Name: Claim_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Claim_created_at_idx" ON public."Claim" USING btree (created_at);


--
-- Name: Claim_idempotency_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Claim_idempotency_key_key" ON public."Claim" USING btree (idempotency_key);


--
-- Name: Claim_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Claim_status_idx" ON public."Claim" USING btree (status);


--
-- Name: Claim_transaction_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Claim_transaction_id_key" ON public."Claim" USING btree (transaction_id);


--
-- Name: DrugCatalog_active_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DrugCatalog_active_name_idx" ON public."DrugCatalog" USING btree (active, name);


--
-- Name: DrugCatalog_normalized_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DrugCatalog_normalized_name_key" ON public."DrugCatalog" USING btree (normalized_name);


--
-- Name: EquestrianPolicyConfig_service_policy_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EquestrianPolicyConfig_service_policy_id_idx" ON public."EquestrianPolicyConfig" USING btree (service_policy_id);


--
-- Name: EquestrianPolicyConfig_service_policy_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EquestrianPolicyConfig_service_policy_id_key" ON public."EquestrianPolicyConfig" USING btree (service_policy_id);


--
-- Name: FacilityPushSubscription_endpoint_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "FacilityPushSubscription_endpoint_key" ON public."FacilityPushSubscription" USING btree (endpoint);


--
-- Name: FacilityPushSubscription_facility_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FacilityPushSubscription_facility_id_idx" ON public."FacilityPushSubscription" USING btree (facility_id);


--
-- Name: FacilityServiceCapability_created_by_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FacilityServiceCapability_created_by_id_idx" ON public."FacilityServiceCapability" USING btree (created_by_id);


--
-- Name: FacilityServiceCapability_facility_id_service_type_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "FacilityServiceCapability_facility_id_service_type_id_key" ON public."FacilityServiceCapability" USING btree (facility_id, service_type_id);


--
-- Name: FacilityServiceCapability_service_type_id_facility_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FacilityServiceCapability_service_type_id_facility_id_idx" ON public."FacilityServiceCapability" USING btree (service_type_id, facility_id);


--
-- Name: Facility_created_by_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Facility_created_by_id_idx" ON public."Facility" USING btree (created_by_id);


--
-- Name: Facility_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Facility_deleted_at_idx" ON public."Facility" USING btree (deleted_at);


--
-- Name: Facility_is_manager_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Facility_is_manager_idx" ON public."Facility" USING btree (is_manager) WHERE (is_manager = true);


--
-- Name: Facility_parent_manager_id_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Facility_parent_manager_id_deleted_at_idx" ON public."Facility" USING btree (parent_manager_id, deleted_at);


--
-- Name: Facility_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Facility_role_idx" ON public."Facility" USING btree (role);


--
-- Name: Facility_role_v2_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Facility_role_v2_idx" ON public."Facility" USING btree (role_v2);


--
-- Name: Facility_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Facility_username_key" ON public."Facility" USING btree (username);


--
-- Name: FamilyImportArchive_company_id_family_base_card_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "FamilyImportArchive_company_id_family_base_card_key" ON public."FamilyImportArchive" USING btree (company_id, family_base_card);


--
-- Name: FamilyImportArchive_family_base_card_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FamilyImportArchive_family_base_card_idx" ON public."FamilyImportArchive" USING btree (family_base_card);


--
-- Name: ImportJob_company_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ImportJob_company_id_created_at_idx" ON public."ImportJob" USING btree (company_id, created_at);


--
-- Name: ImportJob_created_by_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ImportJob_created_by_created_at_idx" ON public."ImportJob" USING btree (created_by, created_at);


--
-- Name: ImportJob_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ImportJob_status_idx" ON public."ImportJob" USING btree (status);


--
-- Name: InsuranceCompany_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InsuranceCompany_code_idx" ON public."InsuranceCompany" USING btree (code);


--
-- Name: InsuranceCompany_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "InsuranceCompany_code_key" ON public."InsuranceCompany" USING btree (code);


--
-- Name: Notification_beneficiary_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Notification_beneficiary_id_created_at_idx" ON public."Notification" USING btree (beneficiary_id, created_at);


--
-- Name: Notification_beneficiary_id_is_read_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Notification_beneficiary_id_is_read_idx" ON public."Notification" USING btree (beneficiary_id, is_read);


--
-- Name: OtpCode_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OtpCode_expires_at_idx" ON public."OtpCode" USING btree (expires_at);


--
-- Name: OtpCode_phone_number_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OtpCode_phone_number_code_idx" ON public."OtpCode" USING btree (phone_number, code);


--
-- Name: PharmacyDispenseAttachment_dispense_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispenseAttachment_dispense_id_idx" ON public."PharmacyDispenseAttachment" USING btree (dispense_id);


--
-- Name: PharmacyDispenseAttachment_prescription_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispenseAttachment_prescription_id_idx" ON public."PharmacyDispenseAttachment" USING btree (prescription_id);


--
-- Name: PharmacyDispenseItem_dispense_id_sequence_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyDispenseItem_dispense_id_sequence_key" ON public."PharmacyDispenseItem" USING btree (dispense_id, sequence);


--
-- Name: PharmacyDispenseItem_drug_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispenseItem_drug_id_idx" ON public."PharmacyDispenseItem" USING btree (drug_id);


--
-- Name: PharmacyDispenseItem_prescription_id_sequence_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyDispenseItem_prescription_id_sequence_key" ON public."PharmacyDispenseItem" USING btree (prescription_id, sequence);


--
-- Name: PharmacyDispenseItem_prescription_item_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyDispenseItem_prescription_item_id_key" ON public."PharmacyDispenseItem" USING btree (prescription_item_id);


--
-- Name: PharmacyDispense_beneficiary_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispense_beneficiary_id_created_at_idx" ON public."PharmacyDispense" USING btree (beneficiary_id, created_at);


--
-- Name: PharmacyDispense_company_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispense_company_id_created_at_idx" ON public."PharmacyDispense" USING btree (company_id, created_at);


--
-- Name: PharmacyDispense_facility_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispense_facility_id_created_at_idx" ON public."PharmacyDispense" USING btree (facility_id, created_at);


--
-- Name: PharmacyDispense_idempotency_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyDispense_idempotency_key_key" ON public."PharmacyDispense" USING btree (idempotency_key);


--
-- Name: PharmacyDispense_prescription_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispense_prescription_id_idx" ON public."PharmacyDispense" USING btree (prescription_id);


--
-- Name: PharmacyDispense_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyDispense_status_created_at_idx" ON public."PharmacyDispense" USING btree (status, created_at);


--
-- Name: PharmacyDispense_transaction_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyDispense_transaction_id_key" ON public."PharmacyDispense" USING btree (transaction_id);


--
-- Name: PharmacyOrderMessage_order_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyOrderMessage_order_id_created_at_idx" ON public."PharmacyOrderMessage" USING btree (order_id, created_at);


--
-- Name: PharmacyOrder_beneficiary_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyOrder_beneficiary_id_created_at_idx" ON public."PharmacyOrder" USING btree (beneficiary_id, created_at);


--
-- Name: PharmacyOrder_facility_id_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyOrder_facility_id_status_created_at_idx" ON public."PharmacyOrder" USING btree (facility_id, status, created_at);


--
-- Name: PharmacyPolicyConfig_service_policy_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyPolicyConfig_service_policy_id_idx" ON public."PharmacyPolicyConfig" USING btree (service_policy_id);


--
-- Name: PharmacyPolicyConfig_service_policy_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyPolicyConfig_service_policy_id_key" ON public."PharmacyPolicyConfig" USING btree (service_policy_id);


--
-- Name: PharmacyPrescriptionItem_prescription_id_sequence_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyPrescriptionItem_prescription_id_sequence_key" ON public."PharmacyPrescriptionItem" USING btree (prescription_id, sequence);


--
-- Name: PharmacyPrescriptionItem_reserved_by_facility_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyPrescriptionItem_reserved_by_facility_id_idx" ON public."PharmacyPrescriptionItem" USING btree (reserved_by_facility_id);


--
-- Name: PharmacyPrescriptionItem_status_reservation_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyPrescriptionItem_status_reservation_expires_at_idx" ON public."PharmacyPrescriptionItem" USING btree (status, reservation_expires_at);


--
-- Name: PharmacyPrescription_beneficiary_id_medicine_category_presc_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyPrescription_beneficiary_id_medicine_category_presc_key" ON public."PharmacyPrescription" USING btree (beneficiary_id, medicine_category, prescription_number);


--
-- Name: PharmacyPrescription_beneficiary_id_medicine_category_status_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyPrescription_beneficiary_id_medicine_category_status_id" ON public."PharmacyPrescription" USING btree (beneficiary_id, medicine_category, status);


--
-- Name: PharmacyPrescription_company_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyPrescription_company_id_created_at_idx" ON public."PharmacyPrescription" USING btree (company_id, created_at);


--
-- Name: PharmacyProfile_accepts_orders_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PharmacyProfile_accepts_orders_idx" ON public."PharmacyProfile" USING btree (accepts_orders);


--
-- Name: PharmacyProfile_facility_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PharmacyProfile_facility_id_key" ON public."PharmacyProfile" USING btree (facility_id);


--
-- Name: PolicyPeriod_active_per_company; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PolicyPeriod_active_per_company" ON public."PolicyPeriod" USING btree (COALESCE(company_id, ''::text)) WHERE (status = 'ACTIVE'::public."PolicyPeriodStatus");


--
-- Name: PolicyPeriod_company_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PolicyPeriod_company_id_status_idx" ON public."PolicyPeriod" USING btree (company_id, status);


--
-- Name: PolicyPeriod_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PolicyPeriod_status_idx" ON public."PolicyPeriod" USING btree (status);


--
-- Name: RestoreJob_company_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RestoreJob_company_id_created_at_idx" ON public."RestoreJob" USING btree (company_id, created_at);


--
-- Name: RestoreJob_created_by_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RestoreJob_created_by_created_at_idx" ON public."RestoreJob" USING btree (created_by, created_at);


--
-- Name: RestoreJob_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RestoreJob_status_idx" ON public."RestoreJob" USING btree (status);


--
-- Name: ServicePolicy_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ServicePolicy_company_id_idx" ON public."ServicePolicy" USING btree (company_id);


--
-- Name: ServicePolicy_company_id_service_type_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ServicePolicy_company_id_service_type_id_key" ON public."ServicePolicy" USING btree (company_id, service_type_id);


--
-- Name: ServicePolicy_service_type_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ServicePolicy_service_type_id_idx" ON public."ServicePolicy" USING btree (service_type_id);


--
-- Name: ServiceTypeMapping_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ServiceTypeMapping_company_id_idx" ON public."ServiceTypeMapping" USING btree (company_id);


--
-- Name: ServiceTypeMapping_company_id_service_type_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ServiceTypeMapping_company_id_service_type_key" ON public."ServiceTypeMapping" USING btree (company_id, service_type);


--
-- Name: ServiceType_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ServiceType_code_idx" ON public."ServiceType" USING btree (code);


--
-- Name: ServiceType_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ServiceType_code_key" ON public."ServiceType" USING btree (code);


--
-- Name: Transaction_beneficiary_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_beneficiary_id_idx" ON public."Transaction" USING btree (beneficiary_id);


--
-- Name: Transaction_beneficiary_id_is_cancelled_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_beneficiary_id_is_cancelled_type_idx" ON public."Transaction" USING btree (beneficiary_id, is_cancelled, type);


--
-- Name: Transaction_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_company_id_idx" ON public."Transaction" USING btree (company_id);


--
-- Name: Transaction_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_created_at_idx" ON public."Transaction" USING btree (created_at);


--
-- Name: Transaction_facility_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_facility_id_idx" ON public."Transaction" USING btree (facility_id);


--
-- Name: Transaction_idempotency_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Transaction_idempotency_key_key" ON public."Transaction" USING btree (idempotency_key);


--
-- Name: Transaction_is_cancelled_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_is_cancelled_type_idx" ON public."Transaction" USING btree (is_cancelled, type);


--
-- Name: Transaction_policy_period_id_beneficiary_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_policy_period_id_beneficiary_id_idx" ON public."Transaction" USING btree (policy_period_id, beneficiary_id);


--
-- Name: Transaction_service_category_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_service_category_created_at_idx" ON public."Transaction" USING btree (service_category, created_at);


--
-- Name: Transaction_service_type_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Transaction_service_type_id_idx" ON public."Transaction" USING btree (service_type_id);


--
-- Name: idx_beneficiary_base_card_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_beneficiary_base_card_active ON public."Beneficiary" USING btree (regexp_replace(card_number, '([WSDMFHV][0-9]*)$'::text, ''::text)) WHERE (deleted_at IS NULL);


--
-- Name: idx_facility_is_manager_fixed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_facility_is_manager_fixed ON public."Facility" USING btree (is_manager);


--
-- Name: idx_transaction_active_non_cancellation_beneficiary; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transaction_active_non_cancellation_beneficiary ON public."Transaction" USING btree (beneficiary_id) WHERE ((is_cancelled = false) AND (type <> 'CANCELLATION'::public."TransactionType"));


--
-- Name: idx_tx_active_cancellation_per_original; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_tx_active_cancellation_per_original ON public."Transaction" USING btree (original_transaction_id) WHERE ((type = 'CANCELLATION'::public."TransactionType") AND (is_cancelled = false) AND (original_transaction_id IS NOT NULL));


--
-- Name: idx_tx_equestrian_balance_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tx_equestrian_balance_history ON public."Transaction" USING btree (company_id, beneficiary_id, type, is_cancelled, service_category, created_at);


--
-- Name: uniq_active_import_per_beneficiary; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_active_import_per_beneficiary ON public."Transaction" USING btree (beneficiary_id) WHERE ((type = 'IMPORT'::public."TransactionType") AND (is_cancelled = false));


--
-- Name: Beneficiary audit_beneficiary_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_beneficiary_delete AFTER DELETE ON public."Beneficiary" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();


--
-- Name: Beneficiary audit_beneficiary_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_beneficiary_update AFTER UPDATE ON public."Beneficiary" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('name', 'card_number', 'status', 'total_balance', 'company_id', 'deleted_at', 'chemical_enabled', 'phone_number', 'birth_date', 'custom_ceilings');


--
-- Name: InsuranceCompany audit_company_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_company_delete BEFORE DELETE ON public."InsuranceCompany" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();


--
-- Name: InsuranceCompany audit_company_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_company_update AFTER UPDATE ON public."InsuranceCompany" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('name', 'code', 'card_pattern', 'is_active', 'deleted_at', 'dental_ceiling', 'dental_coverage', 'general_ceiling', 'general_coverage', 'medicine_ceiling', 'medicine_coverage', 'dental_settings');


--
-- Name: Facility audit_facility_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_facility_delete AFTER DELETE ON public."Facility" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();


--
-- Name: Facility audit_facility_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_facility_update AFTER UPDATE ON public."Facility" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('name', 'username', 'password_hash', 'is_admin', 'is_manager', 'is_employee', 'role', 'role_v2', 'manager_permissions', 'facility_type', 'deleted_at');


--
-- Name: ServicePolicy audit_policy_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_policy_delete AFTER DELETE ON public."ServicePolicy" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();


--
-- Name: ServicePolicy audit_policy_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_policy_update AFTER UPDATE ON public."ServicePolicy" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('ceiling_amount', 'coverage_percent', 'frequency_months', 'is_active');


--
-- Name: Transaction audit_transaction_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_transaction_delete AFTER DELETE ON public."Transaction" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();


--
-- Name: Transaction audit_transaction_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_transaction_update AFTER UPDATE ON public."Transaction" FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('amount', 'type', 'is_cancelled', 'facility_id', 'beneficiary_id', 'company_id', 'created_at', 'service_category');


--
-- Name: Beneficiary beneficiary_status_changed_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER beneficiary_status_changed_at BEFORE UPDATE OF status ON public."Beneficiary" FOR EACH ROW EXECUTE FUNCTION public.beneficiary_status_changed_at();


--
-- Name: Transaction transaction_assign_policy_period; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER transaction_assign_policy_period BEFORE INSERT ON public."Transaction" FOR EACH ROW EXECUTE FUNCTION public.transaction_assign_policy_period();


--
-- Name: AccountCompanyAccess AccountCompanyAccess_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountCompanyAccess"
    ADD CONSTRAINT "AccountCompanyAccess_account_id_fkey" FOREIGN KEY (account_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AccountCompanyAccess AccountCompanyAccess_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountCompanyAccess"
    ADD CONSTRAINT "AccountCompanyAccess_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AccountCompanyAccess AccountCompanyAccess_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountCompanyAccess"
    ADD CONSTRAINT "AccountCompanyAccess_created_by_id_fkey" FOREIGN KEY (created_by_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: AccountServiceAccess AccountServiceAccess_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountServiceAccess"
    ADD CONSTRAINT "AccountServiceAccess_account_id_fkey" FOREIGN KEY (account_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AccountServiceAccess AccountServiceAccess_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountServiceAccess"
    ADD CONSTRAINT "AccountServiceAccess_created_by_id_fkey" FOREIGN KEY (created_by_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: AccountServiceAccess AccountServiceAccess_service_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AccountServiceAccess"
    ADD CONSTRAINT "AccountServiceAccess_service_type_id_fkey" FOREIGN KEY (service_type_id) REFERENCES public."ServiceType"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AuditLog AuditLog_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AuditLog"
    ADD CONSTRAINT "AuditLog_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: BeneficiaryChronicDrug BeneficiaryChronicDrug_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BeneficiaryChronicDrug"
    ADD CONSTRAINT "BeneficiaryChronicDrug_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BeneficiaryChronicDrug BeneficiaryChronicDrug_drug_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BeneficiaryChronicDrug"
    ADD CONSTRAINT "BeneficiaryChronicDrug_drug_id_fkey" FOREIGN KEY (drug_id) REFERENCES public."DrugCatalog"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BeneficiaryPeriodSnapshot BeneficiaryPeriodSnapshot_policy_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BeneficiaryPeriodSnapshot"
    ADD CONSTRAINT "BeneficiaryPeriodSnapshot_policy_period_id_fkey" FOREIGN KEY (policy_period_id) REFERENCES public."PolicyPeriod"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Beneficiary Beneficiary_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Beneficiary"
    ADD CONSTRAINT "Beneficiary_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Claim Claim_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Claim"
    ADD CONSTRAINT "Claim_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Claim Claim_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Claim"
    ADD CONSTRAINT "Claim_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Claim Claim_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Claim"
    ADD CONSTRAINT "Claim_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES public."Transaction"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: EquestrianPolicyConfig EquestrianPolicyConfig_service_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EquestrianPolicyConfig"
    ADD CONSTRAINT "EquestrianPolicyConfig_service_policy_id_fkey" FOREIGN KEY (service_policy_id) REFERENCES public."ServicePolicy"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: FacilityPushSubscription FacilityPushSubscription_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FacilityPushSubscription"
    ADD CONSTRAINT "FacilityPushSubscription_facility_id_fkey" FOREIGN KEY (facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: FacilityServiceCapability FacilityServiceCapability_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FacilityServiceCapability"
    ADD CONSTRAINT "FacilityServiceCapability_created_by_id_fkey" FOREIGN KEY (created_by_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: FacilityServiceCapability FacilityServiceCapability_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FacilityServiceCapability"
    ADD CONSTRAINT "FacilityServiceCapability_facility_id_fkey" FOREIGN KEY (facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: FacilityServiceCapability FacilityServiceCapability_service_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FacilityServiceCapability"
    ADD CONSTRAINT "FacilityServiceCapability_service_type_id_fkey" FOREIGN KEY (service_type_id) REFERENCES public."ServiceType"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Facility Facility_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Facility"
    ADD CONSTRAINT "Facility_created_by_id_fkey" FOREIGN KEY (created_by_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Facility Facility_parent_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Facility"
    ADD CONSTRAINT "Facility_parent_manager_id_fkey" FOREIGN KEY (parent_manager_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: FamilyImportArchive FamilyImportArchive_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FamilyImportArchive"
    ADD CONSTRAINT "FamilyImportArchive_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ImportJob ImportJob_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ImportJob"
    ADD CONSTRAINT "ImportJob_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Notification Notification_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Notification"
    ADD CONSTRAINT "Notification_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyDispenseAttachment PharmacyDispenseAttachment_dispense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseAttachment"
    ADD CONSTRAINT "PharmacyDispenseAttachment_dispense_id_fkey" FOREIGN KEY (dispense_id) REFERENCES public."PharmacyDispense"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyDispenseAttachment PharmacyDispenseAttachment_prescription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseAttachment"
    ADD CONSTRAINT "PharmacyDispenseAttachment_prescription_id_fkey" FOREIGN KEY (prescription_id) REFERENCES public."PharmacyPrescription"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyDispenseAttachment PharmacyDispenseAttachment_uploaded_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseAttachment"
    ADD CONSTRAINT "PharmacyDispenseAttachment_uploaded_by_id_fkey" FOREIGN KEY (uploaded_by_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispenseItem PharmacyDispenseItem_dispense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseItem"
    ADD CONSTRAINT "PharmacyDispenseItem_dispense_id_fkey" FOREIGN KEY (dispense_id) REFERENCES public."PharmacyDispense"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyDispenseItem PharmacyDispenseItem_drug_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseItem"
    ADD CONSTRAINT "PharmacyDispenseItem_drug_id_fkey" FOREIGN KEY (drug_id) REFERENCES public."DrugCatalog"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: PharmacyDispenseItem PharmacyDispenseItem_prescription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseItem"
    ADD CONSTRAINT "PharmacyDispenseItem_prescription_id_fkey" FOREIGN KEY (prescription_id) REFERENCES public."PharmacyPrescription"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispenseItem PharmacyDispenseItem_prescription_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispenseItem"
    ADD CONSTRAINT "PharmacyDispenseItem_prescription_item_id_fkey" FOREIGN KEY (prescription_item_id) REFERENCES public."PharmacyPrescriptionItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispense PharmacyDispense_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispense"
    ADD CONSTRAINT "PharmacyDispense_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispense PharmacyDispense_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispense"
    ADD CONSTRAINT "PharmacyDispense_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispense PharmacyDispense_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispense"
    ADD CONSTRAINT "PharmacyDispense_facility_id_fkey" FOREIGN KEY (facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispense PharmacyDispense_prescription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispense"
    ADD CONSTRAINT "PharmacyDispense_prescription_id_fkey" FOREIGN KEY (prescription_id) REFERENCES public."PharmacyPrescription"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyDispense PharmacyDispense_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyDispense"
    ADD CONSTRAINT "PharmacyDispense_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES public."Transaction"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyOrderMessage PharmacyOrderMessage_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyOrderMessage"
    ADD CONSTRAINT "PharmacyOrderMessage_order_id_fkey" FOREIGN KEY (order_id) REFERENCES public."PharmacyOrder"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyOrder PharmacyOrder_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyOrder"
    ADD CONSTRAINT "PharmacyOrder_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyOrder PharmacyOrder_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyOrder"
    ADD CONSTRAINT "PharmacyOrder_facility_id_fkey" FOREIGN KEY (facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyPolicyConfig PharmacyPolicyConfig_service_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPolicyConfig"
    ADD CONSTRAINT "PharmacyPolicyConfig_service_policy_id_fkey" FOREIGN KEY (service_policy_id) REFERENCES public."ServicePolicy"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyPrescriptionItem PharmacyPrescriptionItem_dispensed_by_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescriptionItem"
    ADD CONSTRAINT "PharmacyPrescriptionItem_dispensed_by_facility_id_fkey" FOREIGN KEY (dispensed_by_facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: PharmacyPrescriptionItem PharmacyPrescriptionItem_prescription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescriptionItem"
    ADD CONSTRAINT "PharmacyPrescriptionItem_prescription_id_fkey" FOREIGN KEY (prescription_id) REFERENCES public."PharmacyPrescription"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PharmacyPrescriptionItem PharmacyPrescriptionItem_reserved_by_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescriptionItem"
    ADD CONSTRAINT "PharmacyPrescriptionItem_reserved_by_facility_id_fkey" FOREIGN KEY (reserved_by_facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: PharmacyPrescription PharmacyPrescription_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescription"
    ADD CONSTRAINT "PharmacyPrescription_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyPrescription PharmacyPrescription_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescription"
    ADD CONSTRAINT "PharmacyPrescription_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyPrescription PharmacyPrescription_created_by_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyPrescription"
    ADD CONSTRAINT "PharmacyPrescription_created_by_facility_id_fkey" FOREIGN KEY (created_by_facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PharmacyProfile PharmacyProfile_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PharmacyProfile"
    ADD CONSTRAINT "PharmacyProfile_facility_id_fkey" FOREIGN KEY (facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PolicyPeriod PolicyPeriod_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PolicyPeriod"
    ADD CONSTRAINT "PolicyPeriod_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: RestoreJob RestoreJob_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RestoreJob"
    ADD CONSTRAINT "RestoreJob_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ServicePolicy ServicePolicy_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ServicePolicy"
    ADD CONSTRAINT "ServicePolicy_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ServicePolicy ServicePolicy_service_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ServicePolicy"
    ADD CONSTRAINT "ServicePolicy_service_type_id_fkey" FOREIGN KEY (service_type_id) REFERENCES public."ServiceType"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ServiceTypeMapping ServiceTypeMapping_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ServiceTypeMapping"
    ADD CONSTRAINT "ServiceTypeMapping_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Transaction Transaction_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_beneficiary_id_fkey" FOREIGN KEY (beneficiary_id) REFERENCES public."Beneficiary"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Transaction Transaction_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public."InsuranceCompany"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Transaction Transaction_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_facility_id_fkey" FOREIGN KEY (facility_id) REFERENCES public."Facility"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Transaction Transaction_original_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_original_transaction_id_fkey" FOREIGN KEY (original_transaction_id) REFERENCES public."Transaction"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Transaction Transaction_policy_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_policy_period_id_fkey" FOREIGN KEY (policy_period_id) REFERENCES public."PolicyPeriod"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Transaction Transaction_service_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Transaction"
    ADD CONSTRAINT "Transaction_service_type_id_fkey" FOREIGN KEY (service_type_id) REFERENCES public."ServiceType"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--



-- صفوف _prisma_migrations لتعرف prisma أن ما قبل الأساس مطبّق.
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.4
-- Dumped by pg_dump version 18.4

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: _prisma_migrations; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count) FROM stdin;
6884de60-c5d0-4cb5-934b-b4734bc942ec	934d3e6d0b5094b580e2682c9a731c4a84aa51cdc2d781cd4a7ae37d2b00ca76	2026-06-04 17:28:55.869396+02	20260415173000_add_balance_guards_and_idempotency	\N	\N	2026-06-04 17:28:55.85448+02	1
ee4ad6d2-0066-4d58-a31b-05152f0c19cd	1aeca7623e971b57d950519915e821f8e8b8bd92884a45ee2cee29483c265640	2026-06-04 17:28:55.44723+02	20260314231551_init	\N	\N	2026-06-04 17:28:55.373571+02	1
a1547075-989c-4226-a446-d2a61c88dc17	1ec792b1438d1fb6471dc5139d6ce4415e1c39f87904e25ea658b7ef37bebec5	2026-06-04 17:28:55.638524+02	20260327095124_add_beneficiary_pin_and_notifications	\N	\N	2026-06-04 17:28:55.61578+02	1
40e2ee55-e4f6-43ee-b788-1228a85a166a	7d1269ad6faae4b10deb5090d74b06bdfaca0accc1c9293d9ca88c4142cad374	2026-06-04 17:28:55.490716+02	20260315000513_float_to_decimal	\N	\N	2026-06-04 17:28:55.448952+02	1
52db3b24-52a1-4f7d-a074-5aa37f7883ea	a12029d52b6ea6bcf90fdfe5cfdb8742267d27ce7d6baffab595e694d9778283	2026-06-04 17:28:55.498375+02	20260315022729_add_is_admin	\N	\N	2026-06-04 17:28:55.492241+02	1
9ca52315-cce7-40d4-b830-39347699718d	1692103fef5f0009f3b5142475456391ea06fe4b3bba1a219d66b76a88ad7a66	2026-06-04 17:28:55.795568+02	20260331160000_audit_log_action_created_at_idx	\N	\N	2026-06-04 17:28:55.786058+02	1
c8dc7b76-cb3f-4633-9eb9-c8b2ecfaffcd	70744c07aaeceefe5ed9994957b275cd3fe5e9f83d0ca6f3ab2d161add9be0a3	2026-06-04 17:28:55.512555+02	20260315025418_add_composite_indexes	\N	\N	2026-06-04 17:28:55.500066+02	1
cad6d47b-aad7-420c-9e2d-457aa25572fb	9c061facd274afe16b29a527a297f22528bebed32f5ed46ac7e2dc4275cf6dba	2026-06-04 17:28:55.65234+02	20260327123000_normalized_active_card_unique	\N	\N	2026-06-04 17:28:55.640567+02	1
079028ed-b403-4955-bd34-47b58f1a6d32	fd6053240ec8226d094076e17fc76227065357eec103552d0ab375430b77327e	2026-06-04 17:28:55.525708+02	20260315030202_audit_log_facility_id	\N	\N	2026-06-04 17:28:55.514016+02	1
54101598-6dfc-4e19-919d-468af83ec97e	0b41f7be440898ee51beeb558d113b7ed4a4b6d609f8c3d6aff752bfed39f688	2026-06-04 17:28:55.552381+02	20260315121000_import_jobs_and_birth_date	\N	\N	2026-06-04 17:28:55.527261+02	1
e06cfa5c-97b2-4c14-9e3a-fe687a46f55c	a80cb02475a44a960bf7cd41e72f93fde4f102d24bc43a4b9b6a4bea4deabf06	2026-06-04 17:28:55.567335+02	20260318071347_add_soft_delete_and_force_password	\N	\N	2026-06-04 17:28:55.553944+02	1
77547e0d-6d5e-4b40-9b15-825ace4f0dc9	a6cc5be85fa085333d0fbd0934550bf7b57e493e6431b300ee1974929c62cc10	2026-06-04 17:28:55.67596+02	20260327191334_add_restore_jobs	\N	\N	2026-06-04 17:28:55.654021+02	1
3b43037c-7f54-42d4-af73-aa632ff9540f	e81ab5eb6424d2d7645dcffba3a466e9f2ba7339f2a0f8c5411def525166bf01	2026-06-04 17:28:55.578452+02	20260318075520_card_number_partial_unique	\N	\N	2026-06-04 17:28:55.568877+02	1
a04f0b15-915a-41e9-b694-dc3008ea52e6	3af71bd2680d3e1dc34150953efc705c80fc5a1bb181a25176a4fc89fad843c6	2026-06-04 17:28:55.585791+02	20260319152513_add_cancellation_logic	\N	\N	2026-06-04 17:28:55.580189+02	1
07847076-2cd7-4000-99b5-9729469a91cf	d71429bb2a78aac85bc04a7e977bd4827e9afdc041e42682a931a93d8955e9cc	2026-06-04 17:28:55.838725+02	20260411143000_add_restore_job_removed_beneficiaries	\N	\N	2026-06-04 17:28:55.832852+02	1
8ca020d9-5fee-405e-ba31-0d0f515d47c8	5b607edbcabae94901b3e27edada746e57fc6043a62b77cfb6d79cc071e4fcfc	2026-06-04 17:28:55.59408+02	20260319152926_add_transaction_correction_relation	\N	\N	2026-06-04 17:28:55.587164+02	1
23f2c0e5-9545-4293-b79a-b1e7e67baded	2f5ef6051966563c87df22af6a9f231d57fbb805615034f5ca8df888d10e8720	2026-06-04 17:28:55.6832+02	20260327201443_restore_jobs_updated_at	\N	\N	2026-06-04 17:28:55.677472+02	1
5ffaeafe-c2a6-418c-abd4-f01273a4ee1e	a2233635caac8f05039543c714e34914a262c67d8f028dc9c8e4b29123cfe8ef	2026-06-04 17:28:55.600268+02	20260324161000_add_import_job_skipped_rows_report	\N	\N	2026-06-04 17:28:55.59542+02	1
ab4ec9bd-7491-4604-a57b-eb54b058ee06	d613dfe99097a9307c6680655dd053c3a845d7f2d020813632e05ee178d6964a	2026-06-04 17:28:55.607155+02	20260326210420_add_import_transaction_type	\N	\N	2026-06-04 17:28:55.601938+02	1
9e1b7ad4-6b61-4f1a-a3d4-56047b85bbf2	08556a865eacdaaae995c9737161a09a39b641402ab412c96e5cabcf9492d41f	2026-06-04 17:28:55.806254+02	20260331170000_add_manager_role	\N	\N	2026-06-04 17:28:55.797098+02	1
8bae0382-7127-4fba-92f0-2b6227239724	3ad71f66840cdf2a1bc2f8a47096dc71042ecee331a825dd7a113617963aa6b4	2026-06-04 17:28:55.614147+02	20260326215428_add_suspended_status	\N	\N	2026-06-04 17:28:55.608865+02	1
0d68fe34-6330-482e-8802-5698cd2b675b	9c1256027f38ff94d44502aaa0f834b80446b275d8c6d3ffa0a37d930c035733	2026-06-04 17:28:55.700704+02	20260328003000_enforce_global_card_and_active_person_unique	\N	\N	2026-06-04 17:28:55.684732+02	1
7b7e35b5-1d7a-4d0c-823b-848beba21cab	0bfc7964004f45ef59e52abb780caaf540d5f906d1ad19dd2a623a8a4d9a8c75	2026-06-04 17:28:55.752463+02	20260328220000_add_pg_trgm	\N	\N	2026-06-04 17:28:55.702241+02	1
fe3a856a-b381-454e-9c62-c439db39fba8	153ddfae02a118a692970eb743a3aca9f205f4c4f213c433f3c4d0a48504bd69	2026-06-04 17:28:55.760633+02	20260331120000_add_completed_via	\N	\N	2026-06-04 17:28:55.754379+02	1
43ef08df-e58a-45ef-a1a0-a199fd22bfe6	42b72b625eb2dca6c5b46380894cb3b6c4a54c389c9981ca29e561b5730d47f6	2026-06-04 17:28:55.815679+02	20260401000000_add_original_transaction_id_index	\N	\N	2026-06-04 17:28:55.807765+02	1
dd9e057d-c645-401d-ba45-df352ef4e1d8	8e2eab7935d83ec56cfe5a9a93414ea411867e6a8e103197afcc28ddda6d8147	2026-06-04 17:28:55.784284+02	20260331150000_add_performance_indexes	\N	\N	2026-06-04 17:28:55.762624+02	1
61f6f057-a57b-421d-85a4-9dc461ccd39a	8216c8e799696752cf4398f2f7f08ca43662ead02a6d29179be76c2c96162d70	2026-06-04 17:28:55.823654+02	20260411070000_add_restore_job_admin_counters	\N	\N	2026-06-04 17:28:55.817561+02	1
84d5a9b5-cda2-45c7-9149-218e8852e4b4	e90bc6878ef89b3f2008e8c21239d8ba904e7f59ff77ebf69b2451a1be0792e1	2026-06-04 17:28:55.845033+02	20260413000000_add_audit_log_ip_address	\N	\N	2026-06-04 17:28:55.840231+02	1
97f9e0fe-acb4-466c-addd-f1c287dad74c	6634f460627cee81b1381f59244ea0a761c306faf855d293ee9dae652f6fca8e	2026-06-04 17:28:55.831172+02	20260411120000_add_import_rollback_and_options	\N	\N	2026-06-04 17:28:55.825303+02	1
8b4adc85-5c4c-47af-9218-f9d4a1000c7d	2ee3a02377a5d199b376b61becb39f99d16fd953f01049114eb8926b87e45c4b	2026-06-04 17:28:55.852631+02	20260414120000_add_employee_role_and_cash_claim_permission	\N	\N	2026-06-04 17:28:55.846817+02	1
c82ebd1c-2ae6-44b4-89db-27437c469180	ae8ac4bd0255a26184d830f469d3a5e7fe3e0377fb1337060c28e9460fa5a9a4	2026-06-04 17:28:56.011276+02	20260418120000_add_beneficiary_legacy_card_flag	\N	\N	2026-06-04 17:28:56.000542+02	1
0e328c03-3e5e-46b4-93e6-6c7e07dc417e	58ef5a97bee59d10a7ccc8cf7229ec67bf7607a7ba90e1409bf150f99db672e8	2026-06-04 17:28:55.889415+02	20260416195000_add_family_import_archive	\N	\N	2026-06-04 17:28:55.8712+02	1
5ebbc3a2-75ba-4776-a7af-7eae5874d749	05ad68ef45220ef8fff84701ab04299e3298ffcb15cabe8c763a3119ccb4c118	2026-06-04 17:28:55.998596+02	20260417103000_decimal_12_2_money_columns	\N	\N	2026-06-04 17:28:55.896987+02	1
895f7052-a14e-4c42-b41f-8765c6cb0cb8	b43da98af02f8d8ddee1607b6445760665776dfe91bba75d30f7ceff1bba8f45	2026-06-04 17:28:56.0242+02	20260418133000_enforce_single_active_import_per_beneficiary	\N	\N	2026-06-04 17:28:56.012879+02	1
61ae3442-4f3b-4c40-95b8-e73cc6ed14d2	67b5a7f8618f424681016686f679ec5235247e7bea7eb032e8092156de42c5b3	2026-06-04 17:28:56.042925+02	20260418193000_add_import_debt_perf_indexes	\N	\N	2026-06-04 17:28:56.025713+02	1
e679cbb1-19c4-4db8-b008-de6594a6441f	aed4d416cce363093c5d8d3f4fc1a60653783345f8577ad98c3d80ef30609a89	2026-06-04 17:28:56.062042+02	20260418201000_add_settlement_transaction_type	\N	\N	2026-06-04 17:28:56.050844+02	1
4d00ad1d-dcb4-4a73-81ba-d6b3b752e5dd	0ce42551d18f7346c94069b2d6b1cf7dbfbc40b39a35260f2cc62cb5073160cb	2026-06-04 17:28:56.073292+02	20260418213000_add_beneficiary_base_card_index	\N	\N	2026-06-04 17:28:56.063637+02	1
f4e33d90-8a95-4ee9-99f5-73c144fdda21	007b6e48adc13d80dd0a74402e1082a6b6dcb51d47bb4133aa0157f83d2f3e00	2026-06-04 17:28:56.0809+02	20260421130000_add_source_file_name_to_family_import_archive	\N	\N	2026-06-04 17:28:56.075035+02	1
90ef1c8f-4321-4c1b-908a-c43eb284f6c6	287a8579c4f38f156fadc189bfc8bffd2ecb940b5f23f77f82d5f1a2f1dea8d2	2026-12-22 14:08:29.308738+02	20261214120000_pharmacy_company_facility_visibility	\N	\N	2026-12-22 14:08:29.166558+02	1
29cc914b-619a-4931-b32e-5d3b77ddbe26	85b3abafe270f58ba93ad7c78f669ea0d61515bc8e180fabbcb25831d3c58be2	\N	20260618062000_sync_tpa_production_fields	A migration failed to apply. New migrations cannot be applied before the error is recovered from. Read more about how to resolve migration issues in a production database: https://pris.ly/d/migrate-resolve\n\nMigration name: 20260618062000_sync_tpa_production_fields\n\nDatabase error code: 42710\n\nDatabase error:\nERROR: type "ClaimStatus" already exists\n\nDbError { severity: "ERROR", parsed_severity: Some(Error), code: SqlState(E42710), message: "type \\"ClaimStatus\\" already exists", detail: None, hint: None, position: None, where_: None, schema: None, table: None, column: None, datatype: None, constraint: None, file: Some("typecmds.c"), line: Some(1167), routine: Some("DefineEnum") }\n\n   0: sql_schema_connector::apply_migration::apply_script\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/connectors/sql-schema-connector/src/apply_migration.rs:106\n   1: schema_core::commands::apply_migrations::Applying migration\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/core/src/commands/apply_migrations.rs:91\n   2: schema_core::state::ApplyMigrations\n             at schema-engine/core/src/state.rs:226	2026-06-18 06:46:54.736477+02	2026-06-18 06:44:14.846767+02	0
2fb6dd0b-1b97-4c24-b6c5-1a2d53bfac43	8297de7fdb3dfbefdd858a945917017b0554f84d92854e83095c8a92de8da89b	2026-06-04 17:28:56.112883+02	20260427153000_add_card_issuance_registry	\N	\N	2026-06-04 17:28:56.082539+02	1
5f549a46-5218-48a5-af7d-0b9a50a72b2e	a649ed6782447126a78160756f22ef30df15305dc51e0462aed2465b7200e467	2026-06-04 17:28:56.176837+02	20260504120000_add_missing_archives	\N	\N	2026-06-04 17:28:56.114727+02	1
15b5e6f2-7366-434e-9077-7896f5a170fd	958719f3276d1d44b00d64dd8fd8793f654631f5549155fb4145bfa518f1de78	2026-06-04 17:28:56.185657+02	20260505063000_add_city_batch_columns	\N	\N	2026-06-04 17:28:56.178529+02	1
e6640722-7ddd-404f-a315-34d81ac849e9	43235695cf668c2dc2c95c0169ee6cee042d902477ffa991c0a7b582233561ab	2026-06-04 17:28:56.211472+02	20260507044053_add_original_date_and_match_fields	\N	\N	2026-06-04 17:28:56.187378+02	1
66e77b9d-1bfc-423c-9cd5-acda7eabb2fb	fe44eba50174c8959fbe8617dd887a2e57bea4ab2baf0cbed819b093a847346f	2026-06-04 17:28:56.397285+02	20260603070549_sync_schema	\N	\N	2026-06-04 17:28:56.213235+02	1
e857d5fc-288d-4d82-983a-69388de3ad49	c512c08a0892225384289535cc00d5ff1fae97f88978b7e2ed2b1caf1793c65c	\N	20260618062000_sync_tpa_production_fields	A migration failed to apply. New migrations cannot be applied before the error is recovered from. Read more about how to resolve migration issues in a production database: https://pris.ly/d/migrate-resolve\n\nMigration name: 20260618062000_sync_tpa_production_fields\n\nDatabase error code: 42601\n\nDatabase error:\nERROR: syntax error at or near "﻿"\n\nPosition:\n[1m  0[0m\n[1m  1[1;31m ﻿-- CreateEnum[0m\n\nDbError { severity: "ERROR", parsed_severity: Some(Error), code: SqlState(E42601), message: "syntax error at or near \\"\\u{feff}\\"", detail: None, hint: None, position: Some(Original(1)), where_: None, schema: None, table: None, column: None, datatype: None, constraint: None, file: Some("scan.l"), line: Some(1244), routine: Some("scanner_yyerror") }\n\n   0: sql_schema_connector::apply_migration::apply_script\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/connectors/sql-schema-connector/src/apply_migration.rs:106\n   1: schema_core::commands::apply_migrations::Applying migration\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/core/src/commands/apply_migrations.rs:91\n   2: schema_core::state::ApplyMigrations\n             at schema-engine/core/src/state.rs:226	2026-06-18 06:43:50.29746+02	2026-06-18 06:29:07.520113+02	0
e92e7d70-25e2-46bc-a67b-320a88d0482a	85b3abafe270f58ba93ad7c78f669ea0d61515bc8e180fabbcb25831d3c58be2	\N	20260618062000_sync_tpa_production_fields	A migration failed to apply. New migrations cannot be applied before the error is recovered from. Read more about how to resolve migration issues in a production database: https://pris.ly/d/migrate-resolve\n\nMigration name: 20260618062000_sync_tpa_production_fields\n\nDatabase error code: 42710\n\nDatabase error:\nERROR: type "ClaimStatus" already exists\n\nDbError { severity: "ERROR", parsed_severity: Some(Error), code: SqlState(E42710), message: "type \\"ClaimStatus\\" already exists", detail: None, hint: None, position: None, where_: None, schema: None, table: None, column: None, datatype: None, constraint: None, file: Some("typecmds.c"), line: Some(1167), routine: Some("DefineEnum") }\n\n   0: sql_schema_connector::apply_migration::apply_script\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/connectors/sql-schema-connector/src/apply_migration.rs:106\n   1: schema_core::commands::apply_migrations::Applying migration\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/core/src/commands/apply_migrations.rs:91\n   2: schema_core::state::ApplyMigrations\n             at schema-engine/core/src/state.rs:226	2026-06-18 06:50:43.109201+02	2026-06-18 06:47:05.312756+02	0
49ee3253-234f-4384-9c90-61e7e7b5a53d	790e4a3433df1e9aa29509f2a8883f023def71a8a5e2d6c2e6e3483d3d04b661	\N	20260618062000_sync_tpa_production_fields	A migration failed to apply. New migrations cannot be applied before the error is recovered from. Read more about how to resolve migration issues in a production database: https://pris.ly/d/migrate-resolve\n\nMigration name: 20260618062000_sync_tpa_production_fields\n\nDatabase error code: 42704\n\nDatabase error:\nERROR: index "Beneficiary_completed_via_idx" does not exist\n\nDbError { severity: "ERROR", parsed_severity: Some(Error), code: SqlState(E42704), message: "index \\"Beneficiary_completed_via_idx\\" does not exist", detail: None, hint: None, position: None, where_: None, schema: None, table: None, column: None, datatype: None, constraint: None, file: Some("tablecmds.c"), line: Some(1311), routine: Some("DropErrorMsgNonExistent") }\n\n   0: sql_schema_connector::apply_migration::apply_script\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/connectors/sql-schema-connector/src/apply_migration.rs:106\n   1: schema_core::commands::apply_migrations::Applying migration\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/core/src/commands/apply_migrations.rs:91\n   2: schema_core::state::ApplyMigrations\n             at schema-engine/core/src/state.rs:226	2026-06-18 06:55:48.912862+02	2026-06-18 06:51:12.989302+02	0
9fb65841-8f6c-4e28-b46c-e383e6186ce9	488ee7d9fe9299122520cb72e0fe41d58eda0f52d7d795bd0977f3468ebc6538	\N	20260618062000_sync_tpa_production_fields	A migration failed to apply. New migrations cannot be applied before the error is recovered from. Read more about how to resolve migration issues in a production database: https://pris.ly/d/migrate-resolve\n\nMigration name: 20260618062000_sync_tpa_production_fields\n\nDatabase error code: 42710\n\nDatabase error:\nERROR: constraint "Beneficiary_company_id_fkey" for relation "Beneficiary" already exists\n\nDbError { severity: "ERROR", parsed_severity: Some(Error), code: SqlState(E42710), message: "constraint \\"Beneficiary_company_id_fkey\\" for relation \\"Beneficiary\\" already exists", detail: None, hint: None, position: None, where_: None, schema: None, table: None, column: None, datatype: None, constraint: None, file: Some("tablecmds.c"), line: Some(9011), routine: Some("ATExecAddConstraint") }\n\n   0: sql_schema_connector::apply_migration::apply_script\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/connectors/sql-schema-connector/src/apply_migration.rs:106\n   1: schema_core::commands::apply_migrations::Applying migration\n           with migration_name="20260618062000_sync_tpa_production_fields"\n             at schema-engine/core/src/commands/apply_migrations.rs:91\n   2: schema_core::state::ApplyMigrations\n             at schema-engine/core/src/state.rs:226	2026-06-18 06:57:56.38129+02	2026-06-18 06:55:55.125924+02	0
08292281-ebae-48a2-b3a5-03246bbd826c	e3a62c98bd13c5eb71564be4475901c4ec4941a8b272146173ce4a24cbe237eb	2026-07-16 12:31:14.072365+02	20260716120500_expand_account_company_scope	\N	\N	2026-07-16 12:31:13.833741+02	1
b2769d23-94cc-48d1-827f-da963d04f1b2	2ea766293e5c778ea3c4e582183e24e2bc245a77e3903c77670ee696e848bf25	2026-07-16 13:58:38.48304+02	20260716144500_unify_wahda_services	\N	\N	2026-07-16 13:58:38.468608+02	1
8fe31fad-f6a1-47cb-adc8-357c32c9bb8a	8f0c89e9d4c482aef07b3bd0dc6f3191c2434ac7ae9df130030c19213d295ac2	2026-07-16 15:37:40.696032+02	20260716153500_scope_family_import_archive	\N	\N	2026-07-16 15:37:40.597327+02	1
48c8c085-fde0-4431-9a8c-82adb14f39f9	51076a4a077d2b5f2a72763abb8fba14f9e6bce6be3d15b42dc10da53244182c	2026-08-30 07:14:15.48036+02	20260830051331_remove_card_issuance_registry	\N	\N	2026-08-30 07:14:15.427157+02	1
c1dac847-b756-43ce-9677-bf052242be7c	091294c084334e33dce299bef537894ed2ec840fb757df7b5212ec2f627e0e51	2026-10-06 11:31:00.386187+02	20261006100000_order_message_location	\N	\N	2026-10-06 11:31:00.346079+02	1
ca57a132-97a2-42a1-a9f1-e1ac14f66af4	f2e458ac19ea98934546416ad586b4a829cefb71e680a7aca44b2a8d3ce389b5	2026-09-22 06:29:52.614977+02	20260913120000_drop_wallet_consumption	\N	\N	2026-09-22 06:29:52.570024+02	1
168a4cb2-1187-497f-9575-d0908cb0ad77	514d1895243b67af6a40b9c2cb8f9f4200e6ba250ff166f0c3002e69da8f40f9	2026-09-30 12:26:49.933379+02	20260930130000_add_equestrian_policy_config	\N	\N	2026-09-30 12:26:49.79124+02	1
7fc43434-9d89-4517-a16f-d02f88ea080b	b54a6d208971252afe004e78e34914f6953d80c4b1f4bbb17ce52e2c63fe628d	2026-09-22 06:29:52.62857+02	20260922120000_add_equestrian_service	\N	\N	2026-09-22 06:29:52.61576+02	1
946c75fd-38aa-4280-ae87-da4508311716	6f7cdc76877929fe7d3956be602c49ccea8a242c70c09926aa7edba4211466ed	2026-09-22 06:31:51.915816+02	20260922124500_limit_equestrian_policy_to_equestrian_company	\N	\N	2026-09-22 06:31:51.890779+02	1
25ea18cd-9f15-498c-85ba-858c3d7ebfb0	6be094679d4b9a6f051b9f61f0547aabf0857bd580accbc5bb3f3a7b077ae0fa	2026-09-28 09:36:51.402792+02	20260928100000_add_pharmacy_module	\N	\N	2026-09-28 09:36:51.121367+02	1
f63d82ae-6f72-48d7-917a-f1c7bb734f01	00fc8d7870f45c267117621e6abf7079109840d24e88d33ce83627ab2d9efdc9	2026-10-04 11:19:13.047014+02	20260930150000_add_equestrian_balance_history_index	\N	\N	2026-10-04 11:19:13.03316+02	1
ce4f8243-8a4b-46c2-9db1-5206c6b06d73	1874be84ee222b6745ac9c5877d5e3dc8a80e3029f40c127d5b2c3bf48aafa83	2026-09-28 09:41:46.500496+02	20260928110000_add_pharmacy_category_ceilings	\N	\N	2026-09-28 09:41:46.47919+02	1
4f3c33dd-f99c-4d85-bbb2-e5dc7b97d816	65ddb7c676f0f1407cd4f43c9636b043ac749ce9d8e4350427c46b3a7574253d	2026-09-28 09:53:23.662898+02	20260928120000_add_pharmacy_category_overrides	\N	\N	2026-09-28 09:53:23.622574+02	1
13a5cd02-53c8-41f1-b3bc-f78da35b4b56	66bf4ac80d4ab1179e6dd65ac9cc228066257284f092e1bd740ed59b50e270ed	2026-10-21 21:43:48.602011+02	20261022100000_beneficiary_push_subscriptions	\N	\N	2026-10-21 21:43:48.526873+02	1
3e3e7dd0-2395-4e81-9acf-9715a92f5494	02e238882319ac74d05dea69e04a6e98921cd1b0e1134bc94c06903b6ff20571	2026-09-28 09:57:43.483327+02	20260928130000_add_pharmacy_prescription_limits	\N	\N	2026-09-28 09:57:43.453778+02	1
0021d5e7-73dc-4503-809b-9ed3ad22e2d7	f93d67aebea3c686507a627f7f296c076d97a252115a24c1cf555e43046754a0	2026-10-04 11:19:13.127379+02	20261004100000_pharmacy_daily_limits_and_attachment_kinds	\N	\N	2026-10-04 11:19:13.04779+02	1
caf9f25f-1993-4cd3-88f0-53b01a1efc65	cb9cc280af1ea6e52ced4f5ab0e850c1b95cb7b8b9fc2a5cfed8b6adf1766283	2026-09-28 10:30:14.669147+02	20260928140000_add_shared_pharmacy_prescriptions	\N	\N	2026-09-28 10:30:14.537046+02	1
a7f9485e-9e66-4432-adea-a28378228cd1	3c94b6034f45e437eda59fbbf55aaa21421513642481f2b5b37866c8b2f333cf	2026-10-20 06:47:58.142369+02	20261020100000_pharmacy_transaction_type	\N	\N	2026-10-20 06:47:58.117884+02	1
f299595d-171b-422b-b967-28ed86cf58db	ce060c34bf3a87af101382e21e78db0ac854557a0a5ed9e3487cd9ef707f6cc3	2026-10-04 13:14:39.209895+02	20261004140000_pharmacy_orders_and_profiles	\N	\N	2026-10-04 13:14:39.031773+02	1
2a256154-b206-4c76-a120-8d53b3c1730b	e5d2742fbcd956d4421e187f2adf8ddd7b54b1f59c393d3103570b84fd935dbe	2026-10-20 06:47:58.221373+02	20261020100100_isolate_pharmacy_from_base_balance	\N	\N	2026-10-20 06:47:58.143434+02	1
57c32d78-0432-4d14-8317-67cb69779678	2250116a8a28b543162549533356e61ac3e174caed46854c10692382701e4e29	2026-10-31 19:17:31.187098+02	20261031100000_chronic_imported_last_dispense	\N	\N	2026-10-31 19:17:31.141384+02	1
17d7cd65-49cb-4c3b-b60f-d4a552408087	7ea20d405812101aea6b4fe19cbdd9029599d27560b360f839597b447caf9f89	2026-10-21 13:03:12.551025+02	20261021100000_facility_push_subscriptions	\N	\N	2026-10-21 13:03:12.409609+02	1
d66d699a-9203-459e-b664-21abd2eaf6e9	eb9fd27f1927c66007da7f4d6ff54c8794b869cb612e8d95237b7900c41aee7c	2026-11-04 14:01:17.648981+02	20261104100000_chronic_imported_facility	\N	\N	2026-11-04 14:01:17.610673+02	1
b6f69180-ae85-41e6-86f7-2724f2acc618	29335033ea6c000fde498ce81171eb83bd53eff596614fb1a69a1a5cb8eafb0e	2026-11-01 07:05:11.538638+02	20261101100000_chronic_unlocked_at	\N	\N	2026-11-01 07:05:11.51501+02	1
eb5befc7-53b3-43e1-ba7a-d4ef47708292	cda7f497249d12ce2c6c531fb0e9ba2712842f57d3d0ab7742033ef417f59ebf	2026-11-18 14:05:30.501603+02	20261118143000_beneficiary_chemical_enabled	\N	\N	2026-11-18 14:05:30.400742+02	1
f182d308-70c9-488b-b928-2e667c8e43a6	e254089aa1a33664f2a3aabe82c854023d98c9cf3043fe3a7769fd4ced84cfe0	2026-11-25 17:38:20.595251+02	20261125100000_beneficiary_status_changed_at	\N	\N	2026-11-25 17:38:20.439777+02	1
15143b5c-24cf-431d-812e-157451b28cb9	9d938ec4dfe50ca372efdcb08fcd118e663db6b47e017db02b53a1e9eceeee6e	2026-11-25 22:36:45.289658+02	20261125110000_audit_safety_net	\N	\N	2026-11-25 22:36:45.175137+02	1
09a4c1c7-4364-4eab-8432-79fd46006a8b	c1c8b3a66c5b782c6852c124473b4d1b98ac11e73f218a29a4c92c8ddc85625f	2026-11-30 06:28:04.269652+02	20261130100000_policy_periods	\N	\N	2026-11-30 06:28:02.535656+02	1
42b76898-a389-47e6-80a0-ac6686e00d22	753aec55f1a07f0227f0baa17c3de4cb1b0cac62452b0747fda5d29f0d8dbbdc	2026-11-30 07:01:09.614125+02	20261130110000_audit_skip_flag	\N	\N	2026-11-30 07:01:09.605511+02	1
6969947e-17c3-4aa9-a425-d7fa8ce8aa77	33613b22884949aee8f6c2c45cf800133c5d48bb7a2d11cb7d97f46ac78df4c5	2026-11-30 07:06:12.036793+02	20261130120000_snapshot_completed_via	\N	\N	2026-11-30 07:06:12.008105+02	1
02bac056-d5f5-46f6-99f0-7c728dbd7313	db3032f7601770c685b2f2b8fe950bdfc32c7aa953b0f962954a8452559a0cd5	2026-11-30 07:24:30.286162+02	20261201100000_policy_periods_per_company	\N	\N	2026-11-30 07:24:29.099684+02	1
\.


--
-- PostgreSQL database dump complete
--


