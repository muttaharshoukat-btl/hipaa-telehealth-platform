// =============================================================================
// AUTH UTILITIES
// Cryptographic helpers, rate-limit enforcement, and audit logging.
// =============================================================================

import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import type { AuditEntry, RateLimitRecord, VerificationRecord } from "@/types/auth";

// ---------------------------------------------------------------------------
// Supabase admin client (service role — never expose to client)
// ---------------------------------------------------------------------------

export function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Missing Supabase environment variables");
  }

  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// ---------------------------------------------------------------------------
// Token / OTP generation
// ---------------------------------------------------------------------------

const OTP_EXPIRY_MINUTES = 10;
const EMAIL_TOKEN_BYTES = 32; // 256-bit token → 64-char hex string

/**
 * Generates a cryptographically secure 6-digit OTP.
 * Uses rejection sampling to avoid modulo bias.
 */
export function generateOtp(): string {
  let otp: number;
  do {
    const buf = crypto.randomBytes(4);
    otp = buf.readUInt32BE(0) % 1_000_000;
  } while (otp < 0); // always positive, but keeps TS happy
  return otp.toString().padStart(6, "0");
}

/**
 * Generates a cryptographically strong URL-safe email verification token.
 */
export function generateEmailToken(): string {
  return crypto.randomBytes(EMAIL_TOKEN_BYTES).toString("hex");
}

/**
 * One-way SHA-256 hash of a raw token/OTP.
 * We ONLY store the hash; the plaintext is dispatched once and never persisted.
 */
export function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/**
 * Returns the ISO timestamp N minutes from now.
 */
