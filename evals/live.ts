/**
 * Runs the invented claims with a real model, through the Claude CLI. Costs money or quota, so it is run by hand.
 *   bun evals/live.ts --set held-out --plan desk --repeats 3
 *   bun evals/live.ts --set held-out --planted          the reviewer against planted mistakes
 * The state lives in Postgres. Stop it at any moment and run it again: finished calls are never paid for twice.
 */
import { mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { claudeCli } from "../src/agents/claude-cli.ts";
import { LIMITS } from "../src/budget.ts";
import { decide, open, work } from "../src/desk.ts";
import { type Plan, read } from "../src/log.ts";
import { PostgresStore } from "../src/store.ts";
import { recordTraces } from "../src/trace.ts";
import type { Claim } from "./claims/make.ts";
import { planted, PLANTS } from "./plants.ts";
import { type SavedRun, score } from "./score.ts";

const { values } = parseArgs({ options: {
  set: { type: "string", default: "dev" }, plan: { type: "string", default: "desk" }, planted: { type: "boolean", default: false },
  repeats: { type: "string", default: "1" }, only: { type: "string", default: "" }, round: { type: "string", default: "final" }, out: { type: "string", default: "" },
} });
const PARALLEL = 4, SPENDING_CAP_USD = 3.5;
const here = (path: string) => new URL(path, import.meta.url).pathname;
const plan = values.plan as Plan, name = values.planted ? "planted" : plan, out = values.out || here("results");

const { claims } = await Bun.file(here(`claims/${values.set}.json`)).json() as { claims: Claim[] };
const store = new PostgresStore(process.env.DATABASE_URL ?? "postgres://claims@127.0.0.1:5544/claims");
await store.migrate();
mkdirSync(`${out}/runs`, { recursive: true });
const stopTracing = recordTraces(`${out}/traces/${name}`);

const model = claudeCli("haiku");
const claimOf = (id: string) => claims.find((c) => c.intake.claimId === id)!;
const queue = Array.from({ length: Number(values.repeats) }, (_, i) => i + 1).flatMap((repeat) => (values.planted
  ? PLANTS[values.set]!.map((plant) => ({ claim: claimOf(plant.claimId), repeat, mistake: plant.mistake, model: planted(model, plant) }))
  : claims.map((claim) => ({ claim, repeat, mistake: undefined, model }))).filter((job) => job.claim.intake.claimId.includes(values.only)));
const finished: SavedRun[] = [];
let spentNanoUsd = 0;

await Promise.all(Array.from({ length: PARALLEL }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { claim, repeat, mistake } = job, { claimId } = claim.intake;
    if ((spentNanoUsd + PARALLEL * LIMITS.nanoUsd) / 1e9 > SPENDING_CAP_USD) throw new Error("The spending cap is near. Stopping.");
    const runId = `${values.round}-${claimId}-${repeat}-${name}`;
    // The claims system takes one line per claim for ever, so each repeat has to be a claim of its own.
    await open(store, runId, { intake: { ...claim.intake, claimId: runId }, plan, model: "haiku", limits: LIMITS });
    const state = await work(runId, { store, model: job.model, lookUp: async () => claim.records });
    // The stand-in for a person approves whatever it is shown. That is the worst case: a person who never looks.
    if (state.waiting) await decide(store, runId, { approve: true, hash: state.hash!, by: "stand-in that approves everything" });
    const { events } = await store.load(runId), saved = { runId, claimId, plan, repeat, mistake, events };
    const result = score(claim, saved);
    finished.push(saved);
    spentNanoUsd += read(events).spent.nanoUsd;
    console.log(`${result.right ? "right" : "WRONG"}  ${claimId}/${repeat}  ${mistake ?? claim.kind}  ->  ${result.action} ${result.payoutCents} ${result.reasons}  ${result.path.join(" ")}  $${(result.nanoUsd / 1e9).toFixed(4)}`);
  }
}));

finished.sort((a, b) => a.repeat - b.repeat || a.claimId.localeCompare(b.claimId));
await Bun.write(`${out}/runs/${name}.jsonl`, finished.map((run) => `${JSON.stringify(run)}\n`).join(""));
console.log(`${finished.length} runs, ${finished.filter((r) => score(claimOf(r.claimId), r).right).length} right, $${(spentNanoUsd / 1e9).toFixed(3)}`);
await stopTracing();
await store.close();
