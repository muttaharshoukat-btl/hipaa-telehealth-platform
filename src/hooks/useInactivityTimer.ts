"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import { useRouter } from "next/navigation";

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

interface UseInactivityTimerOptions {
  timeoutMinutes?: number;
  warningMinutes?: number;
  onTimeout?: () => void;
  onWarning?: () => void;
}

interface InactivityState {
  secondsRemaining: number;
  isWarning: boolean;
  isExpired: boolean;
}

const ACTIVITY_EVENTS = [
  "mousedown",
  "mousemove",
  "keydown",
  "touchstart",
  "scroll",
  "click",
  "focus",
] as const;

export function useInactivityTimer({
  timeoutMinutes = 15,
  warningMinutes = 2,
  onTimeout,
  onWarning,
}: UseInactivityTimerOptions = {}): InactivityState & { reset: () => void } {
  const router = useRouter();

  const timeoutSeconds = timeoutMinutes * 60;
  const warningSeconds = warningMinutes * 60;

  const [secondsRemaining, setSecondsRemaining] = useState(timeoutSeconds);
  const [isWarning, setIsWarning] = useState(false);
  const [isExpired, setIsExpired] = useState(false);

  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const hasWarnedRef = useRef(false);
  const hasExpiredRef = useRef(false);

  const clearAllLocalState = useCallback(() => {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key?.startsWith("intake_") || key?.startsWith("patient_")) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));
  }, []);

  const handleTimeout = useCallback(async () => {
    if (hasExpiredRef.current) return;
    hasExpiredRef.current = true;
    setIsExpired(true);

    if (tickRef.current) clearInterval(tickRef.current);

    onTimeout?.();
    clearAllLocalState();

    if (DEMO_MODE) {
      // In demo mode, just redirect to root without signing out of Supabase
      router.replace("/");
      return;
    }

    const { createClientComponentClient } = await import(
      "@supabase/auth-helpers-nextjs"
    );
    const supabase = createClientComponentClient();
    await supabase.auth.signOut();
    router.replace("/login?reason=inactivity_timeout");
  }, [onTimeout, clearAllLocalState, router]);

  const reset = useCallback(() => {
    lastActivityRef.current = Date.now();
    setSecondsRemaining(timeoutSeconds);
    setIsWarning(false);
    hasWarnedRef.current = false;
  }, [timeoutSeconds]);

  useEffect(() => {
    const handleActivity = () => {
      lastActivityRef.current = Date.now();
    };

    ACTIVITY_EVENTS.forEach((event) => {
      document.addEventListener(event, handleActivity, { passive: true });
    });

    tickRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remaining = Math.max(0, timeoutSeconds - elapsed);

      setSecondsRemaining(remaining);

      if (remaining <= warningSeconds && !hasWarnedRef.current) {
        hasWarnedRef.current = true;
        setIsWarning(true);
        onWarning?.();
      }

      if (remaining === 0) {
        handleTimeout();
      }
    }, 1000);

    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
      ACTIVITY_EVENTS.forEach((event) => {
        document.removeEventListener(event, handleActivity);
      });
    };
  }, [timeoutSeconds, warningSeconds, handleTimeout, onWarning]);

  return { secondsRemaining, isWarning, isExpired, reset };
}

export function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}
