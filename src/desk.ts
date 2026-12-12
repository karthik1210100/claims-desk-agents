/** Runs a claim: ask the supervisor what is next, do it, write down what happened, repeat. */
import { context, type Context as TraceContext, type Span, SpanStatusCode, trace, TraceFlags } from "@opentelemetry/api";
import type { Agent, Model } from "./agents/model.ts";
import { ask } from "./agents/prompts.ts";
import { fits, type Limits, worstCase } from "./budget.ts";
import type { Intake, Records } from "./handoffs.ts";
import { type Event, type Plan, read, type State } from "./log.ts";
import { assess, type Draft } from "./rules.ts";
import type { Store } from "./store.ts";
import { route } from "./supervisor.ts";

export interface Desk { store: Store; model: Model; lookUp: (policyNumber: string) => Promise<Records> }
export type Progress = State & { /** A person has to decide. */ waiting: boolean; /** Another worker is in the middle of a call. */ busy: boolean };

/** Longer than any call can take. After this a reservation with no answer belongs to a worker that died. */
export const GIVE_UP_MS = 150_000;

const tracer = () => trace.getTracer("claims-desk");
const hashOf = (draft: Draft) => new Bun.CryptoHasher("sha256").update(JSON.stringify(draft)).digest("hex");

export async function open(store: Store, runId: string, claim: { intake: Intake; plan: Plan; model: string; limits: Limits }) {
  const span = tracer().startSpan(`claim ${claim.intake.claimId}`, { attributes: { "claims.run_id": runId, "claims.plan": claim.plan } });
  const { traceId, spanId } = span.spanContext();
  span.end();
  await store.append(runId, 0, [{ type: "opened", ...claim, traceparent: `00-${traceId}-${spanId}-01` }]);
}

/** Works until the run ends, needs a person, or turns out to be in another worker's hands. Safe to call again at any time. */
export async function work(runId: string, desk: Desk): Promise<Progress> {
  for (;;) {
    const { events, idleMs } = await desk.store.load(runId);
    const state = read(events), move = route(state);
    if (state.pending) {
      if (idleMs < GIVE_UP_MS) return { ...state, waiting: false, busy: true };
      await desk.store.append(runId, state.seq, [{ type: "lost", agent: state.pending.agent }]);
    } else if (move === "done" || move === "person") {
      return { ...state, waiting: move === "person", busy: false };
    } else {
      await step(runId, state, move, desk);
    }
  }
}

async function step(runId: string, s: State, move: Exclude<ReturnType<typeof route>, "done" | "person">, desk: Desk) {
  const put = (seq: number, event: Event) => desk.store.append(runId, seq, [event]);
  const handOver = (reasons: Extract<Event, { type: "ended" }>["reasons"]) =>
    inSpan(runId, s, "handed_to_person", async () => put(s.seq, { type: "ended", ending: "handed_to_person", reasons }));

  if (typeof move === "object") return handOver(move.end);
  if (move === "lookup") return inSpan(runId, s, move, async () => put(s.seq, { type: "looked_up", records: await desk.lookUp(s.intake.policyNumber) }));
  if (move === "assess") return inSpan(runId, s, move, async () => {
    const draft = assess(s.intake, s.records, s.extraction!, s.findings);
    return put(s.seq, { type: "assessed", draft, hash: hashOf(draft) });
  });

  const question = questionFor(move, s), worst = worstCase(question, s.model);
  if (!fits(s.spent, worst, s.limits)) return handOver(["budget_reached"]);
  // Writing the reservation claims the step. A worker that loses this race has not called the model yet.
  if (await put(s.seq, { type: "reserved", agent: move, worst }) !== "ok") return;
  await inSpan(runId, s, move, async (span) => {
    span.setAttributes({ "claims.reserved_nano_usd": worst.nanoUsd, "gen_ai.request.model": s.model });
    const answer = await desk.model(question).catch(() => undefined);
    if (!answer) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "no answer" });
      return put(s.seq + 1, { type: "lost", agent: move });
    }
    const { reply, used, ms } = answer;
    span.setAttributes({ "gen_ai.usage.input_tokens": used.inputTokens, "gen_ai.usage.output_tokens": used.outputTokens, "claims.nano_usd": used.nanoUsd });
    return put(s.seq + 1, { type: "answered", agent: move, reply: reply ?? null, used, ms });
  });
}

function questionFor(agent: Agent, s: State) {
  const redo = s.redo?.agent === agent ? s.redo : undefined;
  const seesRecords = agent !== "extractor", seesFacts = agent === "investigator" || agent === "reviewer", seesDraft = agent === "reviewer";
  return ask(agent, {
    intake: s.intake, records: seesRecords ? s.records : undefined, extraction: seesFacts ? s.extraction : undefined,
    findings: seesDraft ? s.findings : undefined, draft: seesDraft ? s.draft && { action: s.draft.action, reasons: s.draft.reasons } : undefined,
    lastAnswer: redo?.lastAnswer, problems: redo?.problems,
  });
}

export type Decision = { done: true } | { done: false; why: "not_waiting" | "changed_since_shown" | "already_settled" };

/** A person's answer. It counts only for the exact draft they saw, and the claims-system line is written in the same transaction. */
export async function decide(store: Store, runId: string, { approve, hash, by }: { approve: boolean; hash: string; by: string }): Promise<Decision> {
  const s = read((await store.load(runId)).events);
  if (s.pending || route(s) !== "person") return { done: false, why: "not_waiting" };
  if (hash !== s.hash) return { done: false, why: "changed_since_shown" };
  const { action, payoutCents, claimId, reasons } = s.draft!;
  if (action === "hand_over") return { done: false, why: "not_waiting" };
  return inSpan(runId, s, "person", async (span) => {
    const ending = !approve ? "returned_by_person" : action === "pay" ? "paid" : "declined";
    span.setAttribute("claims.ending", ending);
    const result = await store.append(runId, s.seq, [{ type: "decided", approve, hash, by }, { type: "ended", ending, reasons }],
      approve ? { claimId, runId, action, payoutCents, hash, by } : undefined);
    return result === "ok" ? { done: true } : { done: false, why: result === "taken" ? "not_waiting" : result };
  });
}

/** Every span of a run joins one trace, whichever worker or person caused it, because the log remembers the parent. */
async function inSpan<T>(runId: string, s: State, name: string, body: (span: Span) => Promise<T>): Promise<T> {
  const [, traceId, spanId] = s.traceparent.split("-") as [string, string, string];
  const parent: TraceContext = trace.setSpanContext(context.active(), { traceId, spanId, traceFlags: TraceFlags.SAMPLED, isRemote: true });
  const span = tracer().startSpan(name, { attributes: { "claims.run_id": runId, "claims.step": s.steps + 1 } }, parent);
  try { return await body(span); } finally { span.end(); }
}
