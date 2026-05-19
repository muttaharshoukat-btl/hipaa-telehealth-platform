"use client";

import { useEffect, useState, ComponentType } from "react";
import { useRouter } from "next/navigation";

export type AllowedRole = "admin" | "doctor" | "patient";

interface GuardState {
  status: "loading" | "authorized" | "unauthorized";
}

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

function getDemoSession(): { role: string; name: string } | null {
  try {
    const raw = localStorage.getItem("hipaa_demo_session");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function withRoleGuard<P extends object>(
  WrappedComponent: ComponentType<P>,
  requiredRole: AllowedRole
) {
  function GuardedComponent(props: P) {
    const router = useRouter();
    const [guard, setGuard] = useState<GuardState>({ status: "loading" });

    useEffect(() => {
      if (DEMO_MODE) {
        const session = getDemoSession();

        if (!session) {
          router.replace("/login?reason=no_session");
          return;
        }

        if (session.role !== requiredRole) {
          // Send to their correct screen
          router.replace(
            session.role === "doctor"
              ? "/doctor/dashboard"
              : "/patient/intake/demo-session-001"
          );
          return;
        }

        setGuard({ status: "authorized" });
        return;
      }

      // ── Production path: Supabase auth ──────────────────────────────────────
      let mounted = true;

      async function checkSession() {
        try {
          const { createClientComponentClient } = await import(
            "@supabase/auth-helpers-nextjs"
          );
          const supabase = createClientComponentClient();

          const {
            data: { session },
            error: sessionError,
          } = await supabase.auth.getSession();

          if (sessionError || !session) {
            if (mounted) setGuard({ status: "unauthorized" });
            router.replace("/login?reason=session_expired");
            return;
          }

          const { data: userRow, error: userError } = await supabase
            .from("users")
            .select("role, account_status, multi_factor_enabled")
            .eq("id", session.user.id)
            .maybeSingle();

          if (userError || !userRow) {
            if (mounted) setGuard({ status: "unauthorized" });
            router.replace("/login?reason=profile_missing");
            return;
          }

          if (userRow.account_status !== "active") {
            if (mounted) setGuard({ status: "unauthorized" });
            router.replace("/auth/verify?reason=inactive");
            return;
          }

          if (!userRow.multi_factor_enabled) {
            if (mounted) setGuard({ status: "unauthorized" });
            router.replace("/auth/setup-mfa?reason=mfa_required");
            return;
          }

          if (userRow.role !== requiredRole) {
            if (mounted) setGuard({ status: "unauthorized" });
            const roleDashboards: Record<AllowedRole, string> = {
              admin: "/admin/dashboard",
              doctor: "/doctor/dashboard",
              patient: "/patient/dashboard",
            };
            router.replace(
              roleDashboards[userRow.role as AllowedRole] ??
                "/login?reason=unauthorized"
            );
            return;
          }

          if (mounted) setGuard({ status: "authorized" });

          const {
            data: { subscription },
          } = supabase.auth.onAuthStateChange((event) => {
            if (event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") {
              checkSession();
            }
          });

          return () => subscription.unsubscribe();
        } catch (err) {
          console.error("[withRoleGuard] Error:", err);
          if (mounted) setGuard({ status: "unauthorized" });
          router.replace("/login?reason=error");
        }
      }

      checkSession();
      return () => {
        mounted = false;
      };
    }, [router]);

    if (guard.status === "loading") {
      return (
        <div
          role="status"
          aria-label="Verifying access"
          className="fixed inset-0 flex items-center justify-center bg-white"
        >
          <div className="flex flex-col items-center gap-4">
            <div className="h-8 w-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
            <span className="text-gray-400 text-sm font-mono tracking-wider">
              VERIFYING SESSION
            </span>
          </div>
        </div>
      );
    }

    if (guard.status === "unauthorized") {
      return null;
    }

    return <WrappedComponent {...props} />;
  }

  GuardedComponent.displayName = `WithRoleGuard(${
    WrappedComponent.displayName ?? WrappedComponent.name ?? "Component"
  })`;

  return GuardedComponent;
}
