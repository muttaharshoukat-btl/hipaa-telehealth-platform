"use client";

// =============================================================================
// Clinician Dashboard  —  /doctor/dashboard
// Split-screen: Patient list (left) + SOAP Note editor (right)
//
// Aesthetic: Dense professional reference UI — dark navy/slate tones,
// precise typography, surgical whitespace. Feels like a premium EHR terminal.
// Built for focus: zero noise, maximum information density.
// Font: IBM Plex Serif (SOAP headings) + IBM Plex Sans (data/labels)
// =============================================================================

import { useState, useMemo, useEffect, useRef } from "react";
import { withRoleGuard } from "@/components/auth/withRoleGuard";
import {
  useCopyToClipboard,
  formatSoapForClipboard,
  type SOAPNoteData,
} from "@/hooks/useCopyToClipboard";

// Minimal Web Speech API types — not present in all TS lib.dom targets
declare global {
  interface SpeechRecognitionAlternative {
    readonly transcript: string;
    readonly confidence: number;
  }
  interface SpeechRecognitionResult {
    readonly isFinal: boolean;
    readonly length: number;
    item(index: number): SpeechRecognitionAlternative;
    [index: number]: SpeechRecognitionAlternative;
  }
  interface SpeechRecognitionResultList {
    readonly length: number;
    item(index: number): SpeechRecognitionResult;
    [index: number]: SpeechRecognitionResult;
  }
  interface SpeechRecognitionEvent extends Event {
    readonly resultIndex: number;
    readonly results: SpeechRecognitionResultList;
  }
  interface SpeechRecognition extends EventTarget {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    start(): void;
    stop(): void;
    onresult: ((event: SpeechRecognitionEvent) => void) | null;
    onend:    (() => void) | null;
    onerror:  ((event: Event) => void) | null;
  }
  interface Window {
    SpeechRecognition:        new () => SpeechRecognition;
    webkitSpeechRecognition:  new () => SpeechRecognition;
  }
}

// ── Types ────────────────────────────────────────────────────────────────────

type PatientStatus =
  | "Pending Verification"
  | "Intake Complete"
  | "Awaiting Patient"
  | "In Session";

interface ScheduledPatient {
  id: string;
  name: string;
  dob?: string;            // from patient record / EHR — not collected in intake
  address?: string;        // from patient record / EHR
  appointmentTime: string;
  status: PatientStatus;
  room?: string;
  chiefComplaint: string;
  soapNote: SOAPNoteData | null;
}

// ── Mock Data (replace with Supabase query) ──────────────────────────────────

const MOCK_PATIENTS: ScheduledPatient[] = [
  {
    id: "pt-001",
    name: "Marcus R.",
    appointmentTime: "09:00 AM",
    status: "Intake Complete",
    room: "Exam 3",
    chiefComplaint: "Chest tightness, onset 3 days",
    soapNote: {
      patientName: "Marcus R.",
      dob: "1978-04-12",
      appointmentDate: new Date().toLocaleDateString("en-US", {
        year: "numeric", month: "long", day: "numeric",
      }),
      provider: "Dr. Sarah Chen, MD",
      subjective:
        "Patient is a 46-year-old male presenting with chest tightness of 3-day duration. Describes the sensation as a 'pressure' across the sternum, rated 4/10 at rest and 7/10 with exertion. Associated with mild shortness of breath on climbing stairs. Denies radiation to jaw or left arm. No diaphoresis, nausea, or syncope. Reports increased work stress. Last similar episode 2 years ago, evaluated and found benign. Currently taking lisinopril 10mg daily for hypertension.",
      objective:
        "Vitals: BP 148/92 mmHg, HR 78 bpm regular, RR 16, SpO₂ 97% on room air, Temp 98.4°F.\n\nGeneral: Alert, oriented ×3, mild distress at rest.\nCardiovascular: Regular rate and rhythm, no murmurs, rubs, or gallops. No peripheral edema.\nRespiratory: Clear to auscultation bilaterally, no wheezes or crackles.\nAbdomen: Soft, non-tender, no organomegaly.\nECG: Normal sinus rhythm, no ST changes, no new Q waves.",
      assessment:
        "1. Chest tightness — likely musculoskeletal or anxiety-related given normal ECG and SpO₂; however, atypical ACS cannot be excluded without biomarkers.\n2. Hypertension — suboptimally controlled (BP 148/92).\n3. Elevated occupational stress — contributing factor.",
      plan:
        "1. Order troponin I, BMP, CBC, lipid panel, TSH.\n2. Serial ECGs at 0h and 6h.\n3. If troponins negative ×2, discharge with cardiology follow-up in 2 weeks.\n4. Increase lisinopril to 20mg daily. Recheck BP in 2 weeks.\n5. Counseled on stress reduction and return precautions (worsening pain, diaphoresis, arm pain → call 911).\n6. Patient verbalized understanding of plan.",
    },
  },
  {
    id: "pt-002",
    name: "Tanya O.",
    appointmentTime: "09:45 AM",
    status: "Awaiting Patient",
    chiefComplaint: "Annual physical",
    soapNote: null,
  },
  {
    id: "pt-003",
    name: "Javier M.",
    appointmentTime: "10:30 AM",
    status: "Pending Verification",
    chiefComplaint: "Knee pain after running",
    soapNote: null,
  },
  {
    id: "pt-004",
    name: "Aisha K.",
    appointmentTime: "11:15 AM",
    status: "Intake Complete",
    room: "Exam 1",
    chiefComplaint: "Persistent headache, 5 days",
    soapNote: {
      patientName: "Aisha K.",
      dob: "1992-09-03",
      appointmentDate: new Date().toLocaleDateString("en-US", {
        year: "numeric", month: "long", day: "numeric",
      }),
      provider: "Dr. Sarah Chen, MD",
      subjective:
        "Patient is a 32-year-old female with a 5-day history of bifrontal headache, rated 6/10, described as throbbing. Associated with photophobia and mild phonophobia. No aura, no fever, no neck stiffness. Nausea without vomiting. Reports this is similar to prior migraine episodes. Currently using ibuprofen 400mg PRN with partial relief. Last menstrual period 10 days ago.",
      objective:
        "Vitals: BP 118/74, HR 72, afebrile, SpO₂ 99%.\n\nNeurological: CN II–XII intact. No focal deficits. Negative Kernig's and Brudzinski's signs. Fundoscopy: no papilledema.\nHead/Neck: Tenderness at bilateral temporalis muscles. No lymphadenopathy.",
      assessment:
        "1. Migraine without aura — consistent with prior history and clinical presentation.\n2. Medication overuse risk — ibuprofen use >3 days per episode.",
      plan:
        "1. Prescribe sumatriptan 50mg PO PRN for acute attacks (maximum 2 per week).\n2. Prescribe ondansetron 4mg ODT for nausea.\n3. Counsel on migraine triggers log and sleep hygiene.\n4. If >4 migraines/month, consider prophylaxis (topiramate vs. amitriptyline) — revisit at follow-up in 6 weeks.\n5. MRI brain if headache character changes or fails to respond to treatment.",
    },
  },
  {
    id: "pt-005",
    name: "Daniel F.",
    appointmentTime: "02:00 PM",
    status: "Awaiting Patient",
    chiefComplaint: "Follow-up: diabetes management",
    soapNote: null,
  },
];

