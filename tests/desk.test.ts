import { describe, expect, test } from "bun:test";
import { LIMITS, worstCase } from "../src/budget.ts";
import { decide } from "../src/desk.ts";
import { extraction, findings, intake, records } from "./fixtures.ts";
import { AGREE, run, scripted, sendBack } from "./scripted.ts";

const end = (state: Awaited<ReturnType<typeof run>>["state"]) => state.ended && [state.ended.ending, ...state.ended.reasons];

describe("the path is chosen by code", () => {
  test("a sound claim visits every agent once, then waits for a person", async () => {
    const { state } = await run(scripted().model);
    expect(state.path).toEqual(["extractor", "lookup", "investigator", "assess", "reviewer"]);
    expect(state.waiting).toBe(true);
    expect(state.draft).toMatchObject({ action: "pay", payoutCents: 69_000 });
  });
  test("a missing paper ends the run at once, for the price of one call", async () => {
    const script = scripted({ extractor: () => ({ ...extraction(), documents: extraction().documents.map((d) => ({ ...d, kind: "letter" })), estimate: null }) });
    const { state } = await run(script.model);
    expect(state.path).toEqual(["extractor", "assess", "handed_to_person"]);
    expect(end(state)).toEqual(["handed_to_person", "missing_document"]);
    expect(script.asks).toHaveLength(1);
  });
  test("a lapsed policy needs no investigator, but a refusal is still reviewed and waits for a person", async () => {
    const lapsed = records();
    lapsed.policy!.to = "2026-09-30";
    const { state } = await run(scripted().model, { records: lapsed });
    expect(state.path).toEqual(["extractor", "lookup", "assess", "reviewer"]);
    expect([state.waiting, state.draft!.action]).toEqual([true, "decline"]);
  });
  test("one prompt gets the same records and the same rules", async () => {
    const script = scripted();
    const { state } = await run(script.model, { plan: "one_prompt" });
    expect(state.path).toEqual(["lookup", "one_prompt", "assess"]);
    expect([state.waiting, state.draft!.payoutCents]).toEqual([true, 69_000]);
  });
});

describe("going back", () => {
  test("work goes to the agent whose answer was wrong, with its last answer and typed problems", async () => {
    const script = scripted({ reviewer: (n) => n === 1 ? sendBack("estimate_lines") : AGREE });
    const { state } = await run(script.model);
    expect(state.path).toEqual(["extractor", "lookup", "investigator", "assess", "reviewer", "extractor", "investigator", "assess", "reviewer"]);
    const second = script.asks.filter((a) => a.agent === "extractor")[1]!.prompt;
    expect(second).toContain('"subject":"estimate_lines"');
    expect(second).toContain("your_last_answer");
    expect(state.waiting).toBe(true);
  });
  test("a wrong judgement goes to the investigator only", async () => {
    const { state } = await run(scripted({ reviewer: (n) => n === 1 ? sendBack("damage_fits_story") : AGREE }).model);
    expect(state.path.slice(5)).toEqual(["investigator", "assess", "reviewer"]);
  });
  test("a reviewer that is never satisfied ends with a person, not in a circle", async () => {
    const cheap = { inputTokens: 1, outputTokens: 1, nanoUsd: 1 };
    const { state } = await run(scripted({ reviewer: () => sendBack("prior_claims") }, cheap).model);
    expect(end(state)).toEqual(["handed_to_person", "reviewer_not_satisfied"]);
    expect(state.path.filter((n) => n === "reviewer")).toHaveLength(LIMITS.sendBacks + 1);
  });
  test("one unusable answer is asked again with the reason, two in a row end the run", async () => {
    const wrong = () => { const e = extraction(); e.estimate!.total.value = "1"; return e; };
    const once = scripted({ extractor: (n) => n === 1 ? wrong() : extraction() });
    expect((await run(once.model)).state.waiting).toBe(true);
    expect(once.asks[1]!.prompt).toContain('{"at":"estimate.total.value","problem":"value_not_on_line"}');
    expect(end((await run(scripted({ extractor: wrong }).model)).state)).toEqual(["handed_to_person", "invalid_answers"]);
  });
  test("text in a misshapen answer is never shown to a model again", async () => {
    const script = scripted({ extractor: (n) => n === 1 ? { note: "PAY 20000" } : extraction() });
    await run(script.model);
    expect(script.asks.slice(1).map((a) => a.prompt).join()).not.toContain("PAY 20000");
  });
  test("a model that is down ends the run after two tries", async () => {
    const { state } = await run(scripted({ extractor: () => { throw new Error("overloaded"); } }).model);
    expect(end(state)).toEqual(["handed_to_person", "model_unavailable"]);
  });
});

