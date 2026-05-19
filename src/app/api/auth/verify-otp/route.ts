// =============================================================================
// POST /api/auth/verify-otp
// Validates the 6-digit phone OTP. If both phone AND email are now verified,
// upgrades the account status to 'active' and enables MFA flag.
//
// HIPAA Controls:
//   §164.312(d)   — Authentication
//   §164.312(b)   — Audit controls (all attempts logged)
// =============================================================================

import { NextRequest } from "next/server";
import { VerifyOtpSchema } from "@/lib/auth/validation";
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

export async function POST(request: NextRequest): Promise<Response> {
  const ip = getIpAddress(request);
  const userAgent = request.headers.get("user-agent");

  // ---------------------------------------------------------------------------
  // 1. Parse & validate
  // ---------------------------------------------------------------------------
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parseResult = VerifyOtpSchema.safeParse(body);
  if (!parseResult.success) {
    return errorResponse(
      parseResult.error.errors.map((e) => e.message).join("; "),
      422,
      "VALIDATION_ERROR"
    );
  }

  const { user_id, otp } = parseResult.data;

  // ---------------------------------------------------------------------------
  // 2. Resolve user's phone for rate-limit keying
  //    (rate-limit on user_id to prevent account enumeration via phone lookup)
  // ---------------------------------------------------------------------------
  const supabase = getSupabaseAdmin();

  const { data: userRow, error: userError } = await supabase
    .from("users")
    .select("id, phone, email, account_status")
    .eq("id", user_id)
    .maybeSingle();

  if (userError || !userRow) {
    // Intentionally vague — don't confirm whether user_id exists
    await writeAuditLog({
      user_id: null,
      action: "OTP_VERIFY_USER_NOT_FOUND",
      table_name: "users",
      record_id: user_id,
      ip_address: ip,
      user_agent: userAgent,
    });
    return errorResponse("Verification failed.", 400, "INVALID_REQUEST");
  }

  // ---------------------------------------------------------------------------
  // 3. Reject if account is already active (replay / repeat submission)
  // ---------------------------------------------------------------------------
  if (userRow.account_status === "active") {
    return errorResponse("Account is already verified.", 409, "ALREADY_ACTIVE");
  }

  if (userRow.account_status === "suspended") {
    return errorResponse("Account is suspended. Contact support.", 403, "SUSPENDED");
  }

  // ---------------------------------------------------------------------------
  // 4. Rate-limit: key on user_id to avoid per-phone enumeration
  // ---------------------------------------------------------------------------
  const rateLimit = await checkRateLimit(user_id, "phone");

  if (!rateLimit.allowed) {
    await writeAuditLog({
      user_id,
      action: "OTP_VERIFY_RATE_LIMITED",
      table_name: "verification_tokens",
      record_id: user_id,
      ip_address: ip,
      user_agent: userAgent,
    });

    return errorResponse(
      "Too many verification attempts. Please wait 15 minutes before trying again.",
      429,
      "RATE_LIMITED"
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Validate OTP (constant-time hash comparison + expiry + attempt count)
  // ---------------------------------------------------------------------------
  const result = await consumeVerificationToken(user_id, "phone", otp);

  if (!result.success) {
    const errorMessages: Record<string, string> = {
      expired: "The verification code has expired. Please request a new one.",
      invalid: "Invalid verification code. Please check and try again.",
      not_found: "No verification code found. Please request a new one.",
      max_attempts:
        "Maximum attempts reached for this code. Please request a new one.",
    };

    await writeAuditLog({
      user_id,
      action: `OTP_VERIFY_FAILED:${result.error?.toUpperCase()}`,
      table_name: "verification_tokens",
      record_id: user_id,
      ip_address: ip,
      user_agent: userAgent,
    });

    return errorResponse(
      errorMessages[result.error ?? "invalid"] ?? "Verification failed.",
      400,
      `OTP_${result.error?.toUpperCase()}`
    );
  }

  // ---------------------------------------------------------------------------
  // 6. OTP verified — check dual-verification state
  // ---------------------------------------------------------------------------
  const verificationState = await getDualVerificationState(user_id);

  // ---------------------------------------------------------------------------
  // 7. If both phone + email verified, activate the account
  // ---------------------------------------------------------------------------
  if (verificationState.phone_verified && verificationState.email_verified) {
    const { error: activationError } = await supabase
      .from("users")
      .update({
        account_status: "active",
        multi_factor_enabled: true,
      })
      .eq("id", user_id);

    if (activationError) {
      console.error("[verify-otp] Account activation failed:", activationError.message);
      // OTP is valid but activation failed — log and return 500
      await writeAuditLog({
        user_id,
        action: "ACCOUNT_ACTIVATION_FAILED",
        table_name: "users",
        record_id: user_id,
        ip_address: ip,
        user_agent: userAgent,
      });
      return errorResponse(
        "Verification succeeded but account activation failed. Contact support.",
        500,
        "ACTIVATION_ERROR"
      );
    }

    // Also confirm phone in Supabase Auth
    await supabase.auth.admin.updateUserById(user_id, {
      phone_confirm: true,
    });

    await writeAuditLog({
      user_id,
      action: "ACCOUNT_ACTIVATED",
      table_name: "users",
      record_id: user_id,
      ip_address: ip,
      user_agent: userAgent,
    });

    return successResponse({
      message: "Phone verified. Your account is now active.",
      account_status: "active",
      verification_state: {
        phone_verified: true,
        email_verified: true,
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Phone verified but email still pending
  // ---------------------------------------------------------------------------
  await writeAuditLog({
    user_id,
    action: "OTP_VERIFY_SUCCESS",
    table_name: "verification_tokens",
    record_id: user_id,
    ip_address: ip,
    user_agent: userAgent,
  });

  return successResponse({
    message: "Phone verified successfully. Please also verify your email address.",
    account_status: "inactive",
    verification_state: {
      phone_verified: true,
      email_verified: verificationState.email_verified,
    },
  });
}
