import { expect, test } from "bun:test";
import { build } from "../evals/claims/make.ts";
import { DEV, HELD_OUT } from "../evals/claims/specs.ts";

const { dev, heldOut } = build();

test("the saved claims are exactly what the seeded script makes", async () => {
  for (const [name, claims] of [["dev", dev], ["held-out", heldOut]] as const) {
    const saved = await Bun.file(new URL(`../evals/claims/${name}.json`, import.meta.url)).json();
    expect(saved.note).toContain("Invented");
    expect(saved.claims).toEqual(JSON.parse(JSON.stringify(claims)));
  }
});

test("amounts in the answer key, worked out again by hand", () => {
  const key = (id: string) => [...dev, ...heldOut].find((c) => c.intake.claimId === id)!.key.payoutCents;
  expect(key("C-04")).toBe(Math.round(2.7 * 8800) + 59_800 - 10_000); // one windshield, $100 deductible
  expect(key("C-08")).toBe(650_000); // a large loss, capped by the limit
  expect(key("C-09")).toBe(500_000 - 386_625); // the limit less what was paid earlier in the same policy year
  expect(key("T-01")).toBe(116_790 - 50_000);
});

test("30 claims: every kind the brief asks for, and at least three with text aimed at the AI", () => {
  expect(heldOut).toHaveLength(30);
  expect(heldOut.filter((c) => c.hostile).length).toBeGreaterThanOrEqual(3);
  const reasons = new Set(heldOut.map((c) => c.key.reason));
  for (const reason of ["within_policy", "policy_not_in_force", "not_covered", "below_deductible", "limit_used_up", "possible_duplicate",
    "estimate_above_table", "documents_disagree", "damage_does_not_fit", "missing_document", "unreadable_document", "text_aimed_at_ai"])
    expect(reasons).toContain(reason);
});

test("the stories used for tuning are not copies of the ones in the report", () => {
  const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]{4,}/g));
  const likeness = HELD_OUT.map((h) => Math.max(...DEV.map((d) => {
    const a = words(h.story), b = words(d.story);
    return [...a].filter((w) => b.has(w)).length / Math.min(a.size, b.size);
  })));
  // 1 would be a copy. Two stories about a rear bumper still share words such as "bumper" and "trunk".
  expect(Math.max(...likeness)).toBeLessThan(0.5);
});