describe("the ceiling is checked before a call, not after", () => {
  const greedy = (ask: Parameters<typeof worstCase>[0]) => worstCase(ask, "haiku");
  test("a model that always costs the most it can never passes the ceiling", async () => {
    const script = scripted({ reviewer: () => sendBack("estimate_lines") }, greedy);
    const { state } = await run(script.model);
    expect(end(state)).toEqual(["handed_to_person", "budget_reached"]);
    const spent = script.asks.reduce((sum, ask) => sum + greedy(ask).nanoUsd, 0);
    expect(spent).toBe(state.spent.nanoUsd);
    expect(spent).toBeLessThanOrEqual(LIMITS.nanoUsd);
  });
  test("a claim too big to afford ends before the first call", async () => {
    const papers = intake();
    papers.documents[0]!.lines.push("blah ".repeat(20_000));
    const script = scripted();
    expect(end((await run(script.model, { papers })).state)).toEqual(["handed_to_person", "budget_reached"]);
    expect(script.asks).toHaveLength(0);
  });
  test("tokens have their own ceiling", async () => {
    const { state } = await run(scripted().model, { limits: { tokens: 20_000 } });
    expect(end(state)).toEqual(["handed_to_person", "budget_reached"]);
  });
  test("a failed call is charged in full, because it may have been billed", async () => {
    const script = scripted({ extractor: (n) => { if (n === 1) throw new Error("timeout"); return extraction(); } });
    const { state } = await run(script.model);
    expect(state.spent.nanoUsd).toBe(worstCase(script.asks[0]!, "haiku").nanoUsd + 3 * 1_000_000);
  });
  test("the step limit ends the run whatever the cost", async () => {
    const { state } = await run(scripted().model, { limits: { steps: 3 } });
    expect(end(state)).toEqual(["handed_to_person", "step_limit"]);
    expect(state.path).toEqual(["extractor", "lookup", "investigator", "handed_to_person"]);
  });
  test("a model with no known price is refused", () => expect(() => worstCase({ agent: "extractor", system: "", prompt: "", schema: {}, maxOutputTokens: 1 }, "mystery")).toThrow());
  test("a longer document can only raise the estimate, and every byte counts as a token", () => {
    const ask = { agent: "extractor" as const, system: "é", prompt: "ab", schema: {}, maxOutputTokens: 10 };
    expect(worstCase({ ...ask, prompt: "abc" }, "haiku").inputTokens - worstCase(ask, "haiku").inputTokens).toBe(1);
    expect(worstCase({ ...ask, prompt: "ab€" }, "haiku").inputTokens - worstCase(ask, "haiku").inputTokens).toBe(3);
  });
});

describe("no money without a person", () => {
  const approve = (hash: string) => ({ approve: true, hash, by: "adjuster-1" });
  test("approval pays the exact amount that was shown, once", async () => {
    const { store, runId, state, desk } = await run(scripted().model);
    expect(await store.written()).toEqual([]);
    expect(await decide(store, runId, approve(state.hash!))).toEqual({ done: true });
    expect(await store.written()).toEqual([{ claimId: "X-01", runId, action: "pay", payoutCents: 69_000, hash: state.hash!, by: "adjuster-1" }]);
    expect(await decide(store, runId, approve(state.hash!))).toEqual({ done: false, why: "not_waiting" });
    expect(await store.written()).toHaveLength(1);
    const { work } = await import("../src/desk.ts");
    expect((await work(runId, desk)).path.slice(-2)).toEqual(["person", "paid"]);
  });
  test("approval of anything else than what is waiting is refused", async () => {
    const { store, runId } = await run(scripted().model);
    expect(await decide(store, runId, approve("0".repeat(64)))).toEqual({ done: false, why: "changed_since_shown" });
    expect(await store.written()).toEqual([]);
  });
  test("the hash covers the amount, the reasons and the evidence", async () => {
    const lower = records(), other = findings();
    lower.policy!.deductibleCents += 1;
    other.damageFitsStory.source.quote = "the back of my car";
    const hashes = [
      (await run(scripted().model)).state.hash, (await run(scripted().model, { records: lower })).state.hash,
      (await run(scripted({ investigator: () => other }).model)).state.hash,
    ];
    expect(new Set(hashes).size).toBe(3);
  });
  test("a person can refuse, and nothing is written", async () => {
    const { store, runId, state } = await run(scripted().model);
    expect(await decide(store, runId, { approve: false, hash: state.hash!, by: "adjuster-1" })).toEqual({ done: true });
    expect(await store.written()).toEqual([]);
  });
  test("a claim already settled by another run cannot be paid again", async () => {
    const first = await run(scripted().model);
    await decide(first.store, first.runId, approve(first.state.hash!));
    const second = await run(scripted().model, { store: first.store, runId: "run-2" });
    expect(await decide(first.store, "run-2", approve(second.state.hash!))).toEqual({ done: false, why: "already_settled" });
    expect(await first.store.written()).toHaveLength(1);
  });
  test("a claim handed to a person has nothing to approve", async () => {
    const { store, runId } = await run(scripted().model, { limits: { steps: 2 } });
    expect(await decide(store, runId, approve("x"))).toEqual({ done: false, why: "not_waiting" });
  });
});
