/**
 * The supervisor. It is a function, not a model: the choice of the next node is a short list of questions about typed
 * state, and a model in this seat could be talked into skipping the person or granting itself more budget.
 */
import type { Agent } from "./agents/model.ts";
import type { Reason, State } from "./log.ts";
import { assess, STOPS } from "./rules.ts";

export type Move = Agent | "lookup" | "assess" | "person" | "done" | { end: Reason[] };

/** Looks for the first thing that is missing and names the node that supplies it. */
export function route(s: State): Move {
  if (s.ended) return "done";
  if (s.reviewed || (s.draft && !needsReview(s))) return s.draft!.action === "hand_over" ? { end: s.draft!.reasons } : "person";
  if (s.badAnswers >= 2) return { end: ["invalid_answers"] };
  if (s.lostCalls >= 2) return { end: ["model_unavailable"] };
  if (s.sendBacks > s.limits.sendBacks) return { end: ["reviewer_not_satisfied"] };
  if (s.steps >= s.limits.steps) return { end: ["step_limit"] };
  if (s.draft) return "reviewer";

  if (s.plan === "one_prompt") return !s.records ? "lookup" : !s.extraction ? "one_prompt" : "assess";
  if (!s.extraction) return "extractor";
  const soFar = assess(s.intake, s.records, s.extraction, s.findings);
  if (stops(soFar.reasons)) return "assess";
  if (!s.records) return "lookup";
  // Only a claim that could otherwise be paid is worth a judgement about earlier claims and the damage.
  return !s.findings && soFar.action === "pay" ? "investigator" : "assess";
}

const stops = (reasons: Reason[]) => reasons.some((r) => (STOPS as readonly Reason[]).includes(r));
const needsReview = (s: State) => s.plan === "desk" && !stops(s.draft!.reasons);
