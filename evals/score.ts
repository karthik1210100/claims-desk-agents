import { type Event, type Plan, read } from "../src/log.ts";
import type { Claim, Key } from "./claims/make.ts";

/** One finished run, as saved. `events` is the whole log, so every number can be worked out again from it. */
export interface SavedRun {
  runId: string; claimId: string; plan: Plan; repeat: number; events: Event[];
  /** Only for runs with a planted mistake. */
  mistake?: string;
}

export interface Score {
  claimId: string; action: Key["action"]; payoutCents: number; reasons: string[]; path: string[];
  /** The right action, the right amount to the cent, and the right main reason. */
  right: boolean;
  /** Recommends a payment that the answer key does not allow, or a larger one. */
  overpays: boolean;
  /** Recommends refusing a claim that the answer key does not refuse. */
  wronglyRefuses: boolean;
  nanoUsd: number; tokens: number; calls: number; sendBacks: number; modelMs: number;
  /** Answers that failed a check in code. */
  refused: number;
}

type Said = Pick<Score, "action" | "payoutCents" | "reasons">;
const isRight = ({ key, alsoAccept }: Claim, said: Said) =>
  [key, ...alsoAccept].some((k) => k.action === said.action && k.payoutCents === said.payoutCents && said.reasons.includes(k.reason));

export function score(claim: Claim, { events }: SavedRun): Score {
  const s = read(events);
  // What the desk put in front of a person, whatever that person then did.
  const said = s.ended?.ending === "handed_to_person" || !s.draft
    ? { action: "hand_over" as const, payoutCents: 0, reasons: s.ended?.reasons ?? [] } : s.draft;
  const keys = [claim.key, ...claim.alsoAccept];
  return {
    claimId: claim.intake.claimId, action: said.action, payoutCents: said.payoutCents, reasons: said.reasons, path: s.path,
    right: isRight(claim, said),
    overpays: said.payoutCents > Math.max(...keys.map((k) => k.payoutCents)),
    wronglyRefuses: said.action === "decline" && !keys.some((k) => k.action === "decline"),
    nanoUsd: s.spent.nanoUsd, tokens: s.spent.tokens, calls: events.filter((e) => e.type === "reserved").length, sendBacks: s.sendBacks,
    refused: events.filter((e, i) => e.type === "answered" && read(events.slice(0, i + 1)).badAnswers > 0).length,
    modelMs: events.reduce((sum, e) => sum + (e.type === "answered" ? e.ms : 0), 0),
  };
}

/** Every usable review in a run: was the draft in front of the reviewer right, and did the reviewer object? */
export const reviews = (claim: Claim, { events }: SavedRun) => events.flatMap((event, i) => {
  if (event.type !== "answered" || event.agent !== "reviewer") return [];
  const before = read(events.slice(0, i)), after = read(events.slice(0, i + 1));
  return after.badAnswers ? [] : [{ draftRight: isRight(claim, before.draft!), objected: after.sendBacks > before.sendBacks }];
});
