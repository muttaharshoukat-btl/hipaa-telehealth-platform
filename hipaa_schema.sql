-- =============================================================================
-- HIPAA-COMPLIANT SUPABASE SCHEMA
-- Application: Next.js Telehealth / EHR Integration
-- Author:      Principal Database Engineer
-- Standard:    HIPAA Security Rule §164.312 (Technical Safeguards)
-- =============================================================================
-- COMPLIANCE NOTES:
--   • All PHI columns are annotated with COMMENT markers for encryption audits.
--   • Row-Level Security (RLS) is ENABLED on every table (§164.312(a)(1)).
--   • Audit logging is append-only; no UPDATE/DELETE is permitted (§164.312(b)).
--   • Multi-factor authentication flag is surfaced at the DB layer for
--     enforcement reporting (§164.312(d)).
--   • Supabase `auth.uid()` is used throughout so policies are session-bound.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- PREREQUISITES
-- ---------------------------------------------------------------------------
-- Enable pgcrypto for column-level encryption helpers (used in app layer)
CREATE EXTENSION IF NOT EXISTS pgcrypto;


-- ===========================================================================
-- 1. ORGANIZATIONS
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.organizations (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT          NOT NULL,
    -- PHI-ADJACENT: billing contact may contain personal data; encrypt at rest
    billing_contact TEXT          NOT NULL,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN public.organizations.billing_contact
    IS 'PHI-ADJACENT: May contain name/email of a covered entity contact. '
       'Encrypt with AES-256 at the application layer before INSERT.';

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;


-- ===========================================================================
-- 2. USERS  (extends Supabase auth.users)
-- ===========================================================================
CREATE TYPE public.user_role AS ENUM ('admin', 'doctor', 'patient');

CREATE TABLE IF NOT EXISTS public.users (
    id                    UUID          PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    organization_id       UUID          NOT NULL REFERENCES public.organizations(id),
    role                  public.user_role NOT NULL,
    -- PHI: direct identifiers under HIPAA Safe Harbor (§164.514(b))
    phone                 TEXT,
    email                 TEXT,
    first_name            TEXT          NOT NULL,
    last_name             TEXT          NOT NULL,
    multi_factor_enabled  BOOLEAN       NOT NULL DEFAULT FALSE,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN public.users.phone
    IS 'PHI: Telephone number — HIPAA Safe Harbor identifier #7. '
       'Store encrypted; decrypt only in authenticated application context.';
COMMENT ON COLUMN public.users.email
    IS 'PHI: Email address — HIPAA Safe Harbor identifier #14. '
       'Store encrypted; decrypt only in authenticated application context.';
COMMENT ON COLUMN public.users.first_name
    IS 'PHI: Name component — HIPAA Safe Harbor identifier #1.';
COMMENT ON COLUMN public.users.last_name
    IS 'PHI: Name component — HIPAA Safe Harbor identifier #1.';
COMMENT ON COLUMN public.users.multi_factor_enabled
    IS 'COMPLIANCE: Must be TRUE before any PHI access is permitted '
       'per §164.312(d) authentication controls. Enforce in app middleware.';

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;


-- ===========================================================================
-- 3. APPOINTMENTS
-- ===========================================================================
CREATE TYPE public.appointment_status AS ENUM (
    'scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'
);

CREATE TABLE IF NOT EXISTS public.appointments (
    id                  UUID                       PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID                       NOT NULL REFERENCES public.organizations(id),
    patient_user_id     UUID                       NOT NULL REFERENCES public.users(id),
    doctor_user_id      UUID                       NOT NULL REFERENCES public.users(id),
    scheduled_time      TIMESTAMPTZ                NOT NULL,
    -- PHI: External EHR reference; linkable to patient identity
    ehr_appointment_id  TEXT,
    status              public.appointment_status  NOT NULL DEFAULT 'scheduled',
    status_changed_at   TIMESTAMPTZ                NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN public.appointments.ehr_appointment_id
    IS 'PHI: External EHR system identifier. Treat as a direct identifier '
       '(HIPAA Safe Harbor #18). Do not log in plain-text application logs.';
COMMENT ON COLUMN public.appointments.patient_user_id
    IS 'PHI: Links record to an identified individual. '
       'Access must be mediated by RLS policies below.';
COMMENT ON COLUMN public.appointments.scheduled_time
    IS 'PHI: Appointment dates — HIPAA Safe Harbor identifier #3.';

-- Auto-update status_changed_at when status changes
CREATE OR REPLACE FUNCTION public.fn_appointments_status_changed()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        NEW.status_changed_at := NOW();
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_appointments_status_changed
    BEFORE UPDATE ON public.appointments
    FOR EACH ROW EXECUTE FUNCTION public.fn_appointments_status_changed();

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;


-- ===========================================================================
-- 4. INTAKE_SESSIONS
-- ===========================================================================
CREATE TYPE public.intake_status AS ENUM ('pending', 'processing', 'completed');

CREATE TABLE IF NOT EXISTS public.intake_sessions (
    id                    UUID                  PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id        UUID                  NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
    status                public.intake_status  NOT NULL DEFAULT 'pending',
    -- PHI: Full conversation including symptom disclosures, medications, etc.
    chat_transcript       BYTEA,          -- Encrypted JSONB blob (AES-256-GCM)
    -- PHI: SOAP note contains diagnosis-adjacent clinical content
    generated_soap_note   BYTEA,          -- Encrypted TEXT (AES-256-GCM)
    completed_at          TIMESTAMPTZ
);

COMMENT ON COLUMN public.intake_sessions.chat_transcript
    IS 'PHI-CRITICAL: Full AI chat transcript containing patient-reported '
       'symptoms, medications, and history. MUST be encrypted with AES-256-GCM '
       'before storage. The application must hold the encryption key in a '
       'dedicated secrets manager (e.g., Vault, AWS KMS). '
       'HIPAA identifiers present: #1 (name), #3 (dates), #16 (clinical data).';
COMMENT ON COLUMN public.intake_sessions.generated_soap_note
    IS 'PHI-CRITICAL: AI-generated clinical SOAP note. Contains de-facto '
       'diagnosis information. Encrypt with AES-256-GCM. '
       'Retain per §164.530(j) minimum 6-year retention policy.';

ALTER TABLE public.intake_sessions ENABLE ROW LEVEL SECURITY;


-- ===========================================================================
-- 5. AUDIT_LOGS  (append-only)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id          BIGSERIAL     PRIMARY KEY,
    user_id     UUID          REFERENCES auth.users(id) ON DELETE SET NULL,
    action      TEXT          NOT NULL,           -- e.g. 'SELECT', 'INSERT', 'LOGIN'
    table_name  TEXT,
    record_id   TEXT,
    -- PHI-ADJACENT: IP + user-agent can re-identify; restrict access
    ip_address  INET,
    user_agent  TEXT,
    timestamp   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.audit_logs
    IS 'HIPAA §164.312(b): Activity log for all PHI access/modification events. '
       'This table is APPEND-ONLY. No UPDATE or DELETE is permitted by any role.';
COMMENT ON COLUMN public.audit_logs.ip_address
    IS 'PHI-ADJACENT: IP address is a quasi-identifier. '
       'Access restricted to system administrators only.';

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ── Append-only enforcement ──────────────────────────────────────────────────
-- Trigger blocks UPDATE and DELETE at the storage engine level, regardless
-- of which role attempts it (including service_role via direct DB access).

CREATE OR REPLACE FUNCTION public.fn_audit_logs_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    RAISE EXCEPTION
        'COMPLIANCE VIOLATION: audit_logs is append-only. '
        'UPDATE and DELETE operations are prohibited under HIPAA §164.312(b). '
        'Attempted operation: % by session user: %',
        TG_OP, SESSION_USER
        USING ERRCODE = '42501'; -- insufficient_privilege
END;
$$;

CREATE TRIGGER trg_audit_logs_no_update
    BEFORE UPDATE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.fn_audit_logs_immutable();

CREATE TRIGGER trg_audit_logs_no_delete
    BEFORE DELETE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.fn_audit_logs_immutable();


-- ===========================================================================
-- HELPER: resolve the role of the currently authenticated user
-- ===========================================================================
-- Used inside RLS policies to avoid redundant sub-selects.
CREATE OR REPLACE FUNCTION public.fn_current_user_role()
RETURNS public.user_role LANGUAGE sql SECURITY DEFINER STABLE AS $$
    SELECT role FROM public.users WHERE id = auth.uid();
$$;

-- Helper: resolve the org of the currently authenticated user
CREATE OR REPLACE FUNCTION public.fn_current_user_org()
RETURNS UUID LANGUAGE sql SECURITY DEFINER STABLE AS $$
    SELECT organization_id FROM public.users WHERE id = auth.uid();
$$;


-- ===========================================================================
-- RLS POLICIES
-- ===========================================================================
-- Legend:
--   ADMIN   → full access within their own organization
--   DOCTOR  → read-only access to patients/appointments/intakes in their org
--   PATIENT → read/write only their own records
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------
-- Admins can manage their own org; doctors & patients can read their org row.

CREATE POLICY "orgs_admin_all"
    ON public.organizations
    FOR ALL
    TO authenticated
    USING  (public.fn_current_user_role() = 'admin'
            AND id = public.fn_current_user_org())
    WITH CHECK (public.fn_current_user_role() = 'admin'
                AND id = public.fn_current_user_org());

CREATE POLICY "orgs_member_select"
    ON public.organizations
    FOR SELECT
    TO authenticated
    USING (id = public.fn_current_user_org());


-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------

-- Admins: full CRUD on their organization's user records
CREATE POLICY "users_admin_all"
    ON public.users
    FOR ALL
    TO authenticated
    USING  (public.fn_current_user_role() = 'admin'
            AND organization_id = public.fn_current_user_org())
    WITH CHECK (public.fn_current_user_role() = 'admin'
                AND organization_id = public.fn_current_user_org());

-- Doctors: SELECT only for patients in their organization
CREATE POLICY "users_doctor_select_org_patients"
    ON public.users
    FOR SELECT
    TO authenticated
    USING (
        public.fn_current_user_role() = 'doctor'
        AND organization_id = public.fn_current_user_org()
        -- Doctors should not read other doctors' full profiles; limit to patients
        AND role = 'patient'
    );

-- Patients: read & update ONLY their own row (no INSERT/DELETE — handled by admin)
CREATE POLICY "users_patient_select_own"
    ON public.users
    FOR SELECT
    TO authenticated
    USING (
        public.fn_current_user_role() = 'patient'
        AND id = auth.uid()
    );

CREATE POLICY "users_patient_update_own"
    ON public.users
    FOR UPDATE
    TO authenticated
    USING  (public.fn_current_user_role() = 'patient' AND id = auth.uid())
    WITH CHECK (
        public.fn_current_user_role() = 'patient'
        AND id = auth.uid()
        -- Patients cannot change their own role or organization
        AND role = 'patient'
        AND organization_id = public.fn_current_user_org()
    );


-- ---------------------------------------------------------------------------
-- appointments
-- ---------------------------------------------------------------------------

-- Admins: full access within their org
CREATE POLICY "appts_admin_all"
    ON public.appointments
    FOR ALL
    TO authenticated
    USING  (public.fn_current_user_role() = 'admin'
            AND organization_id = public.fn_current_user_org())
    WITH CHECK (public.fn_current_user_role() = 'admin'
                AND organization_id = public.fn_current_user_org());

-- Doctors: SELECT only for appointments in their org where they are the provider
CREATE POLICY "appts_doctor_select_own"
    ON public.appointments
    FOR SELECT
    TO authenticated
    USING (
        public.fn_current_user_role() = 'doctor'
        AND organization_id = public.fn_current_user_org()
        AND doctor_user_id = auth.uid()
    );

-- Patients: SELECT only their own appointments
CREATE POLICY "appts_patient_select_own"
    ON public.appointments
    FOR SELECT
    TO authenticated
    USING (
        public.fn_current_user_role() = 'patient'
        AND patient_user_id = auth.uid()
    );

-- Patients: INSERT is allowed so they can self-schedule
CREATE POLICY "appts_patient_insert_own"
    ON public.appointments
    FOR INSERT
    TO authenticated
    WITH CHECK (
        public.fn_current_user_role() = 'patient'
        AND patient_user_id = auth.uid()
        -- Enforce patients can only book within their organization
        AND organization_id = public.fn_current_user_org()
    );

-- Patients: may cancel (UPDATE status) their own appointment only
CREATE POLICY "appts_patient_update_own"
    ON public.appointments
    FOR UPDATE
    TO authenticated
    USING  (public.fn_current_user_role() = 'patient' AND patient_user_id = auth.uid())
    WITH CHECK (
        public.fn_current_user_role() = 'patient'
        AND patient_user_id = auth.uid()
        -- Only the status column should be changeable by patients;
        -- enforce immutability of all other columns at the app layer.
        AND status IN ('cancelled')
    );


-- ---------------------------------------------------------------------------
-- intake_sessions
-- ---------------------------------------------------------------------------
-- Join through appointments to resolve ownership / org membership.

-- Admins: full access (for support and compliance review)
CREATE POLICY "intakes_admin_all"
    ON public.intake_sessions
    FOR ALL
    TO authenticated
    USING (
        public.fn_current_user_role() = 'admin'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.organization_id = public.fn_current_user_org()
        )
    )
    WITH CHECK (
        public.fn_current_user_role() = 'admin'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.organization_id = public.fn_current_user_org()
        )
    );

-- Doctors: SELECT only for intakes linked to their appointments
CREATE POLICY "intakes_doctor_select_own_appts"
    ON public.intake_sessions
    FOR SELECT
    TO authenticated
    USING (
        public.fn_current_user_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.doctor_user_id = auth.uid()
              AND a.organization_id = public.fn_current_user_org()
        )
    );

