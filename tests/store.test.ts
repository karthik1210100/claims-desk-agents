import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { worstCase } from "../src/budget.ts";
import { decide, GIVE_UP_MS, open, work } from "../src/desk.ts";
import type { Event } from "../src/log.ts";
import { LIMITS } from "../src/budget.ts";
import { MemoryStore, PostgresStore, type Store, type Written } from "../src/store.ts";
import { intake, records } from "./fixtures.ts";
import { run, scripted } from "./scripted.ts";

const URL = process.env.DATABASE_URL ?? "postgres://claims@127.0.0.1:5544/claims";
const reachable = await new SQL(URL, { connectionTimeout: 2 })`select 1`.then(() => true, () => false);
if (!reachable && process.env.CI) throw new Error("CI must run the Postgres tests");
if (!reachable) console.warn("No Postgres: the crash and two-worker tests are SKIPPED. Start one with: bun run db");

const event = (n: number): Event => ({ type: "lost", agent: "extractor", ...(n && {}) });
const typeOf = (e: Event) => e.type;
const approved = (hash = "h"): Event => ({ type: "decided", approve: true, hash, by: "a" });
const line = (claimId: string, runId: string) => ({ claimId, runId, action: "pay" as const, payoutCents: 100, hash: "h", by: "a" });

const contract = (make: () => Store) => {
  const id = () => crypto.randomUUID();
  test("the second writer of a position gets nothing written", async () => {
    const store = make(), runId = id();
    expect(await store.append(runId, 0, [event(1)])).toBe("ok");
    expect(await store.append(runId, 0, [event(1), event(2)])).toBe("taken");
    expect((await store.load(runId)).events).toHaveLength(1);
  });
  test("events and the claims-system line are written together or not at all", async () => {
    const store = make(), claimId = id(), first = id(), second = id();
    expect(await store.append(first, 0, [approved()], line(claimId, first))).toBe("ok");
    expect(await store.append(second, 0, [approved()], line(claimId, second))).toBe("already_settled");
    expect((await store.load(second)).events).toEqual([]);
    expect((await store.written()).filter((w) => w.claimId === claimId)).toEqual([line(claimId, first)]);
  });
  test("a claims-system line is refused without an approval of that very draft beside it", async () => {
    const store = make(), runId = id();
    for (const beside of [event(1), approved("another draft"), { ...approved(), approve: false } as Event])
      expect(store.append(runId, 0, [beside], line(runId, runId))).rejects.toThrow("approval");
    await Bun.sleep(5);
    expect((await store.load(runId)).events).toEqual([]);
    expect((await store.written()).filter((w) => w.claimId === runId)).toEqual([]);
  });
  test("a log has no gaps", async () => {
    const store = make(), runId = id();
    expect(await store.append(runId, 3, [event(1)])).toBe("taken");
    expect((await store.load(runId)).events).toEqual([]);
  });
  test("an event comes back exactly as it was written, key order included", async () => {
    const store = make(), runId = id();
    const odd = { type: "answered", agent: "reviewer", reply: { z: 1, a: ["½ \u0000 'quote' {}"], "10": 2 }, used: { inputTokens: 1, outputTokens: 2, nanoUsd: 3 }, ms: 4 } as Event;
    await store.append(runId, 0, [odd]);
    expect(JSON.stringify((await store.load(runId)).events[0])).toBe(JSON.stringify(odd));
  });
};

describe("memory store", () => contract(() => new MemoryStore()));

