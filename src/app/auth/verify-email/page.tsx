"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";

const STATUS_CONFIG: Record<string, { title: string; message: string; color: "teal" | "red" | "amber" }> = {
  invalid: {
    title: "Invalid link",
    message: "This verification link is invalid or has already been used. Please request a new one.",
    color: "red",
  },
  expired: {
    title: "Link expired",
    message: "This verification link has expired (links are valid for 10 minutes). Please request a new one.",
    color: "amber",
  },
  rate_limited: {
    title: "Too many attempts",
    message: "You have exceeded the maximum number of verification attempts. Please wait 15 minutes and try again.",
    color: "amber",
  },
  max_attempts: {
    title: "Too many attempts",
    message: "Maximum verification attempts reached. Please contact support to request a new link.",
    color: "amber",
  },
  already_verified: {
    title: "Already verified",
    message: "Your email has already been verified. Please sign in.",
    color: "teal",
  },
  activation_error: {
    title: "Activation error",
    message: "Email verified but account activation failed. Please contact support.",
    color: "red",
  },
  success: {
    title: "Email verified",
    message: "Your email address has been verified. Please also verify your phone number to activate your account.",
    color: "teal",
  },
};

const COLOR_CLASSES = {
  teal: { border: "border-teal-500/20", bg: "bg-teal-500/10", text: "text-teal-400" },
  red:  { border: "border-red-500/20",  bg: "bg-red-500/10",  text: "text-red-400"  },
  amber:{ border: "border-amber-500/20",bg: "bg-amber-500/10",text: "text-amber-400"},
};

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const status = searchParams.get("status") ?? "invalid";
  const phonePending = searchParams.get("phone_pending") === "true";

  const config = STATUS_CONFIG[status] ?? STATUS_CONFIG.invalid;
  const cls = COLOR_CLASSES[config.color];

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4">
      <div className="w-full max-w-sm text-center">
        <div className={`p-6 rounded-xl border ${cls.bg} ${cls.border} mb-6`}>
          <h1 className={`text-lg font-bold mb-2 ${cls.text}`}>{config.title}</h1>
          <p className="text-slate-300 text-sm leading-relaxed">
            {phonePending
              ? "Your email is verified. Please also check your phone for the SMS verification code."
              : config.message}
          </p>
        </div>
        <Link href="/login" className="inline-block text-sm text-teal-400 hover:text-teal-300 transition-colors">
          ← Back to sign in
        </Link>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-teal-400 border-t-transparent animate-spin" />
      </div>
    }>
      <VerifyEmailContent />
    </Suspense>
  );
}
