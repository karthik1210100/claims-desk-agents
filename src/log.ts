/**
 * The event log is the only state. Everything a run knows is worked out from its events, in order, by `read`.
 * A snapshot is therefore any prefix of the log, and two readers of the same log always agree.
 */
import type { Agent, Usage } from "./agents/model.ts";
import type { Limits } from "./budget.ts";
import { type Answers, check } from "./evidence.ts";
import { type Extraction, type Findings, type Intake, type Records, type Review, SUBJECTS } from "./handoffs.ts";
import type { Draft, DraftReason } from "./rules.ts";

export type Plan = "desk" | "one_prompt";
export type Ending = "paid" | "declined" | "returned_by_person" | "handed_to_person";
export type StopReason = "budget_reached" | "step_limit" | "reviewer_not_satisfied" | "invalid_answers" | "model_unavailable";
export type Reason = DraftReason | StopReason;

export type Event =
  | { type: "opened"; plan: Plan; model: string; limits: Limits; intake: Intake; traceparent: string }
  /** Written before a paid call. Until the answer arrives, the worst case counts as spent. */
  | { type: "reserved"; agent: Agent; worst: Usage }
  /** The reply exactly as it came, stored before anything looks at it. */
  | { type: "answered"; agent: Agent; reply: unknown; used: Usage; ms: number }
  /** The call failed, or the worker died during it. The worst case stays spent. */
  | { type: "lost"; agent: Agent }
  | { type: "looked_up"; records: Records }
  | { type: "assessed"; draft: Draft; hash: string }
  | { type: "decided"; approve: boolean; hash: string; by: string }
  | { type: "ended"; ending: Ending; reasons: Reason[] };

export interface State {
  plan: Plan; model: string; limits: Limits; intake: Intake; traceparent: string;
  seq: number; steps: number; spent: { nanoUsd: number; tokens: number };
  /** The nodes visited, in order. */
  path: string[];
  pending?: { agent: Agent; worst: Usage };
  extraction?: Extraction; records?: Records; findings?: Findings; draft?: Draft; hash?: string; reviewed: boolean;
  /** For the next try: the agent's own last answer, and what was wrong with it. */
  redo?: { agent: Agent; lastAnswer?: unknown; problems: unknown };
  badAnswers: number; lostCalls: number; sendBacks: number;
  ended?: { ending: Ending; reasons: Reason[] };
}

export function read(events: readonly Event[]): State {
  const first = events[0];
  if (first?.type !== "opened") throw new Error("A log starts with an opened event");
  const { type: _, ...opened } = first;
  const state: State = {
    ...opened, seq: 0, steps: 0, spent: { nanoUsd: 0, tokens: 0 }, path: [], reviewed: false, badAnswers: 0, lostCalls: 0, sendBacks: 0,
  };
  for (const event of events) { apply(state, event); state.seq++; }
  return state;
}

function apply(s: State, event: Event) {
  const visit = (node: string) => { s.path.push(node); s.steps++; };
  switch (event.type) {
    case "reserved":
      visit(event.agent);
      s.pending = { agent: event.agent, worst: event.worst };
      charge(s, event.worst, 1);
      return;
    case "lost":
      s.pending = undefined;
      s.lostCalls++;
      return;
    case "answered":
      if (s.pending) charge(s, s.pending.worst, -1);
      charge(s, event.used, 1);
      s.pending = undefined;
      return useAnswer(s, event.agent, event.reply);
    case "looked_up": visit("lookup"); s.records = event.records; return;
    case "assessed": visit("assess"); s.draft = event.draft; s.hash = event.hash; return;
    case "decided": s.path.push("person"); return;
    case "ended": s.path.push(event.ending); s.ended = { ending: event.ending, reasons: event.reasons }; return;
  }
}

const charge = (s: State, u: Usage, sign: 1 | -1) => { s.spent.nanoUsd += sign * u.nanoUsd; s.spent.tokens += sign * (u.inputTokens + u.outputTokens); };

function useAnswer(s: State, agent: Agent, reply: unknown) {
  const checked = check(agent, reply, s);
  if ("problems" in checked) {
    s.badAnswers++;
    // A misshapen reply may hold any text at all, so only a well-formed one is shown to the agent again.
    const wellFormed = checked.problems.every((p) => p.problem !== "wrong_shape");
    s.redo = { agent, problems: checked.problems, ...(wellFormed && { lastAnswer: reply }) };
    return;
  }
  s.badAnswers = s.lostCalls = 0;
  s.redo = undefined;
  if (agent === "extractor") s.extraction = checked.value as Extraction;
  if (agent === "investigator") s.findings = checked.value as Findings;
  if (agent === "one_prompt") ({ extraction: s.extraction, findings: s.findings } = checked.value as Answers["one_prompt"]);
  if (agent === "reviewer") useReview(s, checked.value as Review);
}

/** An objection clears the disputed answer and everything built on it. The supervisor then sees a gap and fills it. */
function useReview(s: State, { verdict, issues }: Review) {
  if (verdict === "agree") { s.reviewed = true; return; }
  s.sendBacks++;
  const agent = issues.some((i) => SUBJECTS[i.subject] === "extractor") || !s.findings ? "extractor" : "investigator";
  s.redo = { agent, problems: issues, lastAnswer: agent === "extractor" ? s.extraction : s.findings };
  if (agent === "extractor") s.extraction = undefined;
  s.findings = s.draft = s.hash = undefined;
}
