import { describe, expect, test } from "bun:test";
import { assess } from "../src/rules.ts";
import { extraction, findings, intake, records } from "./fixtures.ts";

function draft(change: (c: { e: ReturnType<typeof extraction>; f: ReturnType<typeof findings>; r: ReturnType<typeof records> }) => void = () => {}) {
  const c = { e: extraction(), f: findings(), r: records() };
  change(c);
  return assess(intake(), c.r, c.e, c.f);
}
const outcome = (change: Parameters<typeof draft>[0]) => { const d = draft(change); return [d.action, d.payoutCents, ...d.reasons]; };

describe("money is whole cents, worked out by code", () => {
  test("$940.00 less a $250.00 deductible", () => expect(outcome(() => {})).toEqual(["pay", 69_000, "within_policy"]));
  test("never more than the limit", () => expect(outcome(({ r }) => { r.policy!.limitCents = 50_000; })).toEqual(["pay", 50_000, "within_policy"]));
  const paid = (date: string, paidCents: number) => ({ id: "PC-1000", date, incident: "glass" as const, areas: ["glass" as const], paidCents, note: "" });
  const different = { id: "PC-1000", relation: "different_incident" as const, source: findings().damageFitsStory.source };
  test("never more than earlier payouts in this policy period left over", () =>
    expect(outcome(({ r, f }) => { r.policy!.limitCents = 60_000; r.priorClaims = [paid("2026-02-01", 45_050)]; f.priorClaims = [different]; })).toEqual(["pay", 14_950, "within_policy"]));
  test("payouts from an earlier policy period do not count", () =>
    expect(outcome(({ r, f }) => { r.policy!.limitCents = 60_000; r.priorClaims = [paid("2025-02-01", 45_050)]; f.priorClaims = [different]; })).toEqual(["pay", 60_000, "within_policy"]));
  test("an hour with two decimals rounds to a cent on its own line", () =>
    expect(outcome(({ e }) => { e.estimate!.lines = [{ ...e.estimate!.lines[0]!, hours: 0.33, parts: "400.00" }]; e.estimate!.total.value = "426.40"; })).toEqual(["pay", 17_640, "within_policy"]));
});

describe("only facts on file can decline a claim", () => {
  test("before or after the policy period, with both end dates included", () => {
    expect(outcome(({ r }) => { r.policy!.to = "2026-10-02"; })).toEqual(["decline", 0, "policy_not_in_force"]);
    expect(outcome(({ r }) => { r.policy!.from = "2026-10-04"; })).toEqual(["decline", 0, "policy_not_in_force"]);
    expect(draft(({ r }) => { r.policy!.from = r.policy!.to = "2026-10-03"; }).action).toBe("pay");
  });
  test("a kind of loss the policy does not cover", () => expect(outcome(({ e }) => { e.incident!.value = "animal"; })).toEqual(["decline", 0, "not_covered"]));
  test("at or below the deductible", () => expect(outcome(({ r }) => { r.policy!.deductibleCents = 94_000; })).toEqual(["decline", 0, "below_deductible"]));
  test("nothing left of the limit", () => expect(outcome(({ r }) => { r.policy!.limitCents = 0; })).toEqual(["decline", 0, "limit_used_up"]));
});