// ── Status badge ─────────────────────────────────────────────────────────────

const STATUS_STYLES: Record<PatientStatus, string> = {
  "Pending Verification": "bg-amber-50 text-amber-700 border-amber-200",
  "Intake Complete":      "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Awaiting Patient":     "bg-slate-100 text-slate-500 border-slate-200",
  "In Session":           "bg-blue-50 text-blue-700 border-blue-200",
};

const STATUS_DOTS: Record<PatientStatus, string> = {
  "Pending Verification": "bg-amber-400",
  "Intake Complete":      "bg-emerald-400",
  "Awaiting Patient":     "bg-slate-300",
  "In Session":           "bg-blue-400 animate-pulse",
};

function StatusBadge({ status }: { status: PatientStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border tracking-wide ${STATUS_STYLES[status]}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${STATUS_DOTS[status]}`}
        aria-hidden="true"
      />
      {status}
    </span>
  );
}

// ── Patient list item ────────────────────────────────────────────────────────

function PatientListItem({
  patient,
  isSelected,
  onSelect,
}: {
  patient: ScheduledPatient;
  isSelected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      aria-pressed={isSelected}
      aria-label={`${patient.name}, ${patient.appointmentTime}, ${patient.status}`}
      className={`w-full text-left px-4 py-3.5 border-b border-gray-100 transition-all duration-150 group focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
        isSelected
          ? "bg-blue-600 border-l-4 border-l-blue-400"
          : "hover:bg-blue-50 border-l-4 border-l-transparent"
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span
          className={`font-semibold text-sm leading-none ${
            isSelected ? "text-white" : "text-gray-800"
          }`}
        >
          {patient.name}
        </span>
        <span
          className={`font-mono text-xs tabular-nums flex-shrink-0 ${
            isSelected ? "text-blue-100" : "text-gray-400"
          }`}
        >
          {patient.appointmentTime}
        </span>
      </div>

      <p
        className={`text-xs leading-snug mb-2 line-clamp-1 ${
          isSelected ? "text-blue-100" : "text-gray-500"
        }`}
      >
        {patient.chiefComplaint}
      </p>

      <div className="flex items-center justify-between">
        <StatusBadge status={patient.status} />
        {patient.room && (
          <span
            className={`text-[10px] font-mono ${
              isSelected ? "text-blue-200" : "text-gray-400"
            }`}
          >
            {patient.room}
          </span>
        )}
      </div>
    </button>
  );
}

// ── Icons ────────────────────────────────────────────────────────────────────

