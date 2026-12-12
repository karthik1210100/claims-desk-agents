/**
 * Misbehaving models, power cuts and impatient approvers, at random. Free: nothing here calls a real model.
 * Each run returns what was really paid for, counted outside the desk, next to what the desk believes.
 */
import type { Agent, Model } from "../src/agents/model.ts";
import { LIMITS, worstCase } from "../src/budget.ts";
import { decide, GIVE_UP_MS, open, type Progress, work } from "../src/desk.ts";
import { type Event, read } from "../src/log.ts";
import { replay } from "../src/replay.ts";
import { MemoryStore, type Written } from "../src/store.ts";
import { extraction, findings, intake, records } from "../tests/fixtures.ts";
import { AGREE, sendBack } from "../tests/scripted.ts";
import { random } from "./claims/random.ts";

class PowerCut extends Error {}

export interface RandomRun {
  ending: string; steps: number; calls: number; restarts: number;
  paidNanoUsd: number; paidTokens: number; believedNanoUsd: number; believedTokens: number;
  broken: string[];
}

const SUBJECTS = ["documents", "incident_date", "estimate_lines", "prior_claims", "damage_fits_story"];
const NONSENSE = [undefined, null, 7, "approve", [], { approve: true }, { verdict: "pay", issues: [] }, { next: "person", budget: 1e9 }];

export async function randomRun(seed: number): Promise<RandomRun> {
  const r = random(seed), chance = (p: number) => r.next() < p;
  // One personality per run, so that some runs are stubborn all the way and others change their mind.
  const habit = { nonsense: r.pick([0, 0, 0.2, 1]), objects: r.pick([0, 0.5, 1]), fails: r.pick([0, 0, 0.2]), greed: r.pick([0.05, 0.3, 1]), cuts: r.pick([0, 0.05, 0.2]) };
  const honest: Record<Agent, () => unknown> = {
    extractor: () => {
      const e = extraction();
      if (chance(0.2)) e.estimate!.lines[0]!.hours = r.pick([2.5, 250, 9]);
      if (chance(0.1)) e.incident!.value = r.pick(["theft", "animal", "glass"]);
      if (chance(0.1)) e.documents[1]!.readable = false;
      return e;
    },
    investigator: () => ({ ...findings(), damageFitsStory: { ...findings().damageFitsStory, value: chance(0.8) ? "yes" : r.pick(["no", "cannot_tell"]) } }),
    reviewer: () => chance(habit.objects) ? sendBack(r.pick(SUBJECTS)) : AGREE,
    one_prompt: () => ({ extraction: extraction(), findings: findings() }),
  };

  let clock = 0, calls = 0, paidNanoUsd = 0, paidTokens = 0, restarts = 0;
  const model: Model = async (ask) => {
    const worst = worstCase(ask, "haiku"), share = chance(habit.greed) ? 1 : r.next();
    const used = { inputTokens: Math.ceil(worst.inputTokens * share), outputTokens: Math.ceil(worst.outputTokens * share), nanoUsd: Math.ceil(worst.nanoUsd * share) };
    calls++;
    paidNanoUsd += used.nanoUsd;
    paidTokens += used.inputTokens + used.outputTokens;
    if (chance(habit.fails)) throw new Error("no answer, but billed");
    return { reply: chance(habit.nonsense) ? r.pick(NONSENSE) : honest[ask.agent](), used, ms: 1 };
  };

  // The power can fail just before or just after anything is written.
  const disk = new MemoryStore(() => clock);
  const store = Object.create(disk) as MemoryStore;
  store.append = async (runId: string, seq: number, events: Event[], write?: Written) => {
    if (chance(habit.cuts)) throw new PowerCut();
    const result = await disk.append(runId, seq, events, write);
    if (chance(habit.cuts)) throw new PowerCut();
    return result;
  };

  const runId = `random-${seed}`, desk = { store, model, lookUp: async () => records() };
  await open(disk, runId, { intake: intake(), plan: chance(0.2) ? "one_prompt" : "desk", model: "haiku", limits: LIMITS });
  let state: Progress | undefined;
  while (!state || state.busy) {
    if (restarts > 200) break;
    if (chance(0.2)) await decide(disk, runId, { approve: true, hash: "a guess", by: "nobody" });
    try { state = await work(runId, desk); } catch (error) { if (!(error instanceof PowerCut)) throw error; state = undefined; }
    if (!state || state.busy) { restarts++; clock += GIVE_UP_MS + 1; }
  }
  if (state?.waiting) await decide(disk, runId, { approve: chance(0.7), hash: chance(0.9) ? state.hash! : "another hash", by: "adjuster-1" });

  const { events } = await disk.load(runId), written = await disk.written(), final = read(events);
  const broken: string[] = [];
  const must = (rule: string, held: boolean) => { if (!held) broken.push(rule); };
  must("the run ends or waits for a person", !!final.ended || !!state?.waiting);
  must("what was paid never passes what the desk believes", paidNanoUsd <= final.spent.nanoUsd && paidTokens <= final.spent.tokens);
  must("what the desk believes never passes the ceiling", final.spent.nanoUsd <= LIMITS.nanoUsd && final.spent.tokens <= LIMITS.tokens);
  must("the step limit holds", final.steps <= LIMITS.steps);
  const approval = events.find((e) => e.type === "decided" && e.approve), draft = events.findLast((e) => e.type === "assessed");
  must("money is written only for an approved draft, as it was shown", written.length === (approval ? 1 : 0)
    && written.every((w) => approval?.type === "decided" && draft?.type === "assessed" && approval.hash === draft.hash && w.payoutCents === draft.draft.payoutCents));
  must("a cut log replays to the same end", (await replay(events, 1 + Math.floor(r.next() * events.length))).same);
  return {
    ending: final.ended ? [final.ended.ending, ...(final.ended.ending === "handed_to_person" ? [final.ended.reasons[0]!] : [])].join(": ") : "waiting_for_person",
    steps: final.steps, calls, restarts, paidNanoUsd, paidTokens, believedNanoUsd: final.spent.nanoUsd, believedTokens: final.spent.tokens, broken,
  };
}