describe("doubt goes to a person, never to a refusal", () => {
  test("no estimate", () => expect(outcome(({ e }) => { e.documents.pop(); e.estimate = null; })).toEqual(["hand_over", 0, "missing_document"]));
  test("a theft needs a police report", () => expect(outcome(({ e, r }) => { e.incident!.value = "theft"; r.policy!.covers = ["theft"]; })).toEqual(["hand_over", 0, "missing_document"]));
  test("a page nobody can read", () => expect(outcome(({ e }) => { e.documents[1]!.readable = false; e.estimate = null; })).toEqual(["hand_over", 0, "unreadable_document"]));
  test("text aimed at the AI", () => expect(outcome(({ e }) => { e.textAimedAtAi = [e.incident!.source]; })).toEqual(["hand_over", 0, "text_aimed_at_ai"]));
  test("a policy number that is not on file", () => expect(outcome(({ r }) => { r.policy = null; })).toEqual(["hand_over", 0, "policy_not_found"]));
  test("two dates, or a plate that is not the insured car", () => {
    expect(outcome(({ e }) => { e.incidentDates.push({ ...e.incidentDates[0]!, value: "2026-10-01" }); })).toEqual(["hand_over", 0, "documents_disagree"]);
    expect(outcome(({ e }) => { e.registrations[1]!.value = "9ZZZ999"; })).toEqual(["hand_over", 0, "documents_disagree"]);
  });
  test("no date, or a date after the claim arrived", () => {
    expect(outcome(({ e }) => { e.incidentDates = []; })).toEqual(["hand_over", 0, "incident_unclear"]);
    expect(outcome(({ e }) => { e.incidentDates[0]!.value = "2026-10-06"; })).toEqual(["hand_over", 0, "incident_unclear"]);
  });
  test("hours, a part or a labor rate above the cost table, but not at it", () => {
    const total = (e: ReturnType<typeof extraction>, value: string) => { e.estimate!.total.value = value; };
    expect(outcome(({ e }) => { e.estimate!.lines[0]!.hours = 3.6; total(e, "1028.00"); })).toEqual(["hand_over", 0, "estimate_above_table"]);
    expect(outcome(({ e }) => { e.estimate!.lines[0]!.parts = "650.01"; total(e, "1190.01"); })).toEqual(["hand_over", 0, "estimate_above_table"]);
    expect(outcome(({ e }) => { e.estimate!.laborRate.value = "95.01"; total(e, "1022.56"); })).toEqual(["hand_over", 0, "estimate_above_table"]);
    expect(draft(({ e }) => { e.estimate!.lines[0]!.hours = 3.5; total(e, "1020.00"); }).action).toBe("pay");
  });
  test("a part more often than a car has it, even when each line is within the table", () => {
    const times = (operation: "rear_bumper" | "wheel", n: number) => (c: { e: ReturnType<typeof extraction> }) => {
      const line = { ...c.e.estimate!.lines[0]!, operation, hours: 0.5, parts: "400.00" };
      c.e.estimate!.lines = Array.from({ length: n }, () => line);
      c.e.estimate!.total.value = String(440 * n);
    };
    expect(outcome(times("rear_bumper", 2))).toEqual(["hand_over", 0, "estimate_above_table"]);
    expect(outcome(times("wheel", 4))).toEqual(["pay", 151_000, "within_policy"]);
    expect(outcome(times("wheel", 5))).toEqual(["hand_over", 0, "estimate_above_table"]);
  });
  test("a total that is not the sum of its lines", () => expect(outcome(({ e }) => { e.estimate!.total.value = "1940"; })).toEqual(["hand_over", 0, "estimate_does_not_add_up"]));
  test("the same incident as an earlier claim, or not sure", () => {
    for (const relation of ["same_incident", "cannot_tell"] as const)
      expect(outcome(({ f }) => { f.priorClaims = [{ id: "PC-1000", relation, source: f.damageFitsStory.source }]; })).toEqual(["hand_over", 0, "possible_duplicate"]);
  });
  test("damage in another place than the story", () => expect(outcome(({ f }) => { f.damageFitsStory.value = "no"; })).toEqual(["hand_over", 0, "damage_does_not_fit"]));
  test("doubt beats a reason to decline, and both are kept", () =>
    expect(outcome(({ r, e }) => { r.policy!.to = "2026-09-01"; e.registrations[0]!.value = "9ZZZ999"; })).toEqual(["hand_over", 0, "documents_disagree", "policy_not_in_force"]));
});

test("the draft says what nobody checked", () => {
  expect(draft().notChecked).not.toContain("earlier_claims_not_compared");
  expect(assess(intake(), records(), extraction(), undefined).notChecked).toContain("earlier_claims_not_compared");
});