function MicIcon({ pulsing }: { pulsing: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      className={`h-3.5 w-3.5${pulsing ? " animate-pulse" : ""}`}
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M7 4a3 3 0 016 0v4a3 3 0 11-6 0V4zm4 10.93A7.001 7.001 0 0017 8a1 1 0 10-2 0A5 5 0 015 8a1 1 0 00-2 0 7.001 7.001 0 006 6.93V17H6a1 1 0 100 2h8a1 1 0 100-2h-3v-2.07z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg
      className="h-3.5 w-3.5 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10 3v11M10 3L7 6m3-3l3 3M3 17h14"
      />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="h-3 w-3" aria-hidden="true">
      <path fillRule="evenodd" d="M4 2a1 1 0 011 1v2.101a7.002 7.002 0 0111.601 2.566 1 1 0 11-1.885.666A5.002 5.002 0 005.999 7H9a1 1 0 010 2H4a1 1 0 01-1-1V3a1 1 0 011-1zm.008 9.057a1 1 0 011.276.61A5.002 5.002 0 0014.001 13H11a1 1 0 110-2h5a1 1 0 011 1v5a1 1 0 11-2 0v-2.101a7.002 7.002 0 01-11.601-2.566 1 1 0 01.61-1.276z" clipRule="evenodd" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
        clipRule="evenodd"
      />
    </svg>
  );
}

// ── Editable SOAP section ────────────────────────────────────────────────────

type SoapFieldKey = "subjective" | "objective" | "assessment" | "plan";

function EditableSoapSection({
  letter,
  label,
  fieldKey,
  value,
  onChange,
  isListening,
  onMicToggle,
  interimText,
  hasRevert,
  onRevert,
  isPolishing,
  onFieldBlur,
}: {
  letter: string;
  label: string;
  fieldKey: SoapFieldKey;
  value: string;
  onChange: (v: string) => void;
  isListening: boolean;
  onMicToggle: () => void;
  interimText: string;
  hasRevert: boolean;
  onRevert: () => void;
  isPolishing: boolean;
  onFieldBlur: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize to fit content on every value change
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <section aria-labelledby={`soap-${letter.toLowerCase()}`}>
      <div className="flex items-center gap-3 mb-3">
        <span
          className="text-3xl font-serif font-bold text-blue-200 leading-none select-none w-8 flex-shrink-0"
          aria-hidden="true"
        >
          {letter}
        </span>
        <h3
          id={`soap-${letter.toLowerCase()}`}
          className="text-xs font-bold tracking-[0.15em] uppercase text-gray-400 leading-none flex-1"
        >
          {label}
        </h3>

        {/* Spell-check / polish indicator */}
        {isPolishing && (
          <span className="flex items-center gap-1 text-[10px] text-blue-400 font-medium whitespace-nowrap">
            <SpinnerIcon />
            Checking…
          </span>
        )}

        {/* Revert to pre-voice snapshot */}
        {hasRevert && !isListening && (
          <button
            type="button"
            onClick={onRevert}
            aria-label={`Revert ${label} to before voice input`}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-amber-600 border border-amber-200 bg-amber-50 hover:bg-amber-100 transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" className="h-3 w-3" aria-hidden="true">
              <path fillRule="evenodd" d="M7.707 3.293a1 1 0 010 1.414L5.414 7H11a7 7 0 017 7v2a1 1 0 11-2 0v-2a5 5 0 00-5-5H5.414l2.293 2.293a1 1 0 11-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" />
            </svg>
            Revert
          </button>
        )}

        {/* Per-field voice input button */}
        <button
          type="button"
          onClick={onMicToggle}
          aria-label={
            isListening
              ? `Stop voice input for ${label}`
              : `Start voice input for ${label}`
          }
          aria-pressed={isListening}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 border ${
            isListening
              ? "bg-red-50 text-red-500 border-red-200"
              : "bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100 hover:text-gray-600"
          }`}
        >
          <MicIcon pulsing={isListening} />
          {isListening && (
            <span className="animate-pulse whitespace-nowrap">Listening…</span>
          )}
        </button>
      </div>

      <div className="pl-11">
        <textarea
          ref={textareaRef}
          id={`soap-field-${fieldKey}`}
          aria-label={label}
          aria-labelledby={`soap-${letter.toLowerCase()}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onFieldBlur}
          rows={3}
          className={`w-full resize-none overflow-hidden bg-slate-50 border rounded-lg px-3 py-2.5 text-sm leading-7 text-gray-700 font-sans focus:outline-none focus:ring-1 transition-colors placeholder-gray-300 ${
            isListening
              ? "border-red-300 focus:border-red-400 focus:ring-red-300"
              : "border-slate-200 focus:border-blue-400 focus:ring-blue-400"
          }`}
          placeholder={`${label} notes…`}
        />

        {/* Live interim transcript — shown while doctor is mid-phrase */}
        {isListening && interimText && (
          <div
            aria-live="polite"
            aria-label="Live speech preview"
            className="mt-1.5 px-3 py-1.5 rounded-md bg-red-50 border border-red-100 text-xs text-red-400 italic leading-relaxed"
          >
            {interimText}
          </div>
        )}
      </div>
    </section>
  );
}

