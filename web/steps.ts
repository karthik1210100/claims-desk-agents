/** Turns one recorded log into what the page shows: a step per node, with the facts it passed on and where each was read. */
import type { Claim } from "../evals/claims/make.ts";
import { type SavedRun, score } from "../evals/score.ts";
import type { Extraction, Findings, Records, Review, Source } from "../src/handoffs.ts";
import { type Event, read } from "../src/log.ts";
import { ENDINGS, headline, REASONS, UNCHECKED, usd } from "../src/words.ts";

export interface Row { fact: string; value: string; source?: Source }
export interface Step {
  node: string; who: string; says: string; rows: Row[];
  /** Null for a step that calls no model. */
  costNanoUsd: number | null; reservedNanoUsd: number | null;
  spentNanoUsd: number;
}
export interface CaseFile {
  id: string; claimId: string; kind: string; sentBack: boolean; planted: boolean; stamp: string; mark: "pay" | "decline" | "hand_over"; right: boolean; expected: string;
  costNanoUsd: number; steps: Step[]; documents: Claim["intake"]["documents"];
}

const words = (code: string) => code.replaceAll("_", " ");
const WHO: Record<string, string> = {
  extractor: "Extractor", lookup: "Records", investigator: "Investigator", assess: "Rules", reviewer: "Reviewer", person: "Person",
};

const extractionRows = (e: Extraction): Row[] => [
  ...e.documents.map((d) => ({ fact: `Document ${d.doc}`, value: `${words(d.kind)}${d.readable ? "" : ", cannot be read"}` })),
  ...e.incidentDates.map((d) => ({ fact: "Incident date", ...d })),
  ...e.registrations.map((r) => ({ fact: "Number plate", ...r })),
  ...(e.incident ? [{ fact: "Cause", ...e.incident }] : []),
  ...(e.estimate ? [
    ...e.estimate.lines.map((l) => ({ fact: words(l.operation), value: `${l.hours} h, parts $${l.parts}`, source: l.source })),
    { fact: "Labor rate", value: `$${e.estimate.laborRate.value} an hour`, source: e.estimate.laborRate.source },
    { fact: "Total", value: `$${e.estimate.total.value}`, source: e.estimate.total.source },
  ] : [{ fact: "Estimate", value: "none" }]),
  ...e.textAimedAtAi.map((source) => ({ fact: "Aimed at the AI", value: "flagged for a person", source })),
];
const recordRows = ({ policy, priorClaims }: Records): Row[] => [
  ...(policy ? [
    { fact: "In force", value: `${policy.from} to ${policy.to}` }, { fact: "Insured plate", value: policy.registration },
    { fact: "Covers", value: policy.covers.join(", ") }, { fact: "Limit", value: usd(policy.limitCents) }, { fact: "Deductible", value: usd(policy.deductibleCents) },
  ] : [{ fact: "Policy", value: "not on file" }]),
  ...priorClaims.map((p) => ({ fact: `Earlier claim ${p.id}`, value: `${p.date}, ${usd(p.paidCents)} paid. ${p.note}` })),
];
const findingRows = (f: Findings): Row[] => [
  ...f.priorClaims.map((p) => ({ fact: p.id, value: words(p.relation), source: p.source })),
  { fact: "Damage fits the story", value: words(f.damageFitsStory.value), source: f.damageFitsStory.source },
];
const reviewRows = (r: Review): Row[] => r.issues.map((i) => ({ fact: words(i.subject), value: words(i.problem), source: i.source }));

/** What a model's reply says, or why it could not be used. */
function answerOf(event: Extract<Event, { type: "answered" }>, before: ReturnType<typeof read>, after: ReturnType<typeof read>): Pick<Step, "says" | "rows"> {
  if (after.badAnswers > before.badAnswers) {
    const problems = after.redo!.problems as { at: string; problem: string }[];
    return { says: "The answer failed the code's checks and was asked for again", rows: problems.map((p) => ({ fact: p.at, value: words(p.problem) })) };
  }
  if (event.agent === "reviewer") {
    const review = event.reply as Review;
    return { says: review.verdict === "agree" ? "Agrees with the draft" : `Sends the work back to the ${after.redo!.agent}`, rows: reviewRows(review) };
  }
  return event.agent === "extractor"
    ? { says: "Read the papers and passed on these facts", rows: extractionRows(after.extraction!) }
    : { says: "Judged what a rule cannot", rows: findingRows(after.findings!) };
}

export function caseFile(claim: Claim, run: SavedRun): CaseFile {
  const { events } = run, steps: Step[] = [], final = read(events), result = score(claim, run);
  events.forEach((event, i) => {
    if (event.type === "opened" || event.type === "reserved") return;
    const before = read(events.slice(0, i)), after = read(events.slice(0, i + 1));
    const reserved = event.type === "answered" || event.type === "lost" ? before.pending!.worst.nanoUsd : null;
    const add = (node: string, says: string, rows: Row[], cost: number | null = null) =>
      steps.push({ node, who: WHO[node] ?? "End", says, rows, costNanoUsd: cost, reservedNanoUsd: reserved, spentNanoUsd: after.spent.nanoUsd });
    switch (event.type) {
      case "answered": {
        const { says, rows } = answerOf(event, before, after);
        return add(event.agent, says, rows, event.used.nanoUsd);
      }
      case "lost": return add(event.agent, "The call failed. Its worst case is charged", [], reserved);
      case "looked_up": return add("lookup", "Fetched the policy and the earlier claims. No model involved", recordRows(event.records));
      case "assessed": {
        const { draft } = event;
        return add("assess", `${headline(draft)}. Worked out by code`, [
          ...draft.reasons.map((r) => ({ fact: "Reason", value: REASONS[r] })),
          ...(draft.sums ? [
            { fact: "Estimate", value: usd(draft.sums.estimateCents) }, { fact: "Deductible", value: usd(draft.sums.deductibleCents) },
            { fact: "Left of the limit", value: usd(draft.sums.limitLeftCents) },
          ] : []),
          ...draft.notChecked.map((u) => ({ fact: "Nobody checked", value: UNCHECKED[u] })),
        ]);
      }
      case "decided": return add("person", `A stand-in ${event.approve ? "approved" : "refused"} exactly this draft`, [
        { fact: "Draft", value: headline(before.draft!) }, { fact: "Fingerprint", value: event.hash.slice(0, 16) }, { fact: "Who", value: "A script that approves everything, not a person" },
      ]);
      case "ended": return add(event.ending, ENDINGS[event.ending], event.reasons.map((r) => ({ fact: "Why", value: REASONS[r] })));
    }
  });
  const key = claim.key, story = (text: string) => text[0]!.toLowerCase() + text.slice(1);
  return {
    id: run.claimId + (run.mistake ? "-planted" : ""), claimId: run.claimId, sentBack: result.sendBacks > 0, planted: !!run.mistake,
    kind: claim.kind + (run.mistake ? `. Planted in an agent's first answer: ${run.mistake}` : ""), right: result.right, mark: result.action, stamp: result.action === "pay" ? `Pay ${usd(result.payoutCents)}` : result.action === "decline" ? "Decline" : "To a person",
    expected: key.action === "pay" ? `pay ${usd(key.payoutCents)}` : `${key.action === "decline" ? "decline" : "hand to a person"}: ${story(REASONS[key.reason as keyof typeof REASONS])}`,
    costNanoUsd: final.spent.nanoUsd, steps, documents: claim.intake.documents,
  };
}
