import { NextRequest, NextResponse } from "next/server";

// The 5 clinical questions being collected
const QUESTIONS = [
  "What's the main symptom or concern that brought you in today?",
  "When did this start — days, weeks, or longer? Is it constant or does it come and go?",
  "On a scale of 1 to 10, how severe is it right now? Does anything make it better or worse?",
  "Do you have any existing medical conditions or past surgeries your doctor should be aware of?",
  "Are you currently taking any medications, supplements, or vitamins — including over-the-counter products?",
];

// What the bot says next when an answer is accepted (indexed by current question)
const BOT_NEXT = [
  "Thank you for sharing that. Can you tell me more about when this started — days, weeks, or longer? And does it come and go or is it there all the time?",
  "I understand. On a scale of 1 to 10, how would you rate the severity right now — and does anything make it better or worse?",
  "Got it. Do you have any existing medical conditions or past surgeries your doctor should be aware of?",
  "Thank you. Are you currently taking any medications, supplements, or vitamins? Please include over-the-counter products.",
  "Thank you — I have everything I need to prepare your summary. Your care team will review this before your appointment. You're all done!",
];

export async function POST(req: NextRequest) {
  let qi = 0;

  try {
    const body = await req.json();
    const { questionIndex, patientMessage, forceAdvance } = body as {
      questionIndex: number;
      patientMessage: string;
      forceAdvance?: boolean;
    };

    qi = Math.min(Math.max(0, questionIndex ?? 0), QUESTIONS.length - 1);
    const isLast = qi === QUESTIONS.length - 1;
    const nextReply = BOT_NEXT[qi];

    const apiKey = process.env.ANTHROPIC_API_KEY;

    // No API key set or force-advance after too many retries → just accept the answer
    if (!apiKey || apiKey.startsWith("your_") || forceAdvance) {
      return NextResponse.json({ reply: nextReply, advance: true, isFinal: isLast });
    }

    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey });

    const system = `You are a compassionate telehealth pre-visit intake assistant collecting structured medical information from a patient before their appointment.

You are currently collecting the answer to question ${qi + 1} of ${QUESTIONS.length}:
"${QUESTIONS[qi]}"

Evaluate the patient's latest message. Respond with JSON only — no markdown fences, no explanation, just raw JSON:
{"adequate": boolean, "reply": "..."}

Rules for adequate:
- Mark adequate=true if the patient made a real attempt to answer the question, even briefly.
  Examples of adequate: "no", "none", "7", "just ibuprofen", "yes diabetes", "started yesterday", "about a week ago", "only vitamin c"
- Mark adequate=false ONLY if the message is completely off-topic, pure gibberish, or clearly doesn't attempt to answer the question.

If adequate=true: Your reply should warmly acknowledge what they said, then naturally lead into this next step — "${nextReply}"
If adequate=false: Your reply should kindly and briefly rephrase the question using fresh wording. Do NOT repeat the exact same phrasing.

Keep replies warm, conversational, and concise (1–3 sentences max).`;

    const response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      system,
      messages: [{ role: "user", content: patientMessage }],
    });

    const rawText = response.content[0]?.type === "text" ? response.content[0].text.trim() : "";
    const parsed = JSON.parse(rawText) as { adequate: boolean; reply: string };

    return NextResponse.json({
      reply: parsed.reply,
      advance: parsed.adequate,
      isFinal: parsed.adequate && isLast,
    });
  } catch (err) {
    console.error("[intake/chat] error:", err);
    const isLast = qi === QUESTIONS.length - 1;
    return NextResponse.json({ reply: BOT_NEXT[qi], advance: true, isFinal: isLast });
  }
}