// ── Audio compression helpers ─────────────────────────────────────────────────
// Downsample to 8 kHz mono 16-bit WAV — all Whisper needs for speech,
// and keeps files well under Vercel's 4.5 MB serverless body limit.

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB safety margin

function writeWAVHeader(view: DataView, numSamples: number, sampleRate: number) {
  const byteRate  = sampleRate * 2;
  const dataBytes = numSamples * 2;
  const writeStr  = (offset: number, s: string) =>
    Array.from(s).forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  writeStr(0,  "RIFF"); view.setUint32(4,  36 + dataBytes,  true);
  writeStr(8,  "WAVE"); writeStr(12, "fmt ");
  view.setUint32(16, 16, true);   // chunk size
  view.setUint16(20, 1,  true);   // PCM
  view.setUint16(22, 1,  true);   // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate,   true);
  view.setUint16(32, 2,  true);   // block align
  view.setUint16(34, 16, true);   // bits per sample
  writeStr(36, "data"); view.setUint32(40, dataBytes, true);
}

async function compressToWAV(file: File): Promise<File> {
  const SAMPLE_RATE = 8000;
  const arrayBuffer = await file.arrayBuffer();
  const audioCtx    = new AudioContext();
  const decoded     = await audioCtx.decodeAudioData(arrayBuffer);
  await audioCtx.close();

  const numSamples  = Math.ceil(decoded.duration * SAMPLE_RATE);
  const offlineCtx  = new OfflineAudioContext(1, numSamples, SAMPLE_RATE);
  const src         = offlineCtx.createBufferSource();
  src.buffer        = decoded;
  src.connect(offlineCtx.destination);
  src.start();
  const rendered    = await offlineCtx.startRendering();
  const samples     = rendered.getChannelData(0);

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view   = new DataView(buffer);
  writeWAVHeader(view, samples.length, SAMPLE_RATE);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new File([buffer], file.name.replace(/\.[^.]+$/, "") + ".wav", { type: "audio/wav" });
}

// ── SOAP Note panel (editable) ────────────────────────────────────────────────

