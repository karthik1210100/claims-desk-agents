/**
 * Works one claim and puts the result in front of you:
 *   bun run desk C-01              asks the real model
 *   bun run desk C-01 --recorded   uses the recorded replies, free
 * Run it again to pick up where it stopped. The state is in Postgres.
 */
import { parseArgs } from "node:util";
import type { Claim } from "../evals/claims/make.ts";
import type { SavedRun } from "../evals/score.ts";
import { claudeCli } from "./agents/claude-cli.ts";
import { LIMITS } from "./budget.ts";
import { decide, open, work } from "./desk.ts";
import { storedAnswers } from "./replay.ts";
import { PostgresStore } from "./store.ts";
import { ENDINGS, headline, plain, REASONS, UNCHECKED, usd } from "./words.ts";

const { positionals: [claimId], values } = parseArgs({ allowPositionals: true, options: { recorded: { type: "boolean", default: false } } });
const saved = (path: string) => Bun.file(new URL(`../evals/${path}`, import.meta.url));
const { claims } = await saved("claims/held-out.json").json() as { claims: Claim[] };
const claim = claims.find((c) => c.intake.claimId === claimId);
if (!claim) throw new Error("Name a claim from C-01 to C-30");

const store = new PostgresStore(process.env.DATABASE_URL ?? "postgres://claims@127.0.0.1:5544/claims");
await store.migrate();
const runId = `by-hand-${claimId}${values.recorded ? "-recorded" : ""}`;
await open(store, runId, { intake: { ...claim.intake, claimId: runId }, plan: "desk", model: "haiku", limits: LIMITS });

const state = await work(runId, { store, ...(values.recorded ? await recorded() : { model: claudeCli("haiku"), lookUp: async () => claim.records }) });

console.log(`\nClaim ${claimId}, ${claim.intake.documents.length} documents (invented)`);
console.log(`Path   ${state.path.join(" > ")}`);
console.log(`Cost   $${(state.spent.nanoUsd / 1e9).toFixed(4)} of $${(LIMITS.nanoUsd / 1e9).toFixed(4)}, ${state.steps} of ${LIMITS.steps} steps`);
if (state.busy) console.log("Another worker is in the middle of a call. Try again in a few minutes.");
else if (state.ended) console.log(`Ended  ${ENDINGS[state.ended.ending]}. ${state.ended.reasons.map((r) => REASONS[r]).join(". ")}.`);
else await askPerson();
await store.close();

async function askPerson() {
  const draft = state.draft!, sums = draft.sums!, code = state.hash!.slice(0, 6);
  console.log(`\nRecommendation: ${headline(draft)}`);
  for (const reason of draft.reasons) console.log(`  ${REASONS[reason]}`);
  console.log(`  Estimate ${usd(sums.estimateCents)}, deductible ${usd(sums.deductibleCents)}, left of the limit ${usd(sums.limitLeftCents)}`);
  console.log("\nEvidence");
  for (const { doc, line, quote } of draft.evidence) console.log(`  ${doc} line ${line}: "${plain(quote)}"`);
  console.log("\nNobody checked");
  for (const item of draft.notChecked) console.log(`  ${UNCHECKED[item]}`);
  const answer = prompt(`\nType ${code} to approve exactly this, or "refuse" to send it back:`)?.trim();
  if (answer !== code && answer !== "refuse") return console.log("Nothing was decided. The claim is still waiting.");
  const result = await decide(store, runId, { approve: answer === code, hash: state.hash!, by: "command line" });
  console.log(result.done ? "Done. The decision is in the log, and an approval is in the claims system." : `Not done: ${result.why}`);
}

/** The recorded replies that this run has not used yet. */
async function recorded() {
  const runs = (await saved("results/runs/desk.jsonl").text()).trim().split("\n").map((line) => JSON.parse(line) as SavedRun);
  const { events } = runs.find((r) => r.claimId === claimId && r.repeat === 1)!;
  return storedAnswers(events.slice((await store.load(runId)).events.length));
}
