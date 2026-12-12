import type { Agent, Answer, Ask, Model, Usage } from "../src/agents/model.ts";
import type { Records } from "../src/handoffs.ts";
import { LIMITS } from "../src/budget.ts";
import { type Desk, open, work } from "../src/desk.ts";
import { MemoryStore, type Store } from "../src/store.ts";
import { extraction, findings, intake, records } from "./fixtures.ts";

export const AGREE = { verdict: "agree", issues: [] };
export const sendBack = (subject: string) => ({ verdict: "send_back", issues: [{ subject, problem: "wrong", source: { doc: "D2", line: 4, quote: "2½ hrs" } }] });
export const USED: Usage = { inputTokens: 3000, outputTokens: 800, nanoUsd: 1_000_000 };

type Reply = (nth: number, ask: Ask) => unknown;
/** A model that follows a script. `replies[agent](1)` answers that agent's first call. A function that throws is a failed call. */
export function scripted(replies: Partial<Record<Agent, Reply>> = {}, used: Usage | ((ask: Ask) => Usage) = USED) {
  const honest: Record<Agent, Reply> = {
    extractor: extraction, investigator: findings, reviewer: () => AGREE, one_prompt: () => ({ extraction: extraction(), findings: findings() }),
  };
  const asks: Ask[] = [];
  const model: Model = async (ask): Promise<Answer> => {
    asks.push(ask);
    const nth = asks.filter((a) => a.agent === ask.agent).length;
    return { reply: (replies[ask.agent] ?? honest[ask.agent])(nth, ask), used: typeof used === "function" ? used(ask) : used, ms: 1 };
  };
  return { model, asks };
}

/** Opens the fixture claim and works it until it ends or waits for a person. */
export async function run(model: Model, change: { records?: Records; store?: Store; runId?: string; plan?: "desk" | "one_prompt"; limits?: Partial<typeof LIMITS>; papers?: ReturnType<typeof intake> } = {}) {
  const store = change.store ?? new MemoryStore(), runId = change.runId ?? "run-1";
  const desk: Desk = { store, model, lookUp: async () => change.records ?? records() };
  await open(store, runId, { intake: change.papers ?? intake(), plan: change.plan ?? "desk", model: "haiku", limits: { ...LIMITS, ...change.limits } });
  return { store, runId, desk, state: await work(runId, desk) };
}
