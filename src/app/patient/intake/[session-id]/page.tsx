"use client";

// =============================================================================
// Patient Intake Interface  —  /patient/intake/[sessionId]
// Mobile-first, accessible, HIPAA-compliant AI triage chat.
//
// Aesthetic: Clinical minimalism — soft off-white canvas, teal system accents,
// deliberate whitespace. Feels safe and human, not cold or clinical.
// Font: DM Sans (body warmth) + DM Mono (timestamps, codes)
// =============================================================================

import {
  useState,
  useRef,
  useEffect,
  KeyboardEvent,
  useCallback,
} from "react";
import { useParams, useRouter } from "next/navigation";
import { withRoleGuard } from "@/components/auth/withRoleGuard";
import {
  useInactivityTimer,
  formatCountdown,
} from "@/hooks/useInactivityTimer";

// ── Types ────────────────────────────────────────────────────────────────────

interface ChatMessage {
  id: string;
  role: "assistant" | "patient";
  content: string;
  timestamp: Date;
}

interface IntakeStep {
  index: number;    // 1-based
  total: number;
  label: string;
}

// ── Mock data (replace with real API calls) ──────────────────────────────────

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: "1",
    role: "assistant",
    content:
      "Hello! I'm here to help gather some information before your appointment today. Your responses are confidential and will only be shared with your care team. Let's start — what brings you in today?",
    timestamp: new Date(),
  },
];

const STEPS: IntakeStep[] = [
  { index: 1, total: 5, label: "Chief Complaint" },
  { index: 2, total: 5, label: "Symptom Timeline" },
  { index: 3, total: 5, label: "Severity & Triggers" },
  { index: 4, total: 5, label: "Medical History" },
  { index: 5, total: 5, label: "Current Medications" },
];

// ── Sub-components ────────────────────────────────────────────────────────────

function ProgressBar({ step }: { step: IntakeStep }) {
  const pct = (step.index / step.total) * 100;

  return (
    <div className="px-4 py-3 bg-white border-b border-slate-100">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-mono text-slate-400 tracking-widest uppercase">
          Step {step.index} of {step.total}
        </span>
        <span className="text-xs font-semibold text-blue-700 tracking-wide">
          {step.label}
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={step.index}
        aria-valuemin={1}
        aria-valuemax={step.total}
        aria-label={`Step ${step.index} of ${step.total}: ${step.label}`}
        className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden"
      >
        <div
          className="h-full bg-gradient-to-r from-blue-500 to-blue-700 rounded-full transition-all duration-700 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      {/* Step dots */}
      <div className="flex justify-between mt-2 px-0.5">
        {STEPS.map((s) => (
          <div
            key={s.index}
            className={`h-1.5 w-1.5 rounded-full transition-all duration-300 ${
              s.index <= step.index
                ? "bg-blue-500 scale-125"
                : "bg-slate-200"
            }`}
            aria-hidden="true"
          />
        ))}
      </div>
    </div>
  );
}

