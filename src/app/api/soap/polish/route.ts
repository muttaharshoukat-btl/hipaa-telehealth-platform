import { NextRequest, NextResponse } from "next/server";

// =============================================================================
// POST /api/soap/polish
//
// Fixes spelling and sentence structure in a single SOAP field without altering
// clinical meaning, medical abbreviations, drug names, or dosages.
//
// Body (JSON): { field: "subjective"|"objective"|"assessment"|"plan", content: string }
// Returns:     { corrected: string, changed: boolean }
//
// ROLE GUARD: validate a "doctor" session before processing in production.
// =============================================================================

const FIELD_CONTEXT: Record<string, string> = {
  subjective:  "the Subjective (S) section — patient-reported symptoms, history, and complaints",
  objective:   "the Objective (O) section — clinical findings, vitals, exam results, and lab data",
  assessment:  "the Assessment (A) section — diagnosis or differential diagnosis",
  plan:        "the Plan (P) section — treatment orders, prescriptions, follow-up instructions",
};

export async function POST(req: NextRequest) {
  let body: { field?: string; content?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { field, content } = body;

  if (!field || !content?.trim()) {
    return NextResponse.json({ corrected: content ?? "", changed: false });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || apiKey.startsWith("your_")) {
    // No API key — return content unchanged rather than blocking the workflow
    return NextResponse.json({ corrected: content, changed: false });
  }

  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey });

  const fieldLabel = FIELD_CONTEXT[field] ?? `the ${field} field`;

  try {
    const response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1024,
      system: `You are a clinical editor reviewing ${fieldLabel} of a SOAP note written by a physician.

Your task — fix ONLY:
  • Spelling errors (including accidental typos and phonetic misspellings)
  • Grammatical errors and sentence fragments
  • Punctuation (missing periods, incorrect capitalisation at sentence starts)

Do NOT change:
  • Medical abbreviations (BP, HR, SpO₂, PRN, BID, etc.)
  • Drug names, dosages, or units
  • Clinical terminology or measurements
  • The doctor's sentence structure or writing style if it is already clear
  • Any content, meaning, or clinical detail

Return ONLY the corrected text — no explanation, no commentary, no markdown.
If the text needs no correction, return it exactly as-is.`,
      messages: [{ role: "user", content }],
    });

    const corrected =
      response.content[0]?.type === "text"
        ? response.content[0].text.trim()
        : content;

    return NextResponse.json({
      corrected,
      changed: corrected !== content,
    });
  } catch (err) {
    console.error("[soap/polish] error:", err);
    // Fail open — return original content so the UI never breaks
    return NextResponse.json({ corrected: content, changed: false });
  }
}
