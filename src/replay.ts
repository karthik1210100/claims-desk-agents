import { decide, type Desk, work } from "./desk.ts";
import type { Event } from "./log.ts";
import { MemoryStore } from "./store.ts";

/** Takes the place of the model, the records and the person, and gives out what a stored log holds, in order. */
export function storedAnswers(events: readonly Event[]) {
  const left = [...events];
  const next = <T extends Event["type"]>(...types: T[]) => {
    const at = left.findIndex((e) => (types as string[]).includes(e.type));
    const found = at < 0 ? undefined : left.splice(at, 1)[0];
    if (!found) throw new Error(`The log holds no further ${types.join(" or ")} event`);
    return found as Extract<Event, { type: T }>;
  };
  const desk: Omit<Desk, "store"> = {
    lookUp: async () => next("looked_up").records,
    model: async () => {
      const event = next("answered", "lost");
      if (event.type === "lost") throw new Error("This call was lost");
      return { reply: event.reply, used: event.used, ms: event.ms };
    },
  };
  return { ...desk, decision: () => left.some((e) => e.type === "decided") ? next("decided") : undefined };
}

/**
 * Starts again from the first `cut` events of a stored log and feeds the desk the stored replies, records and decision.
 * The code makes every choice afresh, so the new log is the same only if the code still behaves as it did.
 * Two cuts move back by one event, because a step had not finished: between a reservation and its answer, and between a
 * decision and its ending, which are always written together.
 */
export async function replay(stored: readonly Event[], cut: number): Promise<{ same: true } | { same: false; at: number }> {
  const unfinished = ["reserved", "decided"].includes(stored[cut - 1]?.type ?? "");
  const start = unfinished ? cut - 1 : cut;
  const store = new MemoryStore(), runId = "replay", answers = storedAnswers(stored.slice(start));
  await store.append(runId, 0, stored.slice(0, start));

  // A replay that has left the stored path can ask for an answer the log does not hold. The comparison then shows where.
  const state = await work(runId, { store, ...answers }).catch(() => undefined);
  const decision = state?.waiting ? answers.decision() : undefined;
  if (decision) await decide(store, runId, decision);

  const { events } = await store.load(runId);
  const at = Array.from({ length: Math.max(events.length, stored.length) }, (_, i) => i)
    .find((i) => JSON.stringify(events[i]) !== JSON.stringify(stored[i]));
  return at === undefined ? { same: true } : { same: false, at };
}
