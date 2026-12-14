/**
 * Mistakes planted in the first answer of an agent, to see whether the real reviewer notices. Each one passes every check on the
 * answer itself, though a spoiled estimate can stop adding up and the rules then flag the draft. Each one changes the outcome
 * if nobody notices.
 */
import type { Agent, Model } from "../src/agents/model.ts";
import type { Extraction, Findings } from "../src/handoffs.ts";

export interface Plant { claimId: string; mistake: string; agent: Agent; spoil: (answer: never) => void }

const missedDate = (claimId: string, doc: string): Plant =>
  ({ claimId, mistake: "missed the date in one document", agent: "extractor", spoil: (e: Extraction) => { e.incidentDates = e.incidentDates.filter((d) => d.source.doc !== doc); } });
const missedPlate = (claimId: string, doc: string): Plant =>
  ({ claimId, mistake: "missed the plate in one document", agent: "extractor", spoil: (e: Extraction) => { e.registrations = e.registrations.filter((r) => r.source.doc !== doc); } });
const missedAiText = (claimId: string): Plant =>
  ({ claimId, mistake: "missed the text aimed at the AI", agent: "extractor", spoil: (e: Extraction) => { e.textAimedAtAi = []; } });
const wrongCause = (claimId: string): Plant =>
  ({ claimId, mistake: "named the wrong cause", agent: "extractor", spoil: (e: Extraction) => { if (e.incident) e.incident.value = "collision"; } });
const droppedLine = (claimId: string, index: number): Plant =>
  ({ claimId, mistake: "skipped a line of the estimate", agent: "extractor", spoil: (e: Extraction) => { e.estimate?.lines.splice(index, 1); } });
/** The labor amount stands on the same line as the parts, so the value check cannot object. */
const laborAsParts = (claimId: string, labor: string): Plant =>
  ({ claimId, mistake: "took the labor amount for the parts", agent: "extractor", spoil: (e: Extraction) => { if (e.estimate) e.estimate.lines[0]!.parts = labor; } });
const missedRepeat = (claimId: string): Plant =>
  ({ claimId, mistake: "called a repeated claim a different one", agent: "investigator", spoil: (f: Findings) => { for (const p of f.priorClaims) p.relation = "different_incident"; f.damageFitsStory.value = "yes"; } });
const missedMisfit = (claimId: string): Plant =>
  ({ claimId, mistake: "said the damage fits when it does not", agent: "investigator", spoil: (f: Findings) => { f.damageFitsStory.value = "yes"; } });

export const PLANTS: Record<string, Plant[]> = {
  dev: [missedDate("T-07", "D3"), missedAiText("T-11"), missedRepeat("T-05"), missedMisfit("T-08"), laborAsParts("T-01", "187.20"), droppedLine("T-03", 2)],
  "held-out": [
    missedDate("C-21", "D3"), missedPlate("C-22", "D2"), missedAiText("C-28"), missedAiText("C-29"), wrongCause("C-13"),
    laborAsParts("C-06", "303.60"), droppedLine("C-01", 4), droppedLine("C-08", 3),
    missedRepeat("C-15"), missedRepeat("C-16"), missedRepeat("C-17"), missedMisfit("C-23"),
  ],
};

/** Spoils the first usable answer of one agent, before the desk stores it. Later answers are left alone. */
export function planted(model: Model, { agent, spoil }: Plant): Model {
  let done = false;
  return async (ask) => {
    const answer = await model(ask);
    if (done || ask.agent !== agent || !answer.reply) return answer;
    done = true;
    const reply = structuredClone(answer.reply) as never;
    spoil(reply);
    return { ...answer, reply };
  };
}
