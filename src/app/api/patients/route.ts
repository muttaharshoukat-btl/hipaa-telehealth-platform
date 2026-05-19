import { NextResponse } from "next/server";

// =============================================================================
// GET /api/patients
//
// Reads the patient schedule from a Google Sheet via the gviz CSV endpoint —
// no API key or "Publish to web" required. The sheet just needs to be shared
// as "Anyone with the link → Viewer".
//
// Setup (one-time):
//   1. Open your Google Sheet in the browser
//   2. Share → "Anyone with the link" → Viewer
//   3. Copy the Sheet ID from the address bar:
//      https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit
//   4. Add to .env.local:  GOOGLE_SHEET_ID=<SHEET_ID>
//
// Sheet columns (header row, case-insensitive, spaces ignored):
//   id | name | dob | address | appointmenttime | status | chiefcomplaint | room
//
// PRODUCTION: Replace with a real EMR/EHR API call once one is available.
// =============================================================================

// ── Status normalisation ──────────────────────────────────────────────────────
// Maps any value a non-technical user might type in the sheet to one of the
// four known statuses the dashboard renders.

type KnownStatus =
  | "Pending Verification"
  | "Intake Complete"
  | "Awaiting Patient"
  | "In Session";

const STATUS_MAP: Record<string, KnownStatus> = {
  "pending verification": "Pending Verification",
  "pending":              "Pending Verification",
  "intake complete":      "Intake Complete",
  "intake done":          "Intake Complete",
  "complete":             "Intake Complete",
  "awaiting patient":     "Awaiting Patient",
  "awaiting":             "Awaiting Patient",
  "waiting":              "Awaiting Patient",
  "scheduled":            "Awaiting Patient",
  "in session":           "In Session",
  "in progress":          "In Session",
  "with doctor":          "In Session",
  "active":               "In Session",
  "discharge":            "Awaiting Patient",   // closest fallback
  "discharged":           "Awaiting Patient",
};

function normaliseStatus(raw: string): KnownStatus {
  return STATUS_MAP[raw.toLowerCase().trim()] ?? "Awaiting Patient";
}

// ── Minimal CSV parser (handles Google's quoted fields) ───────────────────────

function parseCSV(raw: string): string[][] {
  const lines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim().split("\n");
  return lines.map((line) => {
    const cells: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; } // escaped ""
        else { inQ = !inQ; }
      } else if (ch === "," && !inQ) {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  });
}

// ── Route handler ─────────────────────────────────────────────────────────────

export const dynamic = "force-dynamic";

export async function GET() {
  const sheetId = process.env.GOOGLE_SHEET_ID;

  if (!sheetId) {
    return NextResponse.json(
      { error: "GOOGLE_SHEET_ID is not set in .env.local. Add the sheet ID from your Google Sheets URL." },
      { status: 503 }
    );
  }

  // gviz endpoint works for any sheet shared as "Anyone with the link can view"
  const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Sheet1`;

  let csvText: string;
  try {
    const res = await fetch(csvUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`Google Sheets returned HTTP ${res.status}`);
    csvText = await res.text();
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to fetch sheet: ${err instanceof Error ? err.message : String(err)}` },
      { status: 502 }
    );
  }

  const rows = parseCSV(csvText);
  if (rows.length < 2) return NextResponse.json([]);

  const headers = rows[0].map((h) => h.toLowerCase().replace(/\s+/g, ""));
  const col = (row: string[], name: string): string =>
    row[headers.indexOf(name)]?.trim() ?? "";

  const today = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const patients = rows
    .slice(1)
    .filter((row) => row.some((c) => c))
    .map((row, i) => {
      const name = col(row, "name");
      if (!name) return null;

      const dob     = col(row, "dob")     || undefined;
      const address = col(row, "address") || undefined;
      const room    = col(row, "room")    || undefined;

      return {
        id:              col(row, "id") || `gs-${i}`,
        name,
        dob,
        address,
        appointmentTime: col(row, "appointmenttime") || "—",
        status:          normaliseStatus(col(row, "status")),
        chiefComplaint:  col(row, "chiefcomplaint")  || "—",
        room,
        soapNote: {
          patientName:     name,
          dob,
          appointmentDate: today,
          provider:        "Dr. Sarah Chen, MD",
          subjective:      "",
          objective:       "",
          assessment:      "",
          plan:            "",
        },
      };
    })
    .filter(Boolean);

  return NextResponse.json(patients);
}