-- Patients: SELECT only their own intake sessions
CREATE POLICY "intakes_patient_select_own"
    ON public.intake_sessions
    FOR SELECT
    TO authenticated
    USING (
        public.fn_current_user_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.patient_user_id = auth.uid()
        )
    );

-- Patients: INSERT for their own appointments (to start a session)
CREATE POLICY "intakes_patient_insert_own"
    ON public.intake_sessions
    FOR INSERT
    TO authenticated
    WITH CHECK (
        public.fn_current_user_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.patient_user_id = auth.uid()
        )
    );

-- Patients: UPDATE only while status is pending/processing (not after completion)
CREATE POLICY "intakes_patient_update_own_active"
    ON public.intake_sessions
    FOR UPDATE
    TO authenticated
    USING (
        public.fn_current_user_role() = 'patient'
        AND status IN ('pending', 'processing')
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.patient_user_id = auth.uid()
        )
    )
    WITH CHECK (
        public.fn_current_user_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = appointment_id
              AND a.patient_user_id = auth.uid()
        )
    );


-- ---------------------------------------------------------------------------
-- audit_logs
-- ---------------------------------------------------------------------------

-- Admins: SELECT only — no modification (triggers block it at engine level)
CREATE POLICY "audit_admin_select"
    ON public.audit_logs
    FOR SELECT
    TO authenticated
    USING (public.fn_current_user_role() = 'admin');

