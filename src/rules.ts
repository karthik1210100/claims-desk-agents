/** The decision and all of the money maths. No model takes part in anything in this file. */
import type { Extraction, Findings, Intake, Operation, Records, Source } from "./handoffs.ts";

/** In the order a person would want to hear them. */
const HAND_OVER = ["unreadable_document", "missing_document", "text_aimed_at_ai", "policy_not_found", "incident_unclear", "documents_disagree",
  "estimate_does_not_add_up", "estimate_above_table", "possible_duplicate", "damage_does_not_fit"] as const;
const DECLINE = ["policy_not_in_force", "not_covered", "limit_used_up", "below_deductible"] as const;
export type DraftReason = (typeof HAND_OVER)[number] | (typeof DECLINE)[number] | "within_policy";

/** With one of these there is nothing to review: a person has to fetch or read something first. */
export const STOPS: readonly DraftReason[] = ["unreadable_document", "missing_document", "text_aimed_at_ai"];

export type Unchecked = "photos_not_seen" | "garage_not_contacted" | "earlier_claims_not_compared" | "damage_not_compared_with_story";
export interface Draft {
  claimId: string;
  action: "pay" | "decline" | "hand_over";
  payoutCents: number;
  reasons: DraftReason[];
  sums: { estimateCents: number; deductibleCents: number; limitLeftCents: number } | null;
  evidence: Source[];
  notChecked: Unchecked[];
}

/** How many of a part one car has; one when not listed. A fact about cars, not a price, so it is not in the insurer's cost table. */
const MOST_PER_CAR: Partial<Record<Operation, number>> = {
  headlight: 2, tail_light: 2, front_fender: 2, front_door: 2, rear_door: 2, quarter_panel: 2, door_mirror: 2, door_glass: 4, wheel: 4, paint_panel: 12,
};

export const toCents = (money: string) => Math.round(Number(money) * 100);
const different = (values: string[]) => new Set(values).size > 1;

export function assess(intake: Intake, records: Records | undefined, e: Extraction, f: Findings | undefined): Draft {
  const found = new Set<DraftReason>();
  const add = (reason: DraftReason, when: boolean) => { if (when) found.add(reason); };
  const has = (kind: string) => e.documents.some((d) => d.kind === kind);

  add("unreadable_document", e.documents.some((d) => !d.readable));
  add("missing_document", !has("claim_form") || !has("repair_estimate") || (e.incident?.value === "theft" && !has("police_report")));
  add("text_aimed_at_ai", e.textAimedAtAi.length > 0);

  const { estimate } = e, date = e.incidentDates[0]?.value, policy = records?.policy;
  add("incident_unclear", !date || !e.incident || !e.registrations.length || e.incidentDates.some((d) => d.value > intake.receivedOn));
  add("documents_disagree", different(e.incidentDates.map((d) => d.value)));

  let sums: Draft["sums"] = null;
  if (records && !policy) add("policy_not_found", true);
  if (records && policy && estimate) {
    const rate = toCents(estimate.laborRate.value);
    const estimateCents = estimate.lines.reduce((sum, l) => sum + Math.round(l.hours * rate) + toCents(l.parts), 0);
    const paidBefore = records.priorClaims.filter((p) => p.date >= policy.from && p.date <= policy.to).reduce((sum, p) => sum + p.paidCents, 0);
    sums = { estimateCents, deductibleCents: policy.deductibleCents, limitLeftCents: Math.max(0, policy.limitCents - paidBefore) };

    add("documents_disagree", e.registrations.some((r) => r.value !== policy.registration));
    add("policy_not_in_force", !!date && (date < policy.from || date > policy.to));
    add("not_covered", !!e.incident && !policy.covers.includes(e.incident.value));
    // A garage may round each line, so a cent per line is not a disagreement.
    add("estimate_does_not_add_up", Math.abs(estimateCents - toCents(estimate.total.value)) > estimate.lines.length);
    // Each line is held against the table on its own, and the number of lines for one part against the car.
    const times = (operation: Operation) => estimate.lines.filter((l) => l.operation === operation).length;
    add("estimate_above_table", rate > records.maxLaborRateCents || estimate.lines.some((l) => {
      const cost = records.costs[l.operation];
      return !cost || l.hours > cost.maxHours || toCents(l.parts) > cost.maxPartsCents || times(l.operation) > (MOST_PER_CAR[l.operation] ?? 1);
    }));
    add("limit_used_up", sums.limitLeftCents === 0);
    add("below_deductible", estimateCents <= policy.deductibleCents);
  }
  add("possible_duplicate", !!f?.priorClaims.some((p) => p.relation !== "different_incident"));
  add("damage_does_not_fit", !!f && f.damageFitsStory.value !== "yes");

  const handOver = HAND_OVER.filter((r) => found.has(r)), decline = DECLINE.filter((r) => found.has(r));
  const action = handOver.length ? "hand_over" : decline.length ? "decline" : "pay";
  return {
    claimId: intake.claimId, action,
    payoutCents: action === "pay" && sums ? Math.min(sums.estimateCents - sums.deductibleCents, sums.limitLeftCents) : 0,
    reasons: found.size ? [...handOver, ...decline] : ["within_policy"],
    sums,
    evidence: [
      ...e.incidentDates, ...e.registrations, ...(e.incident ? [e.incident] : []), ...(estimate ? [estimate.laborRate, estimate.total] : []),
      ...(f?.priorClaims ?? []), ...(f ? [f.damageFitsStory] : []),
    ].map((fact) => fact.source).concat(e.textAimedAtAi),
    notChecked: ["photos_not_seen", "garage_not_contacted",
      ...(f ? [] : ["earlier_claims_not_compared", "damage_not_compared_with_story"] as const)],
  };
}