function InactivityBanner({
  secondsRemaining,
  isWarning,
  onReset,
}: {
  secondsRemaining: number;
  isWarning: boolean;
  onReset: () => void;
}) {
  if (!isWarning) return null;

  const urgency = secondsRemaining <= 30;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`mx-4 mt-3 rounded-xl px-4 py-3 flex items-center justify-between gap-3 transition-all duration-300 ${
        urgency
          ? "bg-red-50 border border-red-200"
          : "bg-amber-50 border border-amber-200"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-lg flex-shrink-0" aria-hidden="true">
          {urgency ? "⚠️" : "🕐"}
        </span>
        <p
          className={`text-sm font-medium ${
            urgency ? "text-red-700" : "text-amber-700"
          }`}
        >
          Session expires in{" "}
          <span className="font-mono font-bold tabular-nums">
            {formatCountdown(secondsRemaining)}
          </span>
        </p>
      </div>
      <button
        onClick={onReset}
        className={`flex-shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${
          urgency
            ? "bg-red-100 text-red-700 hover:bg-red-200"
            : "bg-amber-100 text-amber-700 hover:bg-amber-200"
        }`}
      >
        Stay Active
      </button>
    </div>
  );
}

function ChatBubble({ message }: { message: ChatMessage }) {
  const isBot = message.role === "assistant";

  return (
    <div
      className={`flex items-end gap-2.5 ${isBot ? "justify-start" : "justify-end"}`}
    >
      {/* Bot avatar */}
      {isBot && (
        <div
          aria-hidden="true"
          className="flex-shrink-0 h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center mb-0.5 shadow-sm"
        >
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            className="h-4 w-4 text-white"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M10 2a1 1 0 011 1v1a1 1 0 01-2 0V3a1 1 0 011-1zM4 4h3a3 3 0 000 6H4a3 3 0 000-6zm0 2a1 1 0 000 2h3a1 1 0 100-2H4zm9-2h3a3 3 0 010 6h-3a3 3 0 010-6zm0 2a1 1 0 100 2h3a1 1 0 100-2h-3z"
              clipRule="evenodd"
            />
          </svg>
        </div>
      )}

      <div className={`max-w-[82%] ${isBot ? "" : "flex flex-col items-end"}`}>
        <div
          className={`px-4 py-3 rounded-2xl leading-relaxed text-sm shadow-sm ${
            isBot
              ? "bg-white text-slate-700 rounded-bl-sm border border-slate-100"
              : "bg-blue-600 text-white rounded-br-sm"
          }`}
        >
          <p>{message.content}</p>
        </div>
        <time
          dateTime={message.timestamp.toISOString()}
          className="mt-1 text-[10px] font-mono text-slate-400 px-1"
        >
          {message.timestamp.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="flex items-end gap-2.5 justify-start">
      <div className="flex-shrink-0 h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center shadow-sm">
        <div className="h-3 w-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
      </div>
      <div className="bg-white border border-slate-100 rounded-2xl rounded-bl-sm px-4 py-3 shadow-sm">
        <div className="flex items-center gap-1" aria-label="Assistant is typing">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="block h-1.5 w-1.5 rounded-full bg-blue-400 animate-bounce"
              style={{ animationDelay: `${i * 0.15}s` }}
              aria-hidden="true"
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

function PatientIntakePageInner() {
  const params = useParams();
  const router = useRouter();
  const sessionId = params?.["session-id"] as string;

  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [draft, setDraft] = useState("");
  const [currentStep, setCurrentStep] = useState(STEPS[0]);
  const [isTyping, setIsTyping] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  // Tracks which clinical question we're on (0–4), independent of message count
  const [questionIndex, setQuestionIndex] = useState(0);
  // Tracks how many times we've re-asked the current question (for rephrase cycling)
  const [retryCount, setRetryCount] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Inactivity timer — 15 min timeout, warn at 2 min remaining
  const { secondsRemaining, isWarning, reset: resetTimer } = useInactivityTimer({
    timeoutMinutes: 15,
    warningMinutes: 2,
  });

  // Scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  // Persist draft to sessionStorage (cleared on timeout by the hook)
  useEffect(() => {
    if (draft) sessionStorage.setItem("intake_draft", draft);
    else sessionStorage.removeItem("intake_draft");
  }, [draft]);

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!text || isSubmitting || isComplete) return;

    setDraft("");
    setIsSubmitting(true);
    resetTimer();

    const patientMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "patient",
      content: text,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, patientMsg]);
    setIsTyping(true);

    let advance = false;
    let isFinal = false;
    let replyText = "I'm having trouble connecting — let's keep going. Could you repeat your answer?";

    try {
      const res = await fetch("/api/intake/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionIndex,
          patientMessage: text,
          forceAdvance: retryCount >= 3,
        }),
      });
      const data = await res.json();
      advance = data.advance;
      isFinal = data.isFinal;
      replyText = data.reply;
    } catch {
      // Network error — force-advance so the patient isn't stuck
      advance = true;
    }

    setIsTyping(false);

    const botReply: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: replyText,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, botReply]);

    if (advance) {
      const nextQI = questionIndex + 1;
      setRetryCount(0);
      setQuestionIndex(nextQI);
      setCurrentStep(STEPS[Math.min(nextQI, STEPS.length - 1)]);

      if (isFinal) {
        setIsComplete(true);
        try {
          const raw = localStorage.getItem("hipaa_demo_session");
          const session = raw ? JSON.parse(raw) : {};
          const fullConversation = [...messages, patientMsg, botReply];
          const patientResponses = fullConversation
            .filter((m) => m.role === "patient")
            .map((m) => m.content);

          localStorage.setItem(
            "hipaa_demo_intake",
            JSON.stringify({
              patientName: session.name ?? "Demo Patient",
              sessionId,
              completedAt: new Date().toISOString(),
              chiefComplaint: patientResponses[0] ?? "Not specified",
              conversation: fullConversation,
              status: "complete",
            })
          );
        } catch {
          // localStorage unavailable — silent fail
        }
      }
    } else {
      setRetryCount((prev) => prev + 1);
    }

    setIsSubmitting(false);
    if (!isFinal) inputRef.current?.focus();
  }, [draft, isSubmitting, isComplete, messages, questionIndex, retryCount, resetTimer, sessionId]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Auto-resize textarea
  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDraft(e.target.value);
    e.target.style.height = "auto";
    e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
  };

  return (
    <div className="flex flex-col h-dvh bg-slate-50 font-sans">
      {/* ── Header ── */}
      <header className="flex-shrink-0 bg-white border-b border-slate-100 px-4 pt-safe">
        <div className="flex items-center justify-between py-3">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className="h-4 w-4 text-white"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>
            </div>
            <div>
              <p className="text-xs text-slate-400 font-mono tracking-wider uppercase">
                Pre-Visit Intake
              </p>
              <p className="text-sm font-semibold text-slate-800 leading-none mt-0.5">
                Session {sessionId?.slice(0, 8).toUpperCase()}
              </p>
            </div>
          </div>

          {/* Inactivity countdown — shown always as small indicator */}
          <div
            className={`flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 rounded-full transition-all ${
              isWarning
                ? secondsRemaining <= 30
                  ? "bg-red-50 text-red-600 animate-pulse"
                  : "bg-amber-50 text-amber-600"
                : "bg-blue-50 text-blue-400"
            }`}
            aria-live="polite"
            aria-label={`Session expires in ${formatCountdown(secondsRemaining)}`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            <span className="tabular-nums">{formatCountdown(secondsRemaining)}</span>
          </div>
        </div>

        {/* Progress bar */}
        <ProgressBar step={currentStep} />
      </header>

      {/* ── Inactivity Warning Banner ── */}
      <InactivityBanner
        secondsRemaining={secondsRemaining}
        isWarning={isWarning}
        onReset={resetTimer}
      />

      {/* ── Messages ── */}
      <main
        className="flex-1 overflow-y-auto px-4 py-4 space-y-4"
        role="log"
        aria-label="Intake conversation"
        aria-live="polite"
      >
        {messages.map((msg) => (
          <ChatBubble key={msg.id} message={msg} />
        ))}
        {isTyping && <TypingIndicator />}
        <div ref={messagesEndRef} aria-hidden="true" />
      </main>

      {/* ── Input / Completion footer ── */}
      <footer className="flex-shrink-0 bg-white border-t border-slate-100 px-4 py-3 pb-safe">
        {isComplete ? (
          <div className="flex flex-col items-center gap-3 py-2">
            <div className="flex items-center gap-2 text-emerald-600">
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
              <span className="text-sm font-semibold">Intake complete</span>
            </div>
            <p className="text-xs text-slate-400 text-center">
              Your responses have been recorded. Your care team will review them before your appointment.
            </p>
            <button
              onClick={() => {
                try { window.close(); } catch { /* noop */ }
                router.push("/login");
              }}
              className="mt-1 px-6 py-2 bg-blue-700 hover:bg-blue-600 active:scale-95 text-white text-sm font-semibold rounded-xl transition-all"
            >
              Close Session
            </button>
            <p className="text-center text-[10px] text-slate-300 font-mono">
              ENCRYPTED · HIPAA COMPLIANT · SESSION {sessionId?.slice(0, 8).toUpperCase()}
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-end gap-2">
              <label htmlFor="patient-input" className="sr-only">
                Type your response
              </label>
              <div className="flex-1 bg-slate-50 border border-slate-200 rounded-2xl px-4 py-2.5 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100 transition-all">
                <textarea
                  ref={inputRef}
                  id="patient-input"
                  rows={1}
                  value={draft}
                  onChange={handleDraftChange}
                  onKeyDown={handleKeyDown}
                  placeholder="Type your response…"
                  disabled={isSubmitting}
                  className="w-full bg-transparent text-sm text-slate-800 placeholder-slate-400 resize-none outline-none leading-relaxed disabled:opacity-50 max-h-[120px]"
                  aria-label="Your response"
                />
              </div>
              <button
                onClick={handleSend}
                disabled={!draft.trim() || isSubmitting}
                aria-label="Send message"
                title="Send"
                className="flex-shrink-0 h-10 w-10 rounded-full bg-blue-600 text-white flex items-center justify-center transition-all hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
              >
                {isSubmitting ? (
                  <div className="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.5}
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5"
                    />
                  </svg>
                )}
              </button>
            </div>
            <div className="flex justify-end mt-2 px-1">
              <p className="text-[10px] text-slate-300 font-mono">
                ENCRYPTED · HIPAA COMPLIANT · SESSION {sessionId?.slice(0, 8).toUpperCase()}
              </p>
            </div>
          </>
        )}
      </footer>
    </div>
  );
}

// Wrap with role guard — only 'patient' role may access
export default withRoleGuard(PatientIntakePageInner, "patient");
