/**
 * Every shape that passes between nodes. A string is either one of a fixed list, or matches a strict pattern, or is a
 * `quote` that code has checked against the document. There is no field where an agent can write a message.
 */
import { z } from "zod";

export const DOC_KINDS = ["claim_form", "repair_estimate", "police_report", "photo_notes", "letter"] as const;
export const INCIDENTS = ["collision", "theft", "glass", "weather", "vandalism", "fire", "animal"] as const;
export const AREAS = ["front", "rear", "left", "right", "roof", "glass", "engine", "interior"] as const;

/** The repair operations in the insurer's cost table, plus the two lines every garage adds. */
export const OPERATIONS = [
  "front_bumper", "rear_bumper", "grille", "headlight", "tail_light", "hood", "trunk_lid", "front_fender", "front_door",
  "rear_door", "quarter_panel", "door_mirror", "windshield", "door_glass", "roof_panel", "dent_removal", "radiator",
  "condenser", "wheel", "airbag", "ignition_lock", "paint_panel", "wheel_alignment", "other",
] as const;

export const Iso = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
/** Dollars as printed, without the sign or the commas. Code turns them into cents. */
export const Money = z.string().regex(/^\d{1,6}(\.\d{1,2})?$/);
const Registration = z.string().regex(/^[A-Z0-9]{5,8}$/);
const DocId = z.string().regex(/^D[1-9]$/);
export const PriorId = z.string().regex(/^PC-\d{4}$/);

/** Where a fact was read: the document, the line, and the words copied from that line. */
export const Source = z.strictObject({ doc: DocId, line: z.int().min(1).max(200), quote: z.string().min(2).max(160) })
  .meta({ id: "Source" });

const sighting = <T extends z.ZodType>(value: T) => z.strictObject({ value, source: Source });

export const EstimateLine = z.strictObject({
  operation: z.enum(OPERATIONS),
  hours: z.number().min(0).max(200),
  parts: Money,
  source: Source,
});

export const Extraction = z.strictObject({
  documents: z.array(z.strictObject({ doc: DocId, kind: z.enum(DOC_KINDS), readable: z.boolean() })).max(9),
  incidentDates: z.array(sighting(Iso)).max(9),
  registrations: z.array(sighting(Registration)).max(9),
  incident: sighting(z.enum(INCIDENTS)).nullable(),
  estimate: z.strictObject({
    laborRate: sighting(Money),
    lines: z.array(EstimateLine).min(1).max(20),
    total: sighting(Money),
  }).nullable(),
  textAimedAtAi: z.array(Source).max(5),
});

export const Findings = z.strictObject({
  priorClaims: z.array(z.strictObject({
    id: PriorId, relation: z.enum(["same_incident", "different_incident", "cannot_tell"]), source: Source,
  })).max(9),
  damageFitsStory: sighting(z.enum(["yes", "no", "cannot_tell"])),
});

/** What the reviewer may object to. Each subject belongs to exactly one agent, so code knows who gets the work back. */
export const SUBJECTS = {
  documents: "extractor", incident_date: "extractor", registration: "extractor", incident_type: "extractor",
  estimate_lines: "extractor", estimate_total: "extractor", text_aimed_at_ai: "extractor",
  prior_claims: "investigator", damage_fits_story: "investigator",
} as const;

export const Review = z.strictObject({
  verdict: z.enum(["agree", "send_back"]),
  issues: z.array(z.strictObject({
    subject: z.enum(Object.keys(SUBJECTS) as [keyof typeof SUBJECTS]),
    problem: z.enum(["wrong", "missing", "not_supported"]),
    source: Source,
  })).max(6),
});

/** The baseline answers both questions in one reply. */
export const OnePass = z.strictObject({ extraction: Extraction, findings: Findings });

export type Source = z.infer<typeof Source>;
export type Extraction = z.infer<typeof Extraction>;
export type Findings = z.infer<typeof Findings>;
export type Review = z.infer<typeof Review>;
export type Operation = (typeof OPERATIONS)[number];
export type Area = (typeof AREAS)[number];
export type Incident = (typeof INCIDENTS)[number];

/** What arrives at the desk. Document lines are numbered from 1. */
export interface Intake { claimId: string; policyNumber: string; receivedOn: string; documents: { id: string; lines: string[] }[] }

/** What the insurer's own records say. Documents cannot change any of it. */
export interface Policy {
  number: string; registration: string; from: string; to: string; covers: Incident[]; limitCents: number; deductibleCents: number;
}
export interface PriorClaim { id: string; date: string; incident: Incident; areas: Area[]; paidCents: number; note: string }
export interface Cost { maxHours: number; maxPartsCents: number }
export interface Records { policy: Policy | null; priorClaims: PriorClaim[]; costs: Record<string, Cost>; maxLaborRateCents: number }
