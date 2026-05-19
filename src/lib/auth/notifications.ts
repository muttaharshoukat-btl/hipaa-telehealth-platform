// =============================================================================
// NOTIFICATION SERVICES
// Twilio SMS (HIPAA-eligible) & AWS SES Email dispatch.
//
// COMPLIANCE NOTE: Templates contain ZERO PHI or clinical vocabulary per
// HIPAA §164.530(c) — minimum necessary standard.
// The OTP/token itself carries no information about the user's health status,
// treatment, or identity beyond a transient numeric code.
// =============================================================================

// ---------------------------------------------------------------------------
// TWILIO SMS  — Phone OTP dispatch
// ---------------------------------------------------------------------------
// Uses Twilio's HIPAA-eligible Programmable Messaging product.
// Requires a signed BAA with Twilio before processing PHI-adjacent workloads.
// Reference: https://www.twilio.com/en-us/hipaa
// ---------------------------------------------------------------------------

interface TwilioConfig {
  accountSid: string;
  authToken: string;
  fromNumber: string; // E.164 format
  messagingServiceSid?: string; // Use Messaging Service for carrier trust scores
}

interface SmsDispatchResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

function getTwilioConfig(): TwilioConfig {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const fromNumber = process.env.TWILIO_FROM_NUMBER;

  if (!accountSid || !authToken || !fromNumber) {
    throw new Error("Missing Twilio environment configuration");
  }

  return {
    accountSid,
    authToken,
    fromNumber,
    messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID,
  };
}

/**
 * Dispatches a 6-digit OTP via Twilio Programmable SMS.
 *
 * HIPAA Template Rules enforced here:
 *   ✓ No patient name, DOB, diagnosis, or treatment details.
 *   ✓ App name is generic — does not imply healthcare context.
 *   ✓ Code is time-limited (communicated to user).
 *   ✓ "Do not share" instruction to reduce social engineering risk.
 */
export async function sendOtpSms(
  toPhone: string, // E.164 format
  otp: string
): Promise<SmsDispatchResult> {
  const config = getTwilioConfig();

  // PHI-free message template
  // NEVER include: name, DOB, appointment details, diagnosis, medication, provider info
  const messageBody =
    `Your verification code is: ${otp}\n\n` +
    `This code expires in 10 minutes. Do not share it with anyone.\n` +
    `If you did not request this code, please ignore this message.`;

  const credentials = Buffer.from(
    `${config.accountSid}:${config.authToken}`
  ).toString("base64");

  const body = new URLSearchParams({
    To: toPhone,
    Body: messageBody,
    // Prefer Messaging Service SID for improved deliverability & compliance logging
    ...(config.messagingServiceSid
      ? { MessagingServiceSid: config.messagingServiceSid }
      : { From: config.fromNumber }),
  });

  try {
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          "Authorization": `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded",
          // Twilio HIPAA endpoint header — required when BAA is in place
          "X-Twilio-Webhook-Enabled": "true",
        },
        body: body.toString(),
      }
    );

    const result = await response.json();

    if (!response.ok) {
      console.error("[twilio] SMS dispatch failed:", result.code, result.message);
      return {
        success: false,
        error: `Twilio error ${result.code}: ${result.message}`,
      };
    }

    // result.sid is the Twilio Message SID — safe to log (no PHI)
    return { success: true, messageId: result.sid };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[twilio] Fetch error:", message);
    return { success: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// AWS SES  — Email verification link dispatch
// ---------------------------------------------------------------------------
// Uses @aws-sdk/client-sesv2 with proper SigV4 signing.
// Requires a signed BAA with AWS and SES configured in a HIPAA-eligible region
// (us-east-1, us-west-2, eu-west-1 — verify at time of deployment).
// Reference: https://aws.amazon.com/compliance/hipaa-eligible-services-reference/
// ---------------------------------------------------------------------------

import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

interface SesConfig {
  region: string;
  fromAddress: string; // Must be a SES-verified identity
  fromName: string;
}

interface EmailDispatchResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

function getSesConfig(): SesConfig {
  const region = process.env.AWS_REGION;
  const fromAddress = process.env.SES_FROM_ADDRESS;
  const fromName = process.env.SES_FROM_NAME ?? "Account Verification";

  if (!region || !fromAddress) {
    throw new Error("Missing AWS SES environment configuration");
  }

  return { region, fromAddress, fromName };
}

/**
 * Dispatches an email verification link via AWS SES v2 with proper SigV4 signing.
 *
 * HIPAA Template Rules enforced here:
 *   ✓ Subject line does not reference health, treatment, or diagnosis.
 *   ✓ Body contains only the verification URL — no clinical context.
 *   ✓ Link encodes only the opaque token, not user identity or role.
 *   ✓ 10-minute expiry communicated to discourage forwarding.
 */
export async function sendVerificationEmail(
  toEmail: string,
  verificationToken: string
): Promise<EmailDispatchResult> {
  const config = getSesConfig();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://app.example.com";

  // Token is opaque hex — contains no PHI
  const verificationUrl = `${appUrl}/api/auth/verify-email?token=${verificationToken}`;

  // PHI-free email content
  const subject = "Verify your email address";

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
</head>
<body style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:32px 16px;color:#1a1a1a;">
  <h1 style="font-size:22px;font-weight:600;margin-bottom:8px;">Verify your email address</h1>
  <p style="color:#555;line-height:1.6;">
    Click the button below to verify your email address and complete account setup.
    This link expires in <strong>10 minutes</strong>.
  </p>
  <div style="margin:32px 0;">
    <a href="${verificationUrl}"
       style="background:#0f172a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:6px;font-weight:600;display:inline-block;">
      Verify Email Address
    </a>
  </div>
  <p style="color:#888;font-size:13px;line-height:1.5;">
    If you did not create an account, you can safely ignore this email.<br>
    Do not share this link with anyone.
  </p>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;">
  <p style="color:#aaa;font-size:11px;">
    This is an automated message. Please do not reply to this email.
  </p>
</body>
</html>`;

  const textBody =
    `Verify your email address\n\n` +
    `Click the link below to verify your email. This link expires in 10 minutes.\n\n` +
    `${verificationUrl}\n\n` +
    `If you did not create an account, ignore this email. Do not share this link.`;

  try {
    const client = new SESv2Client({
      region: config.region,
      // Credentials are picked up automatically from:
      // 1. AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY env vars
      // 2. IAM role (EC2/ECS/Lambda instance profile)
      // 3. AWS_SESSION_TOKEN if present (temporary STS credentials)
    });

    const command = new SendEmailCommand({
      FromEmailAddress: `${config.fromName} <${config.fromAddress}>`,
      Destination: { ToAddresses: [toEmail] },
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: "UTF-8" },
          Body: {
            Html: { Data: htmlBody, Charset: "UTF-8" },
            Text: { Data: textBody, Charset: "UTF-8" },
          },
        },
      },
      // ConfigurationSetName enables SES event tracking (delivery, bounce, complaint)
      ...(process.env.SES_CONFIGURATION_SET
        ? { ConfigurationSetName: process.env.SES_CONFIGURATION_SET }
        : {}),
    });

    const result = await client.send(command);
    return { success: true, messageId: result.MessageId };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[ses] SendEmail failed:", message);
    return { success: false, error: message };
  }
}
