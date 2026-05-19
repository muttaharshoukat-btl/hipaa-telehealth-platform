"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

// Demo credentials — hardcoded, no backend needed
const DEMO_USERS = [
  {
    email: "doctor@demo.com",
    password: "demo1234",
    role: "doctor" as const,
    name: "Dr. Sarah Chen",
    redirect: "/doctor/dashboard",
  },
  {
    email: "patient@demo.com",
    password: "demo1234",
    role: "patient" as const,
    name: "Alex Johnson",
    redirect: "/patient/intake/demo-session-001",
  },
];

const REASON_MESSAGES: Record<string, string> = {
  session_expired: "Your session has expired. Please sign in again.",
  inactivity_timeout: "You were signed out due to inactivity.",
  no_session: "Please sign in to continue.",
  unauthorized: "You don't have permission to access that page.",
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reason = searchParams.get("reason");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleLogin(email: string, password: string) {
    setError(null);
    setLoading(true);

    // Simulate a brief loading state
    setTimeout(() => {
      const user = DEMO_USERS.find(
        (u) => u.email === email.trim().toLowerCase() && u.password === password
      );

      if (!user) {
        setError("Invalid email or password.");
        setLoading(false);
        return;
      }

      // Save demo session to localStorage
      localStorage.setItem(
        "hipaa_demo_session",
        JSON.stringify({ role: user.role, name: user.name, email: user.email })
      );

      router.push(user.redirect);
    }, 600);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    handleLogin(email, password);
  }

  function quickLogin(user: (typeof DEMO_USERS)[number]) {
    setEmail(user.email);
    setPassword(user.password);
    handleLogin(user.email, user.password);
  }

  return (
    <div className="min-h-screen bg-blue-50 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center h-12 w-12 rounded-xl bg-blue-600 mb-4 shadow-md">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-6 w-6 text-white">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <h1 className="text-xl font-bold text-gray-900">Telehealth Platform</h1>
          <p className="text-gray-500 text-sm mt-1">Sign in to your account</p>
        </div>

        {/* Reason banner */}
        {reason && REASON_MESSAGES[reason] && (
          <div className="mb-4 px-4 py-3 bg-amber-500/10 border border-amber-500/20 rounded-lg">
            <p className="text-amber-400 text-sm">{REASON_MESSAGES[reason]}</p>
          </div>
        )}

        {/* Login form */}
        <form onSubmit={handleSubmit} className="space-y-4 bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
          <div>
            <label htmlFor="email" className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Email address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-gray-50 border border-gray-200 rounded-lg px-4 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-gray-50 border border-gray-200 rounded-lg px-4 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors"
              placeholder="••••••••"
            />
          </div>

          {error && <p className="text-red-500 text-sm">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-lg text-sm transition-colors"
          >
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>

        {/* Demo quick-login */}
        <div className="mt-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex-1 h-px bg-gray-200" />
            <span className="text-gray-400 text-xs font-mono tracking-widest uppercase">Demo accounts</span>
            <div className="flex-1 h-px bg-gray-200" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            {DEMO_USERS.map((user) => (
              <button
                key={user.email}
                onClick={() => quickLogin(user)}
                disabled={loading}
                className="flex flex-col items-center gap-1.5 px-3 py-3 bg-white border border-gray-200 hover:border-blue-400 hover:bg-blue-50 rounded-xl text-center transition-all disabled:opacity-50 group shadow-sm"
              >
                <div className="h-8 w-8 rounded-lg flex items-center justify-center bg-blue-500/10 border border-blue-500/20">
                  {user.role === "doctor" ? (
                    <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4 text-blue-600">
                      <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4 text-blue-600">
                      <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                    </svg>
                  )}
                </div>
                <span className="text-xs font-semibold text-gray-700 group-hover:text-blue-700 transition-colors">
                  {user.role === "doctor" ? "Clinician" : "Patient"}
                </span>
                <span className="text-[10px] text-gray-400 font-mono">{user.email}</span>
              </button>
            ))}
          </div>
          <p className="text-center text-gray-400 text-[11px] mt-3 font-mono">
            Password for both: demo1234
          </p>
        </div>

        <p className="text-center text-gray-300 text-[10px] mt-6 font-mono">
          ENCRYPTED · HIPAA COMPLIANT · DEMO ONLY
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-blue-50 flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}
