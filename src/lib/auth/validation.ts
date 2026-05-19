// =============================================================================
// VALIDATION SCHEMAS (Zod)
// Server-side input validation for all auth route handlers.
// =============================================================================

import { z } from "zod";

// E.164 phone format: +[country code][number], 7-15 digits after the +
const e164Regex = /^\+[1-9]\d{6,14}$/;

// Minimum password requirements aligned with NIST SP 800-63B
// (length over complexity — minimum 12 chars, max 128)
const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .max(128, "Password must not exceed 128 characters")
  .refine(
    (pw) => /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /\d/.test(pw),
    "Password must contain uppercase, lowercase, and a number"
  );

export const SignupSchema = z.object({
  email: z
    .string()
    .email("Invalid email address")
    .max(254, "Email too long")
    .toLowerCase()
    .trim(),
  phone: z
    .string()
    .regex(e164Regex, "Phone must be in E.164 format (e.g. +12125551234)"),
  password: passwordSchema,
  role: z.enum(["doctor", "patient"], {
    errorMap: () => ({ message: "Role must be 'doctor' or 'patient'" }),
  }),
  first_name: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z\s'-]+$/, "First name contains invalid characters")
    .trim(),
  last_name: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z\s'-]+$/, "Last name contains invalid characters")
    .trim(),
  organization_id: z.string().uuid("Invalid organization ID"),
});

export const VerifyOtpSchema = z.object({
  user_id: z.string().uuid("Invalid user ID"),
  otp: z
    .string()
    .length(6, "OTP must be exactly 6 digits")
    .regex(/^\d{6}$/, "OTP must contain only digits"),
});

export const VerifyEmailSchema = z.object({
  token: z
    .string()
    .length(64, "Invalid token format")
    .regex(/^[a-f0-9]+$/, "Invalid token characters"),
});

export type SignupInput = z.infer<typeof SignupSchema>;
export type VerifyOtpInput = z.infer<typeof VerifyOtpSchema>;
export type VerifyEmailInput = z.infer<typeof VerifyEmailSchema>;