function SoapNotePanel({ patient }: { patient: ScheduledPatient }) {
  const { copy, copied, error } = useCopyToClipboard();

  // Editable field state — initialised from patient note on mount
  const [fields, setFields] = useState<Record<SoapFieldKey, string>>({
    subjective: patient.soapNote?.subjective ?? "",
    objective:  patient.soapNote?.objective  ?? "",
    assessment: patient.soapNote?.assessment ?? "",
    plan:       patient.soapNote?.plan       ?? "",
  });

  const [isDirty,        setIsDirty]        = useState(false);
  const [isSaving,       setIsSaving]       = useState(false);
  const [savedConfirm,   setSavedConfirm]   = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeStatus, setTranscribeStatus] = useState<string>("");
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);
  const [listeningField, setListeningField] = useState<SoapFieldKey | null>(null);
  // Live interim transcript shown as the doctor speaks (not yet a final phrase)
  const [interimText,    setInterimText]    = useState("");
  // Per-field snapshot captured the moment voice starts — enables revert
  const [voiceSnapshots, setVoiceSnapshots] = useState<Partial<Record<SoapFieldKey, string>>>({});
  // Tracks which fields are currently being spell-checked / polished
  const [polishing, setPolishing] = useState<Partial<Record<SoapFieldKey, boolean>>>({});

  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const fileInputRef   = useRef<HTMLInputElement>(null);

  // Stop recognition when panel unmounts (patient switch uses key= to remount)
  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  function updateField(key: SoapFieldKey, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }));
    setIsDirty(true);
  }

  // Clipboard reflects current edited values
  const clipboardText = useMemo(() => {
    if (!patient.soapNote) return "";
    return formatSoapForClipboard({ ...patient.soapNote, ...fields });
  }, [patient.soapNote, fields]);

  // ── Voice input ────────────────────────────────────────────────────────────

  async function polishField(fieldKey: SoapFieldKey) {
    const content = fields[fieldKey];
    // Skip: empty field, already polishing, or voice is actively recording into this field
    if (!content.trim() || polishing[fieldKey] || listeningField === fieldKey) return;

    setPolishing((prev) => ({ ...prev, [fieldKey]: true }));
    try {
      const res = await fetch("/api/soap/polish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field: fieldKey, content }),
      });
      if (!res.ok) return;
      const { corrected } = await res.json() as { corrected: string; changed: boolean };
      if (corrected && corrected !== content) {
        setFields((prev) => ({ ...prev, [fieldKey]: corrected }));
        setIsDirty(true);
      }
    } catch {
      // Fail silently — never interrupt the doctor's workflow
    } finally {
      setPolishing((prev) => ({ ...prev, [fieldKey]: false }));
    }
  }

  function revertField(fieldKey: SoapFieldKey) {
    const snapshot = voiceSnapshots[fieldKey];
    if (snapshot === undefined) return;
    setFields((prev) => ({ ...prev, [fieldKey]: snapshot }));
    setVoiceSnapshots((prev) => {
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
    setIsDirty(true);
  }

  function toggleMic(fieldKey: SoapFieldKey) {
    // Stop whatever is running
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }

    if (listeningField === fieldKey) {
      setListeningField(null);
      setInterimText("");
      return;
    }

    const SR =
      typeof window !== "undefined"
        ? (window.SpeechRecognition ?? window.webkitSpeechRecognition)
        : null;

    if (!SR) return;

    // Snapshot the field value right before voice starts so revert works
    setVoiceSnapshots((prev) =>
      prev[fieldKey] !== undefined ? prev : { ...prev, [fieldKey]: fields[fieldKey] }
    );

    const recognition = new SR();
    recognition.continuous     = true;
    // interimResults=true makes Chrome fire onresult word-by-word so we can
    // show a live preview; only isFinal phrases are committed to the textarea.
    recognition.interimResults = true;
    recognition.lang           = "en-US";

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          const phrase = event.results[i][0].transcript.trim();
          if (phrase) {
            setFields((prev) => ({
              ...prev,
              [fieldKey]: prev[fieldKey]
                ? `${prev[fieldKey]} ${phrase}`
                : phrase,
            }));
            setIsDirty(true);
          }
        } else {
          interim += event.results[i][0].transcript;
        }
      }
      setInterimText(interim);
    };

    const handleStop = () => {
      setListeningField(null);
      setInterimText("");
      recognitionRef.current = null;
    };
    recognition.onend   = handleStop;
    recognition.onerror = handleStop;

    recognition.start();
    recognitionRef.current = recognition;
    setListeningField(fieldKey);
  }

  // ── Audio upload → /api/soap/transcribe ───────────────────────────────────

  async function handleAudioUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadFileName(file.name);
    setIsTranscribing(true);

    try {
      let uploadFile = file;

      // Compress if over limit — downsample to 8 kHz mono WAV
      if (file.size > MAX_UPLOAD_BYTES) {
        setTranscribeStatus("Compressing…");
        uploadFile = await compressToWAV(file);
      }

      // If still too large after compression (very long recording), bail early
      if (uploadFile.size > MAX_UPLOAD_BYTES) {
        setTranscribeStatus("Recording too long — try a shorter clip or use the mic button.");
        return;
      }

      setTranscribeStatus("Transcribing…");
      const form = new FormData();
      form.append("file", uploadFile);
      form.append("session_id", patient.id);

      const res = await fetch("/api/soap/transcribe", {
        method: "POST",
        body: form,
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data: Partial<Record<SoapFieldKey, string>> = await res.json();

      setFields((prev) => {
        const next = { ...prev };
        (Object.keys(data) as SoapFieldKey[]).forEach((k) => {
          const incoming = data[k];
          if (incoming) {
            next[k] = prev[k] ? `${prev[k]}\n${incoming}` : incoming;
          }
        });
        return next;
      });
      setIsDirty(true);
      setTranscribeStatus("");
    } catch (err) {
      console.error("[AudioUpload]", err);
      setTranscribeStatus("Upload failed — please try again.");
    } finally {
      setIsTranscribing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  // ── Save changes → PATCH /api/soap/[sessionId] ────────────────────────────

  async function handleSave() {
    setIsSaving(true);
    try {
      await fetch(`/api/soap/${patient.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      setIsDirty(false);
      setSavedConfirm(true);
      setTimeout(() => setSavedConfirm(false), 2500);
    } catch (err) {
      console.error("[SaveSOAP]", err);
    } finally {
      setIsSaving(false);
    }
  }

  // ── Empty state ────────────────────────────────────────────────────────────

  if (!patient.soapNote) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center px-12">
        <div className="h-16 w-16 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            className="h-8 w-8 text-blue-300"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
            />
          </svg>
        </div>
        <div>
          <p className="text-gray-600 font-semibold text-sm">
            {patient.status === "Pending Verification"
              ? "Awaiting patient verification"
              : "Intake not yet completed"}
          </p>
          <p className="text-gray-400 text-xs mt-1">
            The clinical summary will appear here once the patient completes
            their pre-visit intake.
          </p>
        </div>
        <StatusBadge status={patient.status} />
      </div>
    );
  }

  const note = patient.soapNote;

  // ── Editable SOAP panel ────────────────────────────────────────────────────

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Scrollable area: header + SOAP fields */}
      <div className="flex-1 overflow-y-auto">

        {/* ── Sticky header ── */}
        <div className="sticky top-0 z-10 bg-white border-b border-gray-200 px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            {/* Patient meta */}
            <div>
              <h2 className="text-base font-bold text-gray-900 leading-none">
                {note.patientName}
              </h2>
              <div className="flex items-center gap-3 mt-1.5 flex-wrap">
                {note.dob && (
                  <>
                    <span className="text-xs text-gray-500 font-mono">
                      DOB {note.dob}
                    </span>
                    <span className="text-gray-300">·</span>
                  </>
                )}
                <span className="text-xs text-gray-500 font-mono">
                  {note.appointmentDate}
                </span>
                <span className="text-gray-300">·</span>
                <span className="text-xs text-gray-500">{note.provider}</span>
              </div>
              {patient.address && (
                <p className="text-xs text-gray-400 font-mono mt-1">
                  {patient.address}
                </p>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-col gap-2 flex-shrink-0 items-end">
              {/* Copy to EHR */}
              <button
                onClick={() => copy(clipboardText)}
                aria-label={
                  copied
                    ? "Copied to clipboard"
                    : "Copy SOAP note to EHR clipboard"
                }
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all duration-200 border focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-white focus-visible:ring-blue-500 ${
                  copied
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600"
                    : error
                    ? "bg-red-500/10 border-red-500/30 text-red-500"
                    : "bg-gray-100 border-gray-200 text-gray-600 hover:bg-gray-200 hover:text-gray-900 hover:border-gray-300"
                }`}
              >
                {copied ? (
                  <>
                    <svg
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    >
                      <path
                        fillRule="evenodd"
                        d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                        clipRule="evenodd"
                      />
                    </svg>
                    Copied!
                  </>
                ) : (
                  <>
                    <svg
                      viewBox="0 0 20 20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.5}
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
                      />
                    </svg>
                    Copy to EHR Clipboard
                  </>
                )}
              </button>

              {/* Audio upload */}
              <div className="flex flex-col items-end gap-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isTranscribing}
                  aria-label="Upload audio note for transcription"
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border bg-gray-100 border-gray-200 text-gray-600 hover:bg-gray-200 hover:text-gray-900 hover:border-gray-300 transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-white focus-visible:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isTranscribing ? (
                    <>
                      <SpinnerIcon />
                      {transcribeStatus || "Processing…"}
                    </>
                  ) : (
                    <>
                      <UploadIcon />
                      Upload Audio Note
                    </>
                  )}
                </button>

                {transcribeStatus && !isTranscribing && (
                  <p className="text-[10px] text-amber-600 truncate max-w-[220px]">
                    {transcribeStatus}
                  </p>
                )}
                {uploadFileName && !isTranscribing && !transcribeStatus && (
                  <p
                    className="text-[10px] text-gray-400 truncate max-w-[200px]"
                    title={uploadFileName}
                  >
                    {uploadFileName}
                  </p>
                )}
              </div>

              {/* Hidden file picker */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.m4a,.webm,.mp4,.ogg,.flac"
                onChange={handleAudioUpload}
                className="sr-only"
                aria-label="Select audio file"
                tabIndex={-1}
              />
            </div>
          </div>

          {/* AI disclaimer strip */}
          <div className="mt-3 flex items-center gap-2 px-3 py-2 bg-amber-500/5 border border-amber-500/15 rounded-lg">
            <svg
              viewBox="0 0 20 20"
              fill="currentColor"
              className="h-3.5 w-3.5 text-amber-500 flex-shrink-0"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            <p className="text-[10px] text-amber-500/80 leading-none">
              AI-generated summary — clinician must verify all content before EHR entry
            </p>
          </div>
        </div>

        {/* ── Editable SOAP sections ── */}
        <div className="px-6 py-6 space-y-8">
          <EditableSoapSection
            letter="S"
            label="Subjective"
            fieldKey="subjective"
            value={fields.subjective}
            onChange={(v) => updateField("subjective", v)}
            isListening={listeningField === "subjective"}
            onMicToggle={() => toggleMic("subjective")}
            interimText={listeningField === "subjective" ? interimText : ""}
            hasRevert={"subjective" in voiceSnapshots}
            onRevert={() => revertField("subjective")}
            isPolishing={!!polishing.subjective}
            onFieldBlur={() => polishField("subjective")}
          />

          <div className="border-t border-slate-800" aria-hidden="true" />

          <EditableSoapSection
            letter="O"
            label="Objective"
            fieldKey="objective"
            value={fields.objective}
            onChange={(v) => updateField("objective", v)}
            isListening={listeningField === "objective"}
            onMicToggle={() => toggleMic("objective")}
            interimText={listeningField === "objective" ? interimText : ""}
            hasRevert={"objective" in voiceSnapshots}
            onRevert={() => revertField("objective")}
            isPolishing={!!polishing.objective}
            onFieldBlur={() => polishField("objective")}
          />

          <div className="border-t border-slate-800" aria-hidden="true" />

          <EditableSoapSection
            letter="A"
            label="Assessment"
            fieldKey="assessment"
            value={fields.assessment}
            onChange={(v) => updateField("assessment", v)}
            isListening={listeningField === "assessment"}
            onMicToggle={() => toggleMic("assessment")}
            interimText={listeningField === "assessment" ? interimText : ""}
            hasRevert={"assessment" in voiceSnapshots}
            onRevert={() => revertField("assessment")}
            isPolishing={!!polishing.assessment}
            onFieldBlur={() => polishField("assessment")}
          />

          <div className="border-t border-slate-800" aria-hidden="true" />

          <EditableSoapSection
            letter="P"
            label="Plan"
            fieldKey="plan"
            value={fields.plan}
            onChange={(v) => updateField("plan", v)}
            isListening={listeningField === "plan"}
            onMicToggle={() => toggleMic("plan")}
            interimText={listeningField === "plan" ? interimText : ""}
            hasRevert={"plan" in voiceSnapshots}
            onRevert={() => revertField("plan")}
            isPolishing={!!polishing.plan}
            onFieldBlur={() => polishField("plan")}
          />

          {/* Bottom clearance so content clears the save bar */}
          <div className="h-2" aria-hidden="true" />
        </div>
      </div>

      {/* ── Save Changes bar — pinned to bottom of right panel ── */}
      <div className="flex-shrink-0 border-t border-gray-200 bg-white px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2 h-5">
          {savedConfirm && (
            <span className="flex items-center gap-1.5 text-xs text-emerald-600 font-medium">
              <CheckIcon />
              Saved
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={!isDirty || isSaving}
          aria-label="Save SOAP note changes"
          className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
            isDirty && !isSaving
              ? "bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
              : "bg-gray-100 text-gray-400 cursor-not-allowed"
          }`}
        >
          {isSaving ? "Saving…" : "Save Changes"}
        </button>
      </div>
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────

// Normalizes patient free-text: fixes all-caps, ensures sentence capitalisation
function cleanResponse(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const letters = trimmed.replace(/[^a-zA-Z]/g, "");
  const upperRatio = letters.length
    ? (trimmed.match(/[A-Z]/g) || []).length / letters.length
    : 0;
  const normalized = upperRatio > 0.6
    ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase()
    : trimmed;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

// Builds a SOAP note from the patient's raw intake conversation
function buildSoapFromIntake(data: {
  patientName: string;
  completedAt: string;
  conversation: Array<{ role: string; content: string }>;
}): SOAPNoteData {
  const patientMsgs = data.conversation
    .filter((m) => m.role === "patient")
    .map((m) => cleanResponse(m.content));

  const [complaint, timeline, painScale, history, meds] = patientMsgs;

  const subjective = [
    complaint     && `Chief complaint: ${complaint}`,
    timeline      && `Onset / pattern: ${timeline}`,
    painScale     && `Pain level (patient-reported): ${painScale}/10`,
    history       && `Past medical / surgical history: ${history}`,
    meds          && `Current medications / supplements: ${meds}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    patientName: data.patientName,
    // dob intentionally omitted — sourced from EMR, not from intake session
    appointmentDate: new Date(data.completedAt).toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }),
    provider: "Dr. Sarah Chen, MD",
    subjective: subjective || "No responses recorded.",
    objective:
      "Pending clinical examination.\n\nVitals and physical findings to be recorded by clinician.",
    assessment:
      "Pending physician assessment following review of intake and physical examination.",
    plan: "To be determined following examination and clinical assessment.",
  };
}

function DoctorDashboardInner() {
  const [selectedPatientId, setSelectedPatientId] = useState<string>(
    MOCK_PATIENTS[0].id
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [livePatient, setLivePatient] = useState<ScheduledPatient | null>(null);

  // ── Google Sheets patient roster ───────────────────────────────────────────
  const [sheetPatients,  setSheetPatients]  = useState<ScheduledPatient[] | null>(null);
  const [isFetchingSheet, setIsFetchingSheet] = useState(false);
  const [sheetError,     setSheetError]     = useState<string | null>(null);

  async function fetchSheetPatients() {
    setIsFetchingSheet(true);
    setSheetError(null);
    try {
      const res = await fetch("/api/patients", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      const data = body as ScheduledPatient[];
      setSheetPatients(data);
      if (data.length > 0) setSelectedPatientId(data[0].id);
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : "Could not load sheet");
    } finally {
      setIsFetchingSheet(false);
    }
  }

  useEffect(() => { fetchSheetPatients(); }, []);

  // Read live intake data from localStorage (updated when patient completes intake)
  useEffect(() => {
    function loadIntake() {
      try {
        const raw = localStorage.getItem("hipaa_demo_intake");
        if (!raw) { setLivePatient(null); return; }
        const data = JSON.parse(raw);
        if (data.status !== "complete") return;

        setLivePatient({
          id: "pt-live",
          name: data.patientName,
          appointmentTime: new Date(data.completedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
          status: "Intake Complete",
          chiefComplaint: data.chiefComplaint ?? "See intake transcript",
          soapNote: buildSoapFromIntake(data),
        });
      } catch {
        setLivePatient(null);
      }
    }

    loadIntake();

    // Update when the patient tab writes the intake
    const onStorage = (e: StorageEvent) => {
      if (e.key === "hipaa_demo_intake") loadIntake();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Merge live patient into the top of the list (replacing any earlier live entry)
  // Sheet patients replace mock data when loaded; mock acts as fallback
  const allPatients = useMemo<ScheduledPatient[]>(() => {
    const base = (sheetPatients ?? MOCK_PATIENTS).filter((p) => p.id !== "pt-live");
    return livePatient ? [livePatient, ...base] : base;
  }, [livePatient, sheetPatients]);

  const selectedPatient = useMemo(
    () => allPatients.find((p) => p.id === selectedPatientId) ?? allPatients[0],
    [allPatients, selectedPatientId]
  );

  const filteredPatients = useMemo(() => {
    if (!searchQuery) return allPatients;
    const q = searchQuery.toLowerCase();
    return allPatients.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q) ||
        p.chiefComplaint.toLowerCase().includes(q)
    );
  }, [searchQuery, allPatients]);

  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  const intakeCompleteCount = allPatients.filter(
    (p) => p.status === "Intake Complete"
  ).length;

  return (
    <div className="flex h-screen bg-gray-50 text-gray-900 overflow-hidden">
      {/* ════════════════════════════════════════════
          LEFT PANEL — Patient Schedule
          ════════════════════════════════════════════ */}
      <aside
        className="flex flex-col w-80 flex-shrink-0 border-r border-gray-200 bg-white"
        aria-label="Patient schedule"
      >
        {/* Panel header */}
        <div className="px-4 py-4 border-b border-gray-200">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5">
              <div className="h-7 w-7 rounded-lg bg-blue-600 flex items-center justify-center shadow-sm">
                <svg
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="h-3.5 w-3.5 text-white"
                >
                  <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" />
                </svg>
              </div>
              <div>
                <p className="text-[10px] font-mono text-gray-400 tracking-widest uppercase">
                  Schedule
                </p>
                <p className="text-xs font-semibold text-gray-700 leading-none mt-0.5">
                  {today}
                </p>
              </div>
            </div>
            {/* Intake complete counter + sheet refresh */}
            <div className="flex flex-col items-end gap-1.5">
              <div className="text-right">
                <p className="text-xl font-bold text-blue-600 leading-none tabular-nums">
                  {intakeCompleteCount}
                </p>
                <p className="text-[9px] text-gray-400 leading-none mt-0.5 uppercase tracking-wide">
                  Ready
                </p>
              </div>
              <button
                onClick={fetchSheetPatients}
                disabled={isFetchingSheet}
                aria-label="Refresh patient list from Google Sheet"
                title="Refresh from Google Sheet"
                className="flex items-center gap-1 px-1.5 py-1 rounded text-[10px] font-medium text-gray-400 border border-gray-200 hover:text-blue-600 hover:border-blue-300 hover:bg-blue-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {isFetchingSheet ? <SpinnerIcon /> : <RefreshIcon />}
                {isFetchingSheet ? "Syncing…" : "Sync sheet"}
              </button>
              {sheetError && (
                <p className="text-[9px] text-red-400 leading-tight max-w-[100px] text-right">
                  {sheetError}
                </p>
              )}
            </div>
          </div>

          {/* Search */}
          <label htmlFor="patient-search" className="sr-only">
            Search patients
          </label>
          <div className="relative">
            <svg
              viewBox="0 0 20 20"
              fill="currentColor"
              className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z"
                clipRule="evenodd"
              />
            </svg>
            <input
              id="patient-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search patients…"
              className="w-full bg-gray-50 border border-gray-200 rounded-lg pl-9 pr-3 py-2 text-xs text-gray-700 placeholder-gray-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors"
            />
          </div>
        </div>

        {/* Patient list */}
        <nav
          className="flex-1 overflow-y-auto"
          aria-label={`${allPatients.length} patients scheduled`}
        >
          {filteredPatients.length === 0 ? (
            <p className="px-4 py-6 text-xs text-gray-400 text-center">
              No patients match your search.
            </p>
          ) : (
            filteredPatients.map((patient) => (
              <PatientListItem
                key={patient.id}
                patient={patient}
                isSelected={patient.id === selectedPatientId}
                onSelect={() => setSelectedPatientId(patient.id)}
              />
            ))
          )}
        </nav>

        {/* Panel footer */}
        <div className="px-4 py-3 border-t border-gray-200">
          <div className="flex gap-2 text-[10px] font-mono text-gray-400">
            <span>{allPatients.length} scheduled</span>
            <span>·</span>
            <span>{intakeCompleteCount} intake complete</span>
          </div>
        </div>
      </aside>

      {/* ════════════════════════════════════════════
          RIGHT PANEL — SOAP Note Editor
          ════════════════════════════════════════════ */}
      <main
        className="flex-1 flex flex-col overflow-hidden bg-gray-50"
        aria-label="Clinical summary"
      >
        {/*
          key=selectedPatient.id forces a full remount when the patient changes,
          which cleanly resets all editable field state and stops any active
          speech recognition without requiring a useEffect reset chain.
        */}
        <SoapNotePanel key={selectedPatient.id} patient={selectedPatient} />
      </main>
    </div>
  );
}

// Wrap with role guard — only 'doctor' role may access
export default withRoleGuard(DoctorDashboardInner, "doctor");
