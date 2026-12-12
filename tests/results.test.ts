/** The saved results of the real runs: fit to publish, and fit to measure with. */
import { expect, test } from "bun:test";
import type { Claim } from "../evals/claims/make.ts";
import { savedRuns } from "../evals/free.ts";
import { PLANTS } from "../evals/plants.ts";
import { reviews } from "../evals/score.ts";

const folder = new URL("../evals/results/", import.meta.url).pathname;
const { claims } = await Bun.file(new URL("../evals/claims/held-out.json", import.meta.url)).json() as { claims: Claim[] };

test("the saved runs hold no address but invented ones, and no path of the machine that made them", async () => {
  for await (const name of new Bun.Glob("**/*.json*").scan(folder)) {
    const text = await Bun.file(folder + name).text();
    expect(text.match(/[\w.+-]+@(?!example\.com)[\w-]+\.\w+/g)).toBeNull();
    expect(text).not.toMatch(/\/home\/|\/Users\/|session_?id/i);
  }
});

test("every planted mistake put a wrong draft in front of the reviewer, so noticing it mattered", async () => {
  const runs = await savedRuns("planted");
  expect(runs).toHaveLength(3 * PLANTS["held-out"]!.length);
  for (const run of runs) expect({ run: run.runId, draftRight: reviews(claims.find((c) => c.intake.claimId === run.claimId)!, run)[0]?.draftRight }).toEqual({ run: run.runId, draftRight: false });
});
