import { expect, test } from "bun:test";
import { decide } from "../src/desk.ts";
import type { Event } from "../src/log.ts";
import { replay } from "../src/replay.ts";
import { extraction } from "./fixtures.ts";
import { AGREE, run, scripted, sendBack } from "./scripted.ts";

/** A run with a bad answer, a failed call, work sent back and a person's approval. */
async function eventful(): Promise<Event[]> {
  const { store, runId, state } = await run(scripted({
    extractor: (n) => { if (n === 1) throw new Error("down"); return n === 2 ? { nonsense: true } : extraction(); },
    reviewer: (n) => n === 1 ? sendBack("damage_fits_story") : AGREE,
  }).model);
  await decide(store, runId, { approve: true, hash: state.hash!, by: "adjuster-1" });
  return (await store.load(runId)).events;
}

test("cut at every event, the stored replies lead to the same log and the same ending", async () => {
  const events = await eventful();
  expect(events.at(-1)).toMatchObject({ type: "ended", ending: "paid" });
  for (let cut = 1; cut <= events.length; cut++) expect(await replay(events, cut)).toEqual({ same: true });
});

test("a log that was changed by hand does not replay", async () => {
  const events = await eventful();
  const changed = structuredClone(events);
  const draft = changed.findLast((e) => e.type === "assessed")!;
  draft.draft.payoutCents = 2_000_000;
  expect(await replay(changed, 1)).toEqual({ same: false, at: changed.indexOf(draft) });
});
