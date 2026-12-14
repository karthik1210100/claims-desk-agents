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
import { sheet } from "./sheet.ts";
import { PostgresStore } from "./store.ts";
import { ENDINGS, REASONS } from "./words.ts";

const NOT_DONE = {
  not_waiting: "Not done: the claim is no longer waiting for a decision. Nothing was written.",
  changed_since_shown: "Not done: the recommendation changed after it was shown. Nothing was written. Run the desk again.",
  already_settled: "Not done: this claim is already settled in the claims system. Nothing was written.",
};

const { positionals: [claimId], values } = parseArgs({ allowPositionals: true, options: { recorded: { type: "boolean", default: false } } });
const saved = (path: string) => Bun.file(new URL(`../evals/${path}`, import.meta.url));
const { claims } = await saved("claims/held-out.json").json() as { claims: Claim[] };
const claim = claims.find((c) => c.intake.claimId === claimId);
if (!claim) throw new Error("Name a claim from C-01 to C-30");

const store = new PostgresStore(process.env.DATABASE_URL ?? "postgres://claims@127.0.0.1:5544/claims");
await store.migrate();
const runId = `by-hand-${claimId}${values.recorded ? "-recorded" : ""}`;
// The claim keeps its own number in every run, so the claims system takes one line for it however often it is worked.
await open(store, runId, { intake: claim.intake, plan: "desk", model: "haiku", limits: LIMITS });

const state = await work(runId, { store, ...(values.recorded ? await recorded() : { model: claudeCli("haiku"), lookUp: async () => claim.records }) });

console.log(`\nClaim ${claimId}, ${claim.intake.documents.length} documents (invented)`);
console.log(`Path   ${state.path.join(" > ")}`);
console.log(`Cost   $${(state.spent.nanoUsd / 1e9).toFixed(4)} of $${(LIMITS.nanoUsd / 1e9).toFixed(4)}, ${state.steps} of ${LIMITS.steps} steps`);
if (state.busy) console.log("Another worker is in the middle of a call. Try again in a few minutes.");
else if (state.ended) console.log(`Ended  ${ENDINGS[state.ended.ending]}. ${state.ended.reasons.map((r) => REASONS[r]).join(". ")}.`);
else await askPerson();
await store.close();

async function askPerson() {
  const code = state.hash!.slice(0, 6);
  console.log(`\n${sheet(state)}`);
  const answer = prompt(`\nType ${code} to approve exactly this, or "reject draft" to turn it down:`)?.trim();
  if (answer !== code && answer !== "reject draft") return console.log("Nothing was decided. The claim is still waiting.");
  const approve = answer === code, result = await decide(store, runId, { approve, hash: state.hash!, by: "command line" });
  if (!result.done) return console.log(NOT_DONE[result.why]);
  console.log(approve ? "Approved. The decision is in the log, and its line is in the claims system."
    : "Turned down. Nothing was written to the claims system. The claim now needs to be worked by hand.");
}

/** The recorded replies that this run has not used yet. */
async function recorded() {
  const runs = (await saved("results/runs/desk.jsonl").text()).trim().split("\n").map((line) => JSON.parse(line) as SavedRun);
  const { events } = runs.find((r) => r.claimId === claimId && r.repeat === 1)!;
  return storedAnswers(events.slice((await store.load(runId)).events.length));
}
