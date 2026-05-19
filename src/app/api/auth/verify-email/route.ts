// =============================================================================
// GET /api/auth/verify-email?token=<hex_token>
// Validates the email verification token from the link dispatched by SES.
// If both email AND phone are now verified, upgrades account to 'active'.
//
// This is a GET handler because it is triggered by a link click in the user's
// email client — no POST body is available in that context.
//
// HIPAA Controls:
//   §164.312(d)   — Authentication
//   §164.312(b)   — Audit controls (all attempts logged)
//
// Security note: The token is a 64-char hex string (256-bit entropy).
// It is never logged, cached, or reflected in response bodies.
// =============================================================================

import { NextRequest } from "next/server";
import { VerifyEmailSchema } from "@/lib/auth/validation";
import {
  getSupabaseAdmin,
  consumeVerificationToken,
  getDualVerificationState,
  checkRateLimit,
  writeAuditLog,
  getIpAddress,
  errorResponse,
  successResponse,
} from "@/lib/auth/utils";

export async function GET(request: NextRequest): Promise<Response> {
  const ip = getIpAddress(request);
  const userAgent = request.headers.get("user-agent");
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://app.example.com";

  // ---------------------------------------------------------------------------
  // 1. Extract & validate token from query params
  // ---------------------------------------------------------------------------
  const { searchParams } = new URL(request.url);
  const rawToken = searchParams.get("token");

  const parseResult = VerifyEmailSchema.safeParse({ token: rawToken });
  if (!parseResult.success) {
    // Redirect to client error page — do not reflect raw token in response
    return Response.redirect(`${appUrl}/auth/verify-email?status=invalid`, 302);
  }

  const { token } = parseResult.data;

  // ---------------------------------------------------------------------------
  // 2. Resolve user_id from the token hash BEFORE rate-limit check.
  //    We look up the token row directly by its hash to get the user_id,
  //    then apply rate-limiting against that user_id.
  //
  //    This prevents an attacker from burning rate-limit windows on arbitrary
  //    user IDs they don't control.
  // ---------------------------------------------------------------------------
  const supabase = getSupabaseAdmin();
  const crypto = await import("crypto");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  const { data: tokenRow } = await supabase
    .from("verification_tokens")
    .select("user_id, expires_at, verified_at, attempts")
    .eq("token_hash", tokenHash)
    .eq("type", "email")
    .maybeSingle();

  if (!tokenRow) {
    await writeAuditLog({
      user_id: null,
      action: "EMAIL_VERIFY_TOKEN_NOT_FOUND",
      table_name: "verification_tokens",
      record_id: null,
      ip_address: ip,
      user_agent: userAgent,
    });
    return Response.redirect(`${appUrl}/auth/verify-email?status=invalid`, 302);
  }

  const userId = tokenRow.user_id as string;

  // ---------------------------------------------------------------------------
  // 3. Rate-limit check (keyed on user_id)
  // ---------------------------------------------------------------------------
  const rateLimit = await checkRateLimit(userId, "email");

  if (!rateLimit.allowed) {
    await writeAuditLog({
      user_id: userId,
      action: "EMAIL_VERIFY_RATE_LIMITED",
      table_name: "verification_tokens",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });

    return Response.redirect(
      `${appUrl}/auth/verify-email?status=rate_limited`,
      302
    );
  }

  // ---------------------------------------------------------------------------
  // 4. Validate token (expiry + attempt count + hash comparison)
  // ---------------------------------------------------------------------------
  const result = await consumeVerificationToken(userId, "email", token);

  if (!result.success) {
    const statusMap: Record<string, string> = {
      expired: "expired",
      invalid: "invalid",
      not_found: "invalid",
      max_attempts: "max_attempts",
      already_verified: "already_verified",
    };

    await writeAuditLog({
      user_id: userId,
      action: `EMAIL_VERIFY_FAILED:${result.error?.toUpperCase()}`,
      table_name: "verification_tokens",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });

    const status = statusMap[result.error ?? "invalid"] ?? "invalid";
    return Response.redirect(
      `${appUrl}/auth/verify-email?status=${status}`,
      302
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Email verified — check dual-verification state
  // ---------------------------------------------------------------------------
  const verificationState = await getDualVerificationState(userId);

  // ---------------------------------------------------------------------------
  // 6. If both phone + email verified, activate the account
  // ---------------------------------------------------------------------------
  if (verificationState.phone_verified && verificationState.email_verified) {
    const { error: activationError } = await supabase
      .from("users")
      .update({
        account_status: "active",
        multi_factor_enabled: true,
      })
      .eq("id", userId);

    if (activationError) {
      console.error(
        "[verify-email] Account activation failed:",
        activationError.message
      );

      await writeAuditLog({
        user_id: userId,
        action: "ACCOUNT_ACTIVATION_FAILED",
        table_name: "users",
        record_id: userId,
        ip_address: ip,
        user_agent: userAgent,
      });

      return Response.redirect(
        `${appUrl}/auth/verify-email?status=activation_error`,
        302
      );
    }

    // Confirm email in Supabase Auth
    await supabase.auth.admin.updateUserById(userId, {
      email_confirm: true,
    });

    await writeAuditLog({
      user_id: userId,
      action: "ACCOUNT_ACTIVATED",
      table_name: "users",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });

    // Redirect to login with success indicator
    return Response.redirect(
      `${appUrl}/auth/login?verified=true&activated=true`,
      302
    );
  }

  // ---------------------------------------------------------------------------
  // 7. Email verified but phone still pending
  // ---------------------------------------------------------------------------
  await writeAuditLog({
    user_id: userId,
    action: "EMAIL_VERIFY_SUCCESS",
    table_name: "verification_tokens",
    record_id: userId,
    ip_address: ip,
    user_agent: userAgent,
  });

  return Response.redirect(
    `${appUrl}/auth/verify-email?status=success&phone_pending=${!verificationState.phone_verified}`,
    302
  );
}

// ---------------------------------------------------------------------------
// API version — for cases where the frontend handles the redirect itself
// (e.g., single-page apps that intercept the token in a client route)
// ---------------------------------------------------------------------------
export async function POST(request: NextRequest): Promise<Response> {
  const ip = getIpAddress(request);
  const userAgent = request.headers.get("user-agent");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parseResult = VerifyEmailSchema.safeParse(body);
  if (!parseResult.success) {
    return errorResponse("Invalid token format", 422, "VALIDATION_ERROR");
  }

  const { token } = parseResult.data;
  const crypto = await import("crypto");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  const supabase = getSupabaseAdmin();

  const { data: tokenRow } = await supabase
    .from("verification_tokens")
    .select("user_id")
    .eq("token_hash", tokenHash)
    .eq("type", "email")
    .maybeSingle();

  if (!tokenRow) {
    return errorResponse("Invalid or expired token.", 400, "TOKEN_INVALID");
  }

  const userId = tokenRow.user_id as string;
  const rateLimit = await checkRateLimit(userId, "email");

  if (!rateLimit.allowed) {
    await writeAuditLog({
      user_id: userId,
      action: "EMAIL_VERIFY_RATE_LIMITED",
      table_name: "verification_tokens",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });
    return errorResponse(
      "Too many attempts. Please wait 15 minutes.",
      429,
      "RATE_LIMITED"
    );
  }

  const result = await consumeVerificationToken(userId, "email", token);

  if (!result.success) {
    await writeAuditLog({
      user_id: userId,
      action: `EMAIL_VERIFY_FAILED:${result.error?.toUpperCase()}`,
      table_name: "verification_tokens",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });

    const messages: Record<string, string> = {
      expired: "This verification link has expired. Please request a new one.",
      invalid: "Invalid verification link.",
      max_attempts: "Too many failed attempts. Request a new link.",
    };

    return errorResponse(
      messages[result.error ?? "invalid"] ?? "Verification failed.",
      400,
      `EMAIL_${result.error?.toUpperCase()}`
    );
  }

  const verificationState = await getDualVerificationState(userId);

  if (verificationState.phone_verified && verificationState.email_verified) {
    await supabase
      .from("users")
      .update({ account_status: "active", multi_factor_enabled: true })
      .eq("id", userId);

    await supabase.auth.admin.updateUserById(userId, { email_confirm: true });

    await writeAuditLog({
      user_id: userId,
      action: "ACCOUNT_ACTIVATED",
      table_name: "users",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });

    return successResponse({
      message: "Email verified. Your account is now active.",
      account_status: "active",
      verification_state: { phone_verified: true, email_verified: true },
    });
  }

  await writeAuditLog({
    user_id: userId,
    action: "EMAIL_VERIFY_SUCCESS",
    table_name: "verification_tokens",
    record_id: userId,
    ip_address: ip,
    user_agent: userAgent,
  });

  return successResponse({
    message: "Email verified. Please also verify your phone number.",
    account_status: "inactive",
    verification_state: {
      phone_verified: verificationState.phone_verified,
      email_verified: true,
    },
  });
}
