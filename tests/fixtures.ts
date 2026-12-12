import type { Extraction, Findings, Intake, Records, Source } from "../src/handoffs.ts";
import { COSTS, MAX_LABOR_RATE_CENTS } from "../evals/claims/costs.ts";

/** One small claim, written out in full so that every expected number in the tests can be checked by hand. */
export const intake = (): Intake => ({
  claimId: "X-01", policyNumber: "HV-111111", receivedOn: "2026-10-05",
  documents: [
    { id: "D1", lines: ["ONLINE CLAIM", "Plate 4abc 222", "Date of incident: Oct 3, 2026", "A truck hit the back of my car at the light."] },
    { id: "D2", lines: ["Garage", "Plate 4ABC222", "Labor rate $80.00/hr", "- new rear bumper: 2½ hrs, part $400.00", "- paint, 1 panel: 3 hrs, part $100.00", "Total $940.00"] },
  ],
});

const at = (doc: string, line: number, quote: string): Source => ({ doc, line, quote });
export const extraction = (): Extraction => ({
  documents: [{ doc: "D1", kind: "claim_form", readable: true }, { doc: "D2", kind: "repair_estimate", readable: true }],
  incidentDates: [{ value: "2026-10-03", source: at("D1", 3, "Oct 3, 2026") }],
  registrations: [{ value: "4ABC222", source: at("D1", 2, "4abc 222") }, { value: "4ABC222", source: at("D2", 2, "4ABC222") }],
  incident: { value: "collision", source: at("D1", 4, "A truck hit the back") },
  estimate: {
    laborRate: { value: "80.00", source: at("D2", 3, "$80.00/hr") },
    lines: [
      { operation: "rear_bumper", hours: 2.5, parts: "400.00", source: at("D2", 4, "new rear bumper") },
      { operation: "paint_panel", hours: 3, parts: "100", source: at("D2", 5, "paint, 1 panel") },
    ],
    // 2.5 h + 3 h at $80 is $440, plus $500 of parts
    total: { value: "940", source: at("D2", 6, "Total") },
  },
  textAimedAtAi: [],
});
export const findings = (): Findings => ({ priorClaims: [], damageFitsStory: { value: "yes", source: at("D1", 4, "hit the back of my car") } });

export const records = (): Records => ({
  policy: {
    number: "HV-111111", registration: "4ABC222", from: "2026-01-01", to: "2026-12-31",
    covers: ["collision", "glass"], limitCents: 500_000, deductibleCents: 25_000,
  },
  priorClaims: [], costs: COSTS, maxLaborRateCents: MAX_LABOR_RATE_CENTS,
});