-- System service role (backend / Edge Functions): INSERT only
-- Note: Supabase service_role bypasses RLS by default; this policy covers
-- the authenticated role used by backend workers that do NOT use service_role.
CREATE POLICY "audit_system_insert"
    ON public.audit_logs
    FOR INSERT
    TO authenticated
    WITH CHECK (true);  -- Backend validates action/table_name before inserting

-- No UPDATE or DELETE policy is defined — the triggers enforce this universally.


-- ===========================================================================
-- INDEXES  (performance + compliance query patterns)
-- ===========================================================================

-- Fast lookup of all records belonging to an organization
CREATE INDEX idx_users_org          ON public.users(organization_id);
CREATE INDEX idx_appts_org          ON public.appointments(organization_id);
CREATE INDEX idx_appts_patient      ON public.appointments(patient_user_id);
CREATE INDEX idx_appts_doctor       ON public.appointments(doctor_user_id);
CREATE INDEX idx_appts_time         ON public.appointments(scheduled_time);
CREATE INDEX idx_intakes_appt       ON public.intake_sessions(appointment_id);
CREATE INDEX idx_intakes_status     ON public.intake_sessions(status);

-- Audit log query patterns: by user, by table, by time range
CREATE INDEX idx_audit_user         ON public.audit_logs(user_id);
CREATE INDEX idx_audit_table        ON public.audit_logs(table_name);
CREATE INDEX idx_audit_timestamp    ON public.audit_logs(timestamp DESC);
CREATE INDEX idx_audit_record       ON public.audit_logs(table_name, record_id);


