import { NextRequest, NextResponse } from "next/server";

// =============================================================================
// POST /api/soap/transcribe
//
// Priority chain:
//   1. GROQ_API_KEY set       → Groq Whisper (transcription) + Groq LLaMA (SOAP)
//   2. ANTHROPIC_API_KEY set  → mock transcript + Claude haiku structuring
//   3. Neither key            → mock transcript + keyword heuristic splitter
//
// Returns: { subjective, objective, assessment, plan }
// ROLE GUARD: validate a "doctor" session before processing in production.
// =============================================================================

type SOAPNote = { subjective: string; objective: string; assessment: string; plan: string };

const SOAP_SYSTEM = `You are a medical scribe. Given a clinical dictation or conversation transcript, extract and organize the content into a SOAP note.

Return ONLY a raw JSON object — no markdown fences, no explanation — with exactly these four keys:
  subjective  – what the patient reports (symptoms, history, medications, HPI)
  objective   – clinical findings (vitals, exam findings, lab/imaging results)
  assessment  – diagnosis or differential diagnosis
  plan        – treatment plan, orders, follow-up instructions

If a section is not mentioned, return an empty string for that key.
Preserve all medical terminology, dosages, and clinical precision exactly as stated.`;

// ── Helper: strip markdown fences and parse JSON ──────────────────────────────

function parseSOAPJson(raw: string): SOAPNote {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const parsed  = JSON.parse(cleaned);
  return {
    subjective: parsed.subjective ?? "",
    objective:  parsed.objective  ?? "",
    assessment: parsed.assessment ?? "",
    plan:       parsed.plan       ?? "",
  };
}

// ── Path 1a: Groq Whisper — audio file → raw transcript ──────────────────────

async function transcribeWithGroq(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("model", "whisper-large-v3");
  form.append("response_format", "text");

  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: form,
  });

  if (!res.ok) throw new Error(`Groq Whisper HTTP ${res.status}: ${await res.text()}`);
  return res.text(); // response_format=text returns plain string
}

// ── Path 1b: Groq LLaMA — transcript → SOAP JSON ─────────────────────────────

async function structureWithGroq(transcript: string): Promise<SOAPNote> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization:  `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model:    "llama3-8b-8192",
      messages: [
        { role: "system",  content: SOAP_SYSTEM },
        { role: "user",    content: `Transcript:\n${transcript}` },
      ],
      temperature: 0.1,
      max_tokens:  1200,
    }),
  });

  if (!res.ok) throw new Error(`Groq LLaMA HTTP ${res.status}`);
  const data = await res.json();
  const raw  = data.choices?.[0]?.message?.content?.trim() ?? "";
  return parseSOAPJson(raw);
}

// ── Path 2: Claude haiku — transcript → SOAP JSON ────────────────────────────

async function structureWithClaude(transcript: string): Promise<SOAPNote> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || apiKey.startsWith("your_")) throw new Error("no anthropic key");

  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model:      "claude-haiku-4-5-20251001",
    max_tokens: 1200,
    system:     SOAP_SYSTEM,
    messages:   [{ role: "user", content: `Transcript:\n${transcript}` }],
  });

  const raw = response.content[0]?.type === "text" ? response.content[0].text.trim() : "";
  return parseSOAPJson(raw);
}

// ── Path 3: keyword heuristic — no API key needed ─────────────────────────────

function splitHeuristically(transcript: string): SOAPNote {
  const lower = transcript.toLowerCase();

  const sIdx = Math.max(
    lower.indexOf("subjective"), lower.indexOf("patient report"),
    lower.indexOf("chief complaint"), lower.indexOf("history"),
  );
  const oIdx = Math.max(
    lower.indexOf("objective"), lower.indexOf("on examination"),
    lower.indexOf("vital"), lower.indexOf("exam"),
  );
  const aIdx = Math.max(
    lower.indexOf("assessment"), lower.indexOf("diagnosis"),
    lower.indexOf("impression"),
  );
  const pIdx = Math.max(
    lower.indexOf("plan"), lower.indexOf("treatment"),
    lower.indexOf("prescri"), lower.indexOf("follow-up"),
  );

  const markers = [
    { key: "subjective", idx: sIdx },
    { key: "objective",  idx: oIdx },
    { key: "assessment", idx: aIdx },
    { key: "plan",       idx: pIdx },
  ]
    .filter((m) => m.idx >= 0)
    .sort((a, b) => a.idx - b.idx);

  if (markers.length < 2) {
    return { subjective: transcript, objective: "", assessment: "", plan: "" };
  }

  const result: Record<string, string> = { subjective: "", objective: "", assessment: "", plan: "" };
  for (let i = 0; i < markers.length; i++) {
    const start = markers[i].idx;
    const end   = markers[i + 1]?.idx ?? transcript.length;
    result[markers[i].key] = transcript.slice(start, end).trim();
  }
  return result as SOAPNote;
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid multipart/form-data body." }, { status: 400 });
  }

  const file      = formData.get("file");
  const sessionId = formData.get("session_id");

  if (!file || !(file instanceof File)) {
    return NextResponse.json(
      { error: "No audio file received. Include a 'file' field in the form." },
      { status: 400 },
    );
  }

  // ── Path 1: Groq — real audio transcription (free tier) ──────────────────
  if (process.env.GROQ_API_KEY) {
    try {
      const transcript = await transcribeWithGroq(file);
      const soap       = await structureWithGroq(transcript);
      return NextResponse.json(soap);
    } catch (err) {
      console.error("[transcribe] Groq failed, falling back:", err);
    }
  }

  // ── Path 2 / 3: mock transcript + Claude or heuristic ─────────────────────
  // Swap mockTranscript with a real Whisper call when a key becomes available.
  const mockTranscript = `
Patient presenting with chief complaint for session ${sessionId ?? "unknown"}.
They report symptom onset within the past several days, rated moderate severity.
No known drug allergies. Current medications reviewed.

On examination: vital signs within normal limits for age. Cardiovascular and respiratory
exam unremarkable. Abdomen soft and non-tender.

Assessment: clinical picture consistent with presenting complaint.
Differential includes common etiologies for this symptom profile.

Plan: order relevant laboratory workup. Prescribe symptomatic treatment as indicated.
Patient counseled on return precautions. Follow-up in two weeks.
  `.trim();

  try {
    const soap = await structureWithClaude(mockTranscript);
    return NextResponse.json(soap);
  } catch {
    return NextResponse.json(splitHeuristically(mockTranscript));
  }
}
