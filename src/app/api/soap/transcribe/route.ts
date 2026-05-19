import { NextRequest, NextResponse } from "next/server";

// =============================================================================
// POST /api/soap/transcribe
//
// Pipeline:
//   1. Receive audio file (multipart/form-data: file, session_id)
//   2. Transcribe audio → raw text
//      PRODUCTION: replace the mock transcript below with one of:
//        • OpenAI Whisper  → POST https://api.openai.com/v1/audio/transcriptions
//        • AWS Transcribe Medical → startMedicalTranscriptionJob (async)
//        • Deepgram        → POST https://api.deepgram.com/v1/listen
//   3. Pass raw transcript to Claude → structured SOAP JSON
//
// Returns: { subjective, objective, assessment, plan }
// Any key may be an empty string if that section was not found in the transcript.
//
// ROLE GUARD: validate a "doctor" session before processing in production.
// =============================================================================

// ── Step 3: Claude SOAP structuring ──────────────────────────────────────────

// Keyword-based fallback splitter used when no API key is configured.
// Splits a transcript into SOAP sections by scanning for common headings.
function splitTranscriptHeuristically(transcript: string) {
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
    { key: "subjective",  idx: sIdx },
    { key: "objective",   idx: oIdx },
    { key: "assessment",  idx: aIdx },
    { key: "plan",        idx: pIdx },
  ]
    .filter((m) => m.idx >= 0)
    .sort((a, b) => a.idx - b.idx);

  if (markers.length < 2) {
    // No clear structure — dump entire transcript into subjective
    return { subjective: transcript, objective: "", assessment: "", plan: "" };
  }

  const result: Record<string, string> = { subjective: "", objective: "", assessment: "", plan: "" };
  for (let i = 0; i < markers.length; i++) {
    const start = markers[i].idx;
    const end   = markers[i + 1]?.idx ?? transcript.length;
    result[markers[i].key] = transcript.slice(start, end).trim();
  }
  return result as { subjective: string; objective: string; assessment: string; plan: string };
}

async function structureIntoSOAP(transcript: string): Promise<{
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
}> {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey || apiKey.startsWith("your_")) return splitTranscriptHeuristically(transcript);

  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 1200,
    system: `You are a medical scribe. Given a clinical dictation or conversation transcript, extract and organize the content into a SOAP note.

Return ONLY a raw JSON object — no markdown fences, no explanation — with exactly these four keys:
  subjective  – what the patient reports (symptoms, history, medications, HPI)
  objective   – clinical findings (vitals, exam findings, lab/imaging results)
  assessment  – diagnosis or differential diagnosis
  plan        – treatment plan, orders, follow-up instructions

If a section is not mentioned in the transcript, return an empty string for that key.
Preserve all medical terminology, dosages, and clinical precision exactly as stated.`,
    messages: [{ role: "user", content: `Transcript:\n${transcript}` }],
  });

  const raw =
    response.content[0]?.type === "text" ? response.content[0].text.trim() : "";

  try {
    const parsed = JSON.parse(raw);
    return {
      subjective: parsed.subjective ?? "",
      objective:  parsed.objective  ?? "",
      assessment: parsed.assessment ?? "",
      plan:       parsed.plan       ?? "",
    };
  } catch {
    // Claude returned non-JSON — fall back to dumping transcript into subjective
    return { ...empty, subjective: raw };
  }
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid multipart/form-data body." },
      { status: 400 }
    );
  }

  const file      = formData.get("file");
  const sessionId = formData.get("session_id");

  if (!file || !(file instanceof File)) {
    return NextResponse.json(
      { error: "No audio file received. Include a 'file' field in the form." },
      { status: 400 }
    );
  }

  // ── Step 2 (MOCK) ─────────────────────────────────────────────────────────
  // Replace the transcript below with a real transcription service call.
  // The variable `file` is the uploaded File object — pass it to Whisper/etc.
  // ─────────────────────────────────────────────────────────────────────────
  const mockTranscript = `
This is a dictation for session ${sessionId ?? "unknown"}, file: ${file.name}.

Patient is a middle-aged adult presenting with the chief complaint described in the audio.
They report symptom onset within the past several days, rated moderate severity.
No known drug allergies. Current medications reviewed.

On examination: vital signs within normal limits for age. Cardiovascular and respiratory
exam unremarkable. Abdomen soft and non-tender.

Assessment: clinical picture is consistent with the presenting complaint.
Differential includes common etiologies for this symptom profile.

Plan: order relevant laboratory workup. Prescribe symptomatic treatment as indicated.
Patient counseled on return precautions. Follow-up scheduled in two weeks.
  `.trim();
  // ── End of mock — real transcript goes above ──────────────────────────────

  try {
    const soap = await structureIntoSOAP(mockTranscript);
    return NextResponse.json(soap);
  } catch (err) {
    console.error("[transcribe] structuring failed:", err);
    return NextResponse.json(splitTranscriptHeuristically(mockTranscript));
  }
}
