import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { trace } from "@opentelemetry/api";
import { decide } from "../src/desk.ts";
import { read } from "../src/log.ts";
import { pathInTrace, recordTraces } from "../src/trace.ts";
import { AGREE, run, scripted, sendBack } from "./scripted.ts";

const dir = mkdtempSync(`${tmpdir()}/claims-traces-`);
const stop = recordTraces(dir);
afterAll(async () => { await stop(); trace.disable(); rmSync(dir, { recursive: true }); });

test("the trace of a run shows the same path as its log, and one trace id throughout", async () => {
  const { store, state } = await run(scripted({ reviewer: (n) => n === 1 ? sendBack("estimate_total") : AGREE }).model, { runId: "traced" });
  await decide(store, "traced", { approve: true, hash: state.hash!, by: "adjuster-1" });
  const file = await Bun.file(`${dir}/traced.jsonl`).text(), log = read((await store.load("traced")).events);
  expect(pathInTrace(file)).toEqual(log.path);
  expect(log.path.slice(-2)).toEqual(["person", "paid"]);
  expect(new Set(file.match(/"traceId":"\w+"/g)).size).toBe(1);
});

test("a run that is handed over shows that too", async () => {
  const { store } = await run(scripted().model, { runId: "stopped", limits: { steps: 2 } });
  expect(pathInTrace(await Bun.file(`${dir}/stopped.jsonl`).text())).toEqual(read((await store.load("stopped")).events).path);
});
