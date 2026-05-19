// =============================================================================
// AUTH TYPES — Signup & Verification Flow
// =============================================================================

export type UserRole = "doctor" | "patient";

export type VerificationStatus = "pending" | "verified" | "expired" | "failed";

export type AccountStatus = "inactive" | "active" | "suspended";

// ---------------------------------------------------------------------------
// Request Payloads
// ---------------------------------------------------------------------------

export interface SignupRequest {
  email: string;
  phone: string; // E.164 format: +1XXXXXXXXXX
  password: string;
  role: UserRole;
  first_name: string;
  last_name: string;
  organization_id: string;
}

export interface VerifyOtpRequest {
  user_id: string;
  otp: string; // 6-digit numeric string
}

export interface VerifyEmailRequest {
  token: string; // URL query param
}

// ---------------------------------------------------------------------------
// DB Row Shapes  (matches schema from hipaa_schema.sql)
// ---------------------------------------------------------------------------

export interface VerificationRecord {
  id: string;
  user_id: string;
  type: "phone" | "email";
  token_hash: string; // SHA-256 of the raw token — never store plaintext
  expires_at: string; // ISO timestamp
  attempts: number;
  verified_at: string | null;
  created_at: string;
}

export interface RateLimitRecord {
  identifier: string; // phone or email
  attempt_count: number;
  window_start: string; // ISO timestamp
}

// ---------------------------------------------------------------------------
// Internal Results
// ---------------------------------------------------------------------------

export interface VerificationResult {
  success: boolean;
  error?: "expired" | "invalid" | "rate_limited" | "already_verified" | "not_found";
  attemptsRemaining?: number;
}

export interface DualVerificationState {
  phone_verified: boolean;
  email_verified: boolean;
}

// ---------------------------------------------------------------------------
// Audit Log Entry
// ---------------------------------------------------------------------------

export interface AuditEntry {
  user_id: string | null;
  action: string;
  table_name: string;
  record_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
}
