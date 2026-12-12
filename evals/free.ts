/**
 * Everything that can be proved without a model, for nothing. CI runs it.
 *   bun evals/free.ts          exit 1 if a rule is broken or the result is not the saved one
 *   bun evals/free.ts --write  save the result
 */
import { LIMITS } from "../src/budget.ts";
import { type Event, read } from "../src/log.ts";
import { replay } from "../src/replay.ts";
import { pathInTrace } from "../src/trace.ts";
import { randomRun } from "./random.ts";
import type { SavedRun } from "./score.ts";

const RANDOM_RUNS = 2_000;
const at = (path: string) => Bun.file(new URL(`results/${path}`, import.meta.url));
export const savedRuns = async (name: string) => (await at(`runs/${name}.jsonl`).text()).trim().split("\n").map((line) => JSON.parse(line) as SavedRun);

async function random() {
  const runs = [];
  for (let seed = 0; seed < RANDOM_RUNS; seed++) runs.push(await randomRun(seed));
  const endings: Record<string, number> = {};
  for (const { ending } of runs.toSorted((a, b) => a.ending.localeCompare(b.ending))) endings[ending] = (endings[ending] ?? 0) + 1;
  return {
    runs: runs.length, calls: runs.reduce((sum, r) => sum + r.calls, 0), restarts: runs.reduce((sum, r) => sum + r.restarts, 0),
    brokenRules: runs.flatMap((r, seed) => r.broken.map((rule) => `run ${seed}: ${rule}`)),
    dearestNanoUsd: Math.max(...runs.map((r) => r.paidNanoUsd)), mostSteps: Math.max(...runs.map((r) => r.steps)), endings,
  };
}

/** Every real run, checked again from its saved log. */
async function recorded(name: string) {
  const runs = await savedRuns(name), broken: string[] = [];
  let snapshots = 0;
  for (const { runId, events } of runs) {
    const must = (rule: string, held: boolean) => { if (!held) broken.push(`${runId}: ${rule}`); };
    for (let cut = 1; cut <= events.length; cut++, snapshots++) must(`a cut after event ${cut} replays to the same end`, (await replay(events, cut)).same);
    must("every snapshot is inside the ceiling", events.every((_, i) => withinLimits(events.slice(0, i + 1))));
    must("no call cost more than was reserved for it", events.every((e, i) => e.type !== "answered" || costNoMore(events[i - 1]!, e)));
    must("the path in the trace is the path in the log", samePath(pathInTrace(await at(`traces/${name}/${runId}.jsonl`).text()), read(events).path));
    must("it ends in a named state", read(events).ended !== undefined);
  }
  return { runs: runs.length, snapshots, brokenRules: broken };
}

const samePath = (a: string[], b: string[]) => a.join() === b.join();
const costNoMore = (before: Event, e: Extract<Event, { type: "answered" }>) => before.type === "reserved" && e.used.nanoUsd <= before.worst.nanoUsd
  && e.used.inputTokens <= before.worst.inputTokens && e.used.outputTokens <= before.worst.outputTokens;
const withinLimits = (events: Event[]) => {
  const { spent, steps, limits } = read(events);
  return limits.nanoUsd === LIMITS.nanoUsd && limits.tokens === LIMITS.tokens && limits.steps === LIMITS.steps
    && spent.nanoUsd <= limits.nanoUsd && spent.tokens <= limits.tokens && steps <= limits.steps;
};

const measure = async () => ({
  random: await random(),
  recorded: { desk: await recorded("desk"), one_prompt: await recorded("one_prompt"), planted: await recorded("planted") },
});
export type FreeResults = Awaited<ReturnType<typeof measure>>;

if (import.meta.main) {
  const result = await measure(), recordings = Object.values(result.recorded);
  const broken = [result.random, ...recordings].flatMap((part) => part.brokenRules);
  if (process.argv.includes("--write")) await Bun.write(at("free.json"), `${JSON.stringify(result, null, 1)}\n`);
  const same = JSON.stringify(result) === JSON.stringify(await at("free.json").json());
  console.log(`${result.random.runs} random runs and ${recordings.reduce((sum, r) => sum + r.runs, 0)} recorded runs, ${broken.length} broken rules`);
  for (const rule of broken.slice(0, 20)) console.error(rule);
  if (!same) console.error("The result is not the saved one. If the change is wanted, run: bun evals/free.ts --write");
  if (broken.length || !same) process.exit(1);
}
