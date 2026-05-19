// =============================================================================
// POST /api/auth/signup
// Initializes a user account in 'inactive' state and dispatches dual
// verification (phone OTP + email token) simultaneously.
//
// HIPAA Controls:
//   §164.312(a)(2)(i)  — Unique user identification
//   §164.312(d)        — Authentication (MFA initialization)
//   §164.312(b)        — Audit controls
// =============================================================================

import { NextRequest } from "next/server";
import { SignupSchema } from "@/lib/auth/validation";
import {
  getSupabaseAdmin,
  generateOtp,
  generateEmailToken,
  storeVerificationToken,
  checkRateLimit,
  writeAuditLog,
  getIpAddress,
  errorResponse,
  successResponse,
} from "@/lib/auth/utils";
import { sendOtpSms, sendVerificationEmail } from "@/lib/auth/notifications";

export async function POST(request: NextRequest): Promise<Response> {
  const ip = getIpAddress(request);
  const userAgent = request.headers.get("user-agent");

  // ---------------------------------------------------------------------------
  // 1. Parse & validate input
  // ---------------------------------------------------------------------------
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parseResult = SignupSchema.safeParse(body);
  if (!parseResult.success) {
    return errorResponse(
      parseResult.error.errors.map((e) => e.message).join("; "),
      422,
      "VALIDATION_ERROR"
    );
  }

  const { email, phone, password, role, first_name, last_name, organization_id } =
    parseResult.data;

  // ---------------------------------------------------------------------------
  // 2. Rate-limit check on both identifiers before any DB writes
  // ---------------------------------------------------------------------------
  const [emailLimit, phoneLimit] = await Promise.all([
    checkRateLimit(email, "email"),
    checkRateLimit(phone, "phone"),
  ]);

  if (!emailLimit.allowed || !phoneLimit.allowed) {
    await writeAuditLog({
      user_id: null,
      action: "SIGNUP_RATE_LIMITED",
      table_name: "users",
      record_id: null,
      ip_address: ip,
      user_agent: userAgent,
    });

    return errorResponse(
      "Too many registration attempts. Please try again in 15 minutes.",
      429,
      "RATE_LIMITED"
    );
  }

  // ---------------------------------------------------------------------------
  // 3. Verify the organization exists and is active
  // ---------------------------------------------------------------------------
  const supabase = getSupabaseAdmin();

  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .select("id")
    .eq("id", organization_id)
    .maybeSingle();

  if (orgError || !org) {
    return errorResponse("Organization not found", 404, "ORG_NOT_FOUND");
  }

  // ---------------------------------------------------------------------------
  // 4. Check for duplicate email or phone
  // ---------------------------------------------------------------------------
  const { data: existingUser } = await supabase
    .from("users")
    .select("id, email, phone")
    .or(`email.eq.${email},phone.eq.${phone}`)
    .maybeSingle();

  if (existingUser) {
    // Generic message — do not reveal which field conflicts (enumeration defense)
    await writeAuditLog({
      user_id: null,
      action: "SIGNUP_DUPLICATE_IDENTITY",
      table_name: "users",
      record_id: null,
      ip_address: ip,
      user_agent: userAgent,
    });

    return errorResponse(
      "An account with this information already exists.",
      409,
      "DUPLICATE_IDENTITY"
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Create Supabase Auth user (inactive, email_confirm bypassed — we handle it)
  // ---------------------------------------------------------------------------
  const { data: authData, error: authError } =
    await supabase.auth.admin.createUser({
      email,
      password,
      phone,
      email_confirm: false, // We manage confirmation manually
      phone_confirm: false,
      user_metadata: {
        first_name,
        last_name,
        role,
        organization_id,
        account_status: "inactive",
      },
    });

  if (authError || !authData.user) {
    console.error("[signup] Auth user creation failed:", authError?.message);
    return errorResponse("Account creation failed. Please try again.", 500, "AUTH_ERROR");
  }

  const userId = authData.user.id;

  // ---------------------------------------------------------------------------
  // 6. Insert public user profile row
  // ---------------------------------------------------------------------------
  const { error: profileError } = await supabase.from("users").insert({
    id: userId,
    organization_id,
    role,
    email, // Encrypted at app layer in production (see hipaa_schema.sql notes)
    phone,
    first_name,
    last_name,
    multi_factor_enabled: false,
    account_status: "inactive",
  });

  if (profileError) {
    // Rollback: delete the auth user to prevent orphaned records
    await supabase.auth.admin.deleteUser(userId);
    console.error("[signup] Profile insert failed:", profileError.message);
    return errorResponse("Account setup failed. Please try again.", 500, "PROFILE_ERROR");
  }

  // ---------------------------------------------------------------------------
  // 7. Generate tokens
  // ---------------------------------------------------------------------------
  const otp = generateOtp();
  const emailToken = generateEmailToken();

  // Store hashed versions — plaintext is never persisted
  await Promise.all([
    storeVerificationToken(userId, "phone", otp),
    storeVerificationToken(userId, "email", emailToken),
  ]);

  // ---------------------------------------------------------------------------
  // 8. Dispatch dual verification simultaneously
  // ---------------------------------------------------------------------------
  const [smsResult, emailResult] = await Promise.allSettled([
    sendOtpSms(phone, otp),
    sendVerificationEmail(email, emailToken),
  ]);

  const smsSuccess =
    smsResult.status === "fulfilled" && smsResult.value.success;
  const emailSuccess =
    emailResult.status === "fulfilled" && emailResult.value.success;

  if (!smsSuccess || !emailSuccess) {
    // Log dispatch failures for ops alerting — do not expose provider details
    if (!smsSuccess) {
      console.error(
        "[signup] SMS dispatch failed for user:",
        userId,
        smsResult.status === "fulfilled" ? smsResult.value.error : "Promise rejected"
      );
    }
    if (!emailSuccess) {
      console.error(
        "[signup] Email dispatch failed for user:",
        userId,
        emailResult.status === "fulfilled"
          ? emailResult.value.error
          : "Promise rejected"
      );
    }

    // Attempt cleanup — leave user in inactive state so they can retry
    await writeAuditLog({
      user_id: userId,
      action: "SIGNUP_VERIFICATION_DISPATCH_FAILED",
      table_name: "users",
      record_id: userId,
      ip_address: ip,
      user_agent: userAgent,
    });

    return errorResponse(
      "Account created but verification messages could not be sent. " +
        "Please contact support.",
      500,
      "DISPATCH_ERROR"
    );
  }

  // ---------------------------------------------------------------------------
  // 9. Audit log — successful signup
  // ---------------------------------------------------------------------------
  await writeAuditLog({
    user_id: userId,
    action: "SIGNUP_INITIATED",
    table_name: "users",
    record_id: userId,
    ip_address: ip,
    user_agent: userAgent,
  });

  // ---------------------------------------------------------------------------
  // 10. Return success — NEVER echo back PII, tokens, or OTP
  // ---------------------------------------------------------------------------
  return successResponse(
    {
      message:
        "Account created. Please verify your phone number and email address " +
        "to activate your account.",
      user_id: userId,
      verification_required: {
        phone: true,
        email: true,
      },
      // Inform client of expiry so it can render a countdown
      expires_in_seconds: 600,
    },
    201
  );
}