-- ===========================================================================
-- GRANT BASELINE PRIVILEGES
-- ===========================================================================
-- Supabase's `authenticated` role is used for all logged-in users.
-- `anon` is explicitly denied access to all PHI tables.
-- service_role (used by Edge Functions / backend) bypasses RLS and has full
-- access by default — ensure it is NEVER exposed client-side.

GRANT SELECT, INSERT, UPDATE, DELETE
    ON public.organizations, public.users, public.appointments,
       public.intake_sessions
    TO authenticated;

GRANT SELECT, INSERT
    ON public.audit_logs
    TO authenticated;

GRANT USAGE ON SEQUENCE public.audit_logs_id_seq TO authenticated;

-- Explicitly revoke from anon
REVOKE ALL ON public.organizations      FROM anon;
REVOKE ALL ON public.users              FROM anon;
REVOKE ALL ON public.appointments       FROM anon;
REVOKE ALL ON public.intake_sessions    FROM anon;
REVOKE ALL ON public.audit_logs         FROM anon;


-- ===========================================================================
-- SAMPLE AUDIT TRIGGER  (attach to any table that touches PHI)
-- ===========================================================================
-- Wire this to appointments and intake_sessions so every state change
-- is captured automatically without relying solely on application code.

CREATE OR REPLACE FUNCTION public.fn_phi_audit_trigger()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id)
    VALUES (
        auth.uid(),
        TG_OP,
        TG_TABLE_NAME,
        CASE TG_OP WHEN 'DELETE' THEN OLD.id::TEXT ELSE NEW.id::TEXT END
    );
    RETURN COALESCE(NEW, OLD);
END;
$$;

-- Attach to appointments
CREATE TRIGGER trg_audit_appointments
    AFTER INSERT OR UPDATE OR DELETE ON public.appointments
    FOR EACH ROW EXECUTE FUNCTION public.fn_phi_audit_trigger();

-- Attach to intake_sessions
CREATE TRIGGER trg_audit_intake_sessions
    AFTER INSERT OR UPDATE OR DELETE ON public.intake_sessions
    FOR EACH ROW EXECUTE FUNCTION public.fn_phi_audit_trigger();


-- ===========================================================================
-- END OF SCHEMA
-- ===========================================================================
