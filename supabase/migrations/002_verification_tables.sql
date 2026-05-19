-- =============================================================================
-- MIGRATION: Verification & Rate-Limit Tables
-- Companion to hipaa_schema.sql
-- Run AFTER the base schema migration.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- verification_tokens
-- Stores hashed OTPs and email tokens. Plaintext is NEVER persisted.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.verification_tokens (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID         NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    type         TEXT         NOT NULL CHECK (type IN ('phone', 'email')),
    token_hash   TEXT         NOT NULL,       -- SHA-256 hex of the raw token
    expires_at   TIMESTAMPTZ  NOT NULL,
    attempts     INTEGER      NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    verified_at  TIMESTAMPTZ,                 -- NULL = not yet verified
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.verification_tokens
    IS 'Stores hashed verification tokens for phone OTP and email link flows. '
       'The raw token is NEVER stored here — only its SHA-256 hash.';

COMMENT ON COLUMN public.verification_tokens.token_hash
    IS 'SHA-256 hex digest of the raw OTP/token. '
       'Compared using constant-time operations in the application layer.';

COMMENT ON COLUMN public.verification_tokens.attempts
    IS 'SECURITY: Tracks submission attempts per token. '
       'Max 3 attempts enforced at application layer before token is invalidated.';

-- Index for fast lookup during validation
CREATE INDEX idx_vt_user_type ON public.verification_tokens (user_id, type, verified_at)
    WHERE verified_at IS NULL;

CREATE INDEX idx_vt_token_hash ON public.verification_tokens (token_hash);

ALTER TABLE public.verification_tokens ENABLE ROW LEVEL SECURITY;

-- Only service role (backend) may read/write — no client-side access
CREATE POLICY "vt_no_client_access"
    ON public.verification_tokens
    FOR ALL
    TO authenticated
    USING (false)
    WITH CHECK (false);

-- ---------------------------------------------------------------------------
-- verification_rate_limits
-- Sliding window rate-limit tracker. Reset by window_start age.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.verification_rate_limits (
    id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    identifier     TEXT         NOT NULL,  -- user_id (UUID string) or email
    type           TEXT         NOT NULL CHECK (type IN ('phone', 'email')),
    attempt_count  INTEGER      NOT NULL DEFAULT 1 CHECK (attempt_count >= 0),
    window_start   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (identifier, type)
);

COMMENT ON TABLE public.verification_rate_limits
    IS 'Rate-limit state: max 3 verification attempts per identifier per 15 minutes. '
       'Rows are upserted; old windows are ignored by comparing window_start in queries.';

CREATE INDEX idx_rl_identifier_type ON public.verification_rate_limits (identifier, type);

ALTER TABLE public.verification_rate_limits ENABLE ROW LEVEL SECURITY;

-- No client access — only service role backend
CREATE POLICY "rl_no_client_access"
    ON public.verification_rate_limits
    FOR ALL
    TO authenticated
    USING (false)
    WITH CHECK (false);

-- ---------------------------------------------------------------------------
-- account_status column on users table (if not already added)
-- ---------------------------------------------------------------------------

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'inactive'
    CHECK (account_status IN ('inactive', 'active', 'suspended'));

COMMENT ON COLUMN public.users.account_status
    IS 'Lifecycle state: inactive → active after dual verification. '
       'Only active accounts may access PHI endpoints.';

-- ---------------------------------------------------------------------------
-- Automated cleanup: purge expired/verified tokens older than 24 hours
-- Schedule this via pg_cron or Supabase Edge Function cron
-- ---------------------------------------------------------------------------

-- Example pg_cron job (requires pg_cron extension):
-- SELECT cron.schedule(
--     'cleanup-verification-tokens',
--     '0 * * * *',   -- every hour
--     $$
--     DELETE FROM public.verification_tokens
--     WHERE created_at < NOW() - INTERVAL '24 hours';
--
--     DELETE FROM public.verification_rate_limits
--     WHERE window_start < NOW() - INTERVAL '15 minutes';
--     $$
-- );
