import { expect, test } from "bun:test";
import { randomRun } from "../evals/random.ts";

test("300 random misbehaving runs stay inside every limit", async () => {
  const runs = await Promise.all(Array.from({ length: 300 }, (_, seed) => randomRun(seed)));
  expect(runs.flatMap((r, seed) => r.broken.map((rule) => `${seed}: ${rule}`))).toEqual([]);
  // The test means something only if the runs really reach the odd corners.
  const endings = new Set(runs.map((r) => r.ending));
  for (const ending of ["paid", "returned_by_person", "handed_to_person: budget_reached", "handed_to_person: reviewer_not_satisfied", "handed_to_person: invalid_answers", "handed_to_person: model_unavailable"])
    expect(endings).toContain(ending);
});