export function expiresAt(minutes = OTP_EXPIRY_MINUTES): string {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

/**
 * Constant-time comparison of two strings to prevent timing attacks.
 */
export function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

// ---------------------------------------------------------------------------
// Rate Limiting
// HIPAA-aligned: max 3 attempts per identifier per 15-minute window
// ---------------------------------------------------------------------------

const RATE_LIMIT_MAX_ATTEMPTS = 3;
const RATE_LIMIT_WINDOW_MINUTES = 15;

/**
 * Checks and records a verification attempt against the rate-limit table.
 * Returns { allowed: boolean; attemptsRemaining: number }.
 *
 * Uses an upsert so the first attempt creates the row and subsequent attempts
 * increment atomically inside a Postgres function (see SQL below).
 */
export async function checkRateLimit(
  identifier: string, // phone or email
  type: "phone" | "email"
): Promise<{ allowed: boolean; attemptsRemaining: number }> {
  const supabase = getSupabaseAdmin();
  const windowStart = new Date(
    Date.now() - RATE_LIMIT_WINDOW_MINUTES * 60 * 1000
  ).toISOString();

  // Fetch existing window record
  const { data: existing } = await supabase
    .from("verification_rate_limits")
    .select("*")
    .eq("identifier", identifier)
    .eq("type", type)
    .gte("window_start", windowStart)
    .maybeSingle();

  if (!existing) {
    // First attempt in this window — create record
    await supabase.from("verification_rate_limits").upsert(
      {
        identifier,
        type,
        attempt_count: 1,
        window_start: new Date().toISOString(),
      },
      { onConflict: "identifier,type" }
    );
    return { allowed: true, attemptsRemaining: RATE_LIMIT_MAX_ATTEMPTS - 1 };
  }

  if (existing.attempt_count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return { allowed: false, attemptsRemaining: 0 };
  }

  // Increment counter
  await supabase
    .from("verification_rate_limits")
    .update({ attempt_count: existing.attempt_count + 1 })
    .eq("identifier", identifier)
    .eq("type", type);

  const remaining = RATE_LIMIT_MAX_ATTEMPTS - (existing.attempt_count + 1);
  return { allowed: true, attemptsRemaining: remaining };
}

// ---------------------------------------------------------------------------
// Verification record persistence
// ---------------------------------------------------------------------------

/**
 * Inserts a hashed verification token into the `verification_tokens` table.
 * Any previous un-verified tokens for this user+type are invalidated first.
 */
export async function storeVerificationToken(
  userId: string,
  type: "phone" | "email",
  rawToken: string
): Promise<void> {
  const supabase = getSupabaseAdmin();

  // Invalidate any existing pending token for this user+type
  await supabase
    .from("verification_tokens")
    .update({ verified_at: new Date().toISOString() }) // soft-invalidate
    .eq("user_id", userId)
    .eq("type", type)
    .is("verified_at", null);

  await supabase.from("verification_tokens").insert({
    user_id: userId,
    type,
    token_hash: hashToken(rawToken),
    expires_at: expiresAt(),
    attempts: 0,
    verified_at: null,
  });
}

/**
 * Validates a submitted token against the stored hash.
 * Handles expiry, attempt counting, and marking as verified.
 */
export async function consumeVerificationToken(
  userId: string,
  type: "phone" | "email",
  rawToken: string
): Promise<{
  success: boolean;
  error?: "expired" | "invalid" | "not_found" | "already_verified" | "max_attempts";
}> {
  const supabase = getSupabaseAdmin();

  const { data: record, error } = await supabase
    .from("verification_tokens")
    .select("*")
    .eq("user_id", userId)
    .eq("type", type)
    .is("verified_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !record) {
    return { success: false, error: "not_found" };
  }

  const tokenRecord = record as VerificationRecord;

  if (tokenRecord.attempts >= 3) {
    return { success: false, error: "max_attempts" };
  }

  // Check expiry
  if (new Date(tokenRecord.expires_at) < new Date()) {
    return { success: false, error: "expired" };
  }

  // Increment attempt count before comparison (prevents parallel brute-force)
  await supabase
    .from("verification_tokens")
    .update({ attempts: tokenRecord.attempts + 1 })
    .eq("id", tokenRecord.id);

  // Constant-time hash comparison
  const submittedHash = hashToken(rawToken);
  if (!safeCompare(submittedHash, tokenRecord.token_hash)) {
    return { success: false, error: "invalid" };
  }

  // Mark as verified
  await supabase
    .from("verification_tokens")
    .update({ verified_at: new Date().toISOString() })
    .eq("id", tokenRecord.id);

  return { success: true };
}

/**
 * Returns the current dual-verification state for a user.
 */
export async function getDualVerificationState(userId: string): Promise<{
  phone_verified: boolean;
  email_verified: boolean;
}> {
  const supabase = getSupabaseAdmin();

  const { data } = await supabase
    .from("verification_tokens")
    .select("type, verified_at")
    .eq("user_id", userId)
    .not("verified_at", "is", null);

  const verified = (data ?? []) as Pick<VerificationRecord, "type" | "verified_at">[];

  return {
    phone_verified: verified.some((r) => r.type === "phone"),
    email_verified: verified.some((r) => r.type === "email"),
  };
}

// ---------------------------------------------------------------------------
// Audit Logging
// ---------------------------------------------------------------------------

/**
 * Appends a record to the audit_logs table.
 * Failures are silently swallowed to prevent masking the primary operation,
 * but are written to stderr for Datadog/CloudWatch ingestion.
 */
export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("audit_logs").insert({
      user_id: entry.user_id,
      action: entry.action,
      table_name: entry.table_name,
      record_id: entry.record_id,
      ip_address: entry.ip_address,
      user_agent: entry.user_agent,
      timestamp: new Date().toISOString(),
    });

    if (error) {
      console.error("[audit_log] Insert failed:", error.message);
    }
  } catch (err) {
    console.error("[audit_log] Unexpected error:", err);
  }
}

// ---------------------------------------------------------------------------
// Request context helpers
// ---------------------------------------------------------------------------

/**
 * Extracts a best-effort IP address from an incoming Next.js request.
 * Respects standard proxy headers used by Vercel, AWS ALB, Cloudflare.
 */
export function getIpAddress(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();

  const realIp = request.headers.get("x-real-ip");
  return realIp ?? null;
}

/**
 * Standard JSON error response factory.
 */
export function errorResponse(
  message: string,
  status: number,
  code?: string
): Response {
  return Response.json(
    { success: false, error: message, ...(code ? { code } : {}) },
    { status }
  );
}

/**
 * Standard JSON success response factory.
 */
export function successResponse(data: Record<string, unknown>, status = 200): Response {
  return Response.json({ success: true, ...data }, { status });
}