describe.skipIf(!reachable)("Postgres store", () => {
  let store: PostgresStore, admin: SQL;
  beforeAll(async () => { store = new PostgresStore(URL); admin = new SQL(URL); await store.migrate(); });
  afterAll(async () => { await store.close(); await admin.close(); });
  contract(() => store);

  const start = async () => {
    const runId = crypto.randomUUID(), papers = { ...intake(), claimId: `X-${runId}` };
    await open(store, runId, { intake: papers, plan: "desk", model: "haiku", limits: LIMITS });
    return runId;
  };
  const lookUp = async () => records();
  const types = async (runId: string) => (await store.load(runId)).events.map(typeOf);
  const letTimePass = (runId: string) => admin`update events set at = at - interval '10 minutes' where run_id = ${runId}`;

  test("a worker killed in the middle of a paid call: the next one pays for no finished step again, and keeps the spent budget", async () => {
    const runId = await start();
    const child = Bun.spawn(["bun", `${import.meta.dir}/worker.ts`, URL, runId], { stdout: "pipe" });
    await child.stdout.getReader().read();
    child.kill("SIGKILL");
    await child.exited;

    const script = scripted();
    expect((await work(runId, { store, lookUp, model: script.model })).busy).toBe(true); // it may still be alive
    expect(script.asks).toHaveLength(0);

    await letTimePass(runId);
    const state = await work(runId, { store, lookUp, model: script.model });
    expect(state.waiting).toBe(true);
    expect(script.asks.map((a) => a.agent)).toEqual(["investigator", "reviewer"]); // the extractor's answer was kept
    expect(await types(runId)).toEqual(["opened", "reserved", "answered", "looked_up", "reserved", "lost", "reserved", "answered", "assessed", "reserved", "answered"]);
    expect(state.spent.nanoUsd).toBe(worstCase(script.asks[0]!, "haiku").nanoUsd + 3 * 1_000_000);
  });

  test("a reply that arrives after its worker was given up on is dropped", async () => {
    const runId = await start(), slow = scripted(), quick = scripted();
    let arrive = () => {}, called = () => {};
    const inCall = new Promise<void>((resolve) => { called = resolve; }), held = new Promise<void>((resolve) => { arrive = resolve; });
    const late = work(runId, { store, lookUp, model: async (ask) => { called(); await held; return slow.model(ask); } });
    await inCall;
    await letTimePass(runId);
    await work(runId, { store, lookUp, model: quick.model });
    const before = await types(runId);
    arrive();
    expect((await late).waiting).toBe(true);
    expect(await types(runId)).toEqual(before);
  });

  test("ten workers on one claim make each paid call once", async () => {
    const runId = await start(), script = scripted();
    for (let round = 0; round < 10; round++) await Promise.all(Array.from({ length: 10 }, () => work(runId, { store, lookUp, model: script.model })));
    expect(script.asks.map((a) => a.agent)).toEqual(["extractor", "investigator", "reviewer"]);
  });

  test("ten people approving at once write one payment", async () => {
    const runId = await start();
    const { hash } = await work(runId, { store, lookUp, model: scripted().model });
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => decide(store, runId, { approve: true, hash: hash!, by: `adjuster-${i}` })));
    expect(answers.filter((a) => a.done)).toHaveLength(1);
    expect((await store.written()).filter((w: Written) => w.runId === runId)).toHaveLength(1);
  });

  test("the database itself refuses a payment that no event stands behind", async () => {
    expect(await admin`insert into claims_system values ('X-none', 'no-run', 0, 'pay', 100, 'h', 'nobody')`.then(() => "written", (e: { errno: string }) => e.errno)).toBe("23503");
  });
});

test("a lookup that fails leaves the run where it was, ready to go on", async () => {
  let broken = true;
  const script = scripted(), store = new MemoryStore();
  await open(store, "r", { intake: intake(), plan: "desk", model: "haiku", limits: LIMITS });
  const desk = { store, model: script.model, lookUp: async () => { if (broken) throw new Error("records are down"); return records(); } };
  expect(work("r", desk)).rejects.toThrow("records are down");
  await Bun.sleep(5);
  broken = false;
  expect((await work("r", desk)).waiting).toBe(true);
  expect(script.asks).toHaveLength(3);
});

test("a call has time to finish before it is given up", async () => {
  const { CALL_TIMEOUT_MS } = await import("../src/agents/claude-cli.ts");
  expect(GIVE_UP_MS).toBeGreaterThan(CALL_TIMEOUT_MS + 10_000);
});

test("opening a run twice keeps the first", async () => {
  const { store, runId } = await run(scripted().model);
  const before = (await store.load(runId)).events.length;
  await open(store, runId, { intake: intake(), plan: "one_prompt", model: "haiku", limits: LIMITS });
  expect((await store.load(runId)).events).toHaveLength(before);
});
