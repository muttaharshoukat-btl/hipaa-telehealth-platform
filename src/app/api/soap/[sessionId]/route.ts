import { NextRequest, NextResponse } from "next/server";

// =============================================================================
// PATCH /api/soap/[sessionId]
//
// Saves updated SOAP note fields for a given session.
// Body (JSON): { subjective, objective, assessment, plan }
//
// ROLE GUARD: Validate that the request carries a valid "doctor" session before
// persisting. Unauthenticated or unauthorised requests must return 401/403.
//
// PRODUCTION: Replace the mock below with a real database write.
// Example (Supabase):
//   const { error } = await supabase
//     .from("soap_notes")
//     .upsert({ session_id: sessionId, ...body, updated_at: new Date() });
// =============================================================================

export async function PATCH(
  req: NextRequest,
  { params }: { params: { sessionId: string } }
) {
  const { sessionId } = params;

  let body: {
    subjective?: string;
    objective?: string;
    assessment?: string;
    plan?: string;
  };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const { subjective, objective, assessment, plan } = body;

  if (
    subjective === undefined &&
    objective === undefined &&
    assessment === undefined &&
    plan === undefined
  ) {
    return NextResponse.json(
      { error: "At least one SOAP field must be provided." },
      { status: 400 }
    );
  }

  // ── MOCK PERSISTENCE ───────────────────────────────────────────────────────
  // Replace with a real database upsert (see header comment).
  console.log(`[SOAP PATCH] session=${sessionId}`, {
    subjective,
    objective,
    assessment,
    plan,
  });
  // ──────────────────────────────────────────────────────────────────────────

  return NextResponse.json({ success: true, sessionId });
}
