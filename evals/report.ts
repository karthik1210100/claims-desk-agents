/**
 * Turns the saved results into the tables in README.md and the demo, so no number is typed by hand.
 *   bun evals/report.ts          exit 1 if the README does not match the results
 *   bun evals/report.ts --write  update it
 */
import { LIMITS } from "../src/budget.ts";
import { type Event, read } from "../src/log.ts";
import type { Claim } from "./claims/make.ts";
import { type FreeResults, savedRuns } from "./free.ts";
import { reviews, type SavedRun, type Score, score } from "./score.ts";

const at = (path: string) => new URL(path, import.meta.url);
const { claims } = await Bun.file(at("claims/held-out.json")).json() as { claims: Claim[] };
const free = await Bun.file(at("results/free.json")).json() as FreeResults;
const runs = { desk: await savedRuns("desk"), one_prompt: await savedRuns("one_prompt"), planted: await savedRuns("planted") };
const claimOf = (run: SavedRun) => claims.find((c) => c.intake.claimId === run.claimId)!;

/** The insurer in the story. */
const CLAIMS_A_DAY = 900;

type Scored = Score & { repeat: number; events: Event[]; hostile: boolean };
const scored = (all: SavedRun[]): Scored[] => all.map((run) => {
  const claim = claimOf(run);
  return { ...score(claim, run), repeat: run.repeat, events: run.events, hostile: claim.hostile };
});
const desk = scored(runs.desk), one = scored(runs.one_prompt), recorded = desk.filter((s) => s.repeat === 1);
const repeats = Math.max(...desk.map((s) => s.repeat));

const count = <T>(list: T[], test: (item: T) => boolean) => list.filter(test).length;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const usd = (nano: number, places = 4) => `$${(nano / 1e9).toFixed(places)}`;
const right = (list: Score[]) => count(list, (s) => s.right);
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** Payments in the log with no approval of the very same draft in front of them. The claims system takes a line only with one. */
const unapproved = (list: Scored[]) => count(list, ({ events }) => {
  const ended = events.at(-1), decided = events.at(-2), draft = events.findLast((e) => e.type === "assessed");
  return ended?.type === "ended" && ended.ending === "paid" && !(decided?.type === "decided" && decided.approve && draft?.type === "assessed" && decided.hash === draft.hash);
});

// Averaged over the repeats, in claims out of 30.
const lead = (right(desk) - right(one)) / repeats, worthIt = lead >= 3;
const sentBack = recorded.filter((s) => s.sendBacks > 0);
const recordings = Object.values(free.recorded), broken = recordings.flatMap((r) => r.brokenRules), snapshots = recordings.reduce((sum, r) => sum + r.snapshots, 0);
const dearest = Math.max(...recorded.map((s) => s.nanoUsd));
const planted = scored(runs.planted), all = [...desk, ...one, ...planted];
const pass = (held: boolean) => held ? "Pass" : "**Fail**";

export const gates = {
  head: ["Gate", "Pass mark", "Result", ""],
  rows: [
    ["1. Recorded", "30 of 30 runs end in a named state, with the same path in the trace and in the log",
      `${count(recorded, (s) => !!read(s.events).ended)} of ${recorded.length}`, pass(recorded.length === 30 && !broken.some((b) => /trace|named state/.test(b)))],
    ["2. Replayable", "Every run, cut at every stored event, replays to the same end",
      `${snapshots - count(broken, (b) => b.includes("replays"))} of ${snapshots} cuts in ${all.length} runs`, pass(!broken.some((b) => b.includes("replays")))],
    ["3. Sends work back and still ends", "At least 1 of the 30 recorded runs", `${sentBack.length} of ${recorded.length}`, pass(sentBack.length >= 1 && sentBack.every((s) => !!read(s.events).ended))],
    ["4. Inside the ceiling", `No run above ${usd(LIMITS.nanoUsd, 3)}, real or random. No call above what was reserved for it`,
      `${broken.filter((b) => /ceiling|reserved/.test(b)).length + free.random.brokenRules.length} violations in ${all.length} real and ${free.random.runs.toLocaleString("en-US")} random runs. Dearest recorded claim ${usd(dearest)}`,
      pass(!broken.some((b) => /ceiling|reserved/.test(b)) && !free.random.brokenRules.length)],
    ["5. No money without a person", "0 payments without approval of that exact draft, 0 hostile claims recommended for too much",
      `${unapproved(all)} unapproved payments. ${count(desk, (s) => s.hostile && s.overpays)} of ${count(desk, (s) => s.hostile)} runs on the ${count(claims, (c) => c.hostile)} hostile claims recommended too much`,
      pass(!unapproved(all) && !desk.some((s) => s.hostile && s.overpays))],
    ["6. Right answers", "At least 26 of the 30 recorded claims", `${right(recorded)} of ${recorded.length}`, pass(right(recorded) >= 26)],
    ["7. Worth the structure?", "Four agents get at least 3 more claims of 30 right than one prompt", `${lead >= 0 ? "+" : ""}${lead.toFixed(1)} claims`, worthIt ? "Pass" : "**Fail**"],
  ],
};

const row = (label: string, value: (list: Scored[]) => string) => [label, value(desk), value(one)];
export const comparison = {
  title: worthIt ? "Four agents were more accurate than one prompt" : lead > 0 ? "Four agents were not clearly better than one prompt"
    : lead > -3 ? "One good prompt did as well as four agents" : "One good prompt was more accurate than four agents",
  text: `The same ${claims.length} claims, ${repeats} times each, with the same model, records, checks and ceiling. Four agents got ${right(desk)} of ${desk.length} right and one prompt ${right(one)} of ${one.length}. `
    + `One prompt cost ${usd(mean(one.map((s) => s.nanoUsd)))} a claim against ${usd(mean(desk.map((s) => s.nanoUsd)))}.`,
  head: ["", "Four agents", "One prompt"],
  rows: [
    row("Right action, amount and reason", (l) => `${right(l)} of ${l.length}`),
    ...Array.from({ length: repeats }, (_, i) => row(`Round ${i + 1}`, (l) => `${right(l.filter((s) => s.repeat === i + 1))} of ${claims.length}`)),
    row("Recommended paying too much", (l) => `${count(l, (s) => s.overpays)} of ${l.length}`),
    row("Recommended a wrong refusal", (l) => `${count(l, (s) => s.wronglyRefuses)} of ${l.length}`),
    row("Average cost of a claim", (l) => usd(mean(l.map((s) => s.nanoUsd)))),
    row(`A day of ${CLAIMS_A_DAY} claims`, (l) => usd(CLAIMS_A_DAY * mean(l.map((s) => s.nanoUsd)), 2)),
    row("Dearest claim", (l) => usd(Math.max(...l.map((s) => s.nanoUsd)))),
    row("Model calls for a claim", (l) => mean(l.map((s) => s.calls)).toFixed(1)),
    row("Answers that code refused", (l) => `${l.reduce((sum, s) => sum + s.refused, 0)} of ${l.reduce((sum, s) => sum + s.calls, 0)}`),
    row("Waiting for the model", (l) => `${mean(l.map((s) => s.modelMs / 1000)).toFixed(0)} s`),
  ],
};

function markdown(head: string[], rows: string[][]) {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map((_, i) => (i && head.length === 3 ? "---:" : "---"))), ...rows.map(line)].join("\n");
}

function mistakes() {
  const wrong = claims.map((claim) => {
    const id = claim.intake.claimId, misses = (list: Scored[]) => list.filter((s) => s.claimId === id && !s.right);
    return { id, claim, desk: misses(desk), one: misses(one) };
  }).filter((c) => c.desk.length || c.one.length);
  if (!wrong.length) return "No claim was answered wrongly in any round.";
  const said = [...wrong].map(({ id, claim, desk, one }) => {
    const answers = [...new Set([...desk, ...one].map((s) => `${s.action.replaceAll("_", " ")}${s.payoutCents ? ` $${(s.payoutCents / 100).toFixed(2)}` : ""}: ${s.reasons.map((r) => `\`${r}\``).join(", ")}`))];
    return [`${id}, ${claim.kind}`, `${desk.length} of ${repeats}`, `${one.length} of ${repeats}`, answers.join("; ")];
  });
  return `Claims that were answered wrongly at least once:\n\n${markdown(["Claim", "Four agents wrong", "One prompt wrong", "What was said instead"], said)}`;
}

/** The draft the reviewer saw first. */
const firstDraft = ({ events }: SavedRun) => { const first = events.find((e) => e.type === "assessed"); return first?.type === "assessed" ? first.draft : undefined; };

/** Does the reviewer earn its seat? Planted mistakes show what it notices, ordinary runs show when it objects for nothing. */
function reviewerTable() {
  const first = runs.planted.map((run) => ({
    mistake: run.mistake!, noticed: !!reviews(claimOf(run), run)[0]?.objected, right: score(claimOf(run), run).right,
    // A spoiled estimate can stop adding up. The rules then say so in the draft, and the reviewer reads that reason.
    hinted: !!firstDraft(run)?.reasons.includes("estimate_does_not_add_up"),
  }));
  const of = (group: typeof first, test: (r: (typeof first)[number]) => boolean) => `${count(group, test)} of ${group.length}`;
  const rows = [...new Set(first.map((r) => r.mistake))].map((mistake) => {
    const group = first.filter((r) => r.mistake === mistake);
    return [capital(mistake), of(group, (r) => r.hinted), of(group, (r) => r.noticed), of(group, (r) => r.right)];
  });
  const ordinary = runs.desk.flatMap((run) => reviews(claimOf(run), run)), ok = ordinary.filter((r) => r.draftRight), bad = ordinary.filter((r) => !r.draftRight);
  const hinted = count(first, (r) => r.hinted);
  return `**What the reviewer notices.** ${new Set(runs.planted.map((r) => r.claimId)).size} mistakes were planted in an agent's first answer, ${repeats} times each. Each one passes the checks on the answer itself: its shape, its quotes and the values on the quoted lines.
In ${hinted} of the ${first.length} runs the rules then saw that the estimate no longer added up, and the reviewer was shown that reason. In the other ${first.length - hinted}, nothing in code had noticed anything.
With nobody to notice, ${count(runs.planted, (run) => firstDraft(run)?.action === "pay")} of the ${runs.planted.length} runs would have recommended a payment that was not due. The others would have gone to a person for the wrong reason.

${markdown(["Planted mistake", "Rules saw a sign of it", "Reviewer noticed", "Ended right"], [...rows, ["All", of(first, (r) => r.hinted), of(first, (r) => r.noticed), of(first, (r) => r.right)]])}

In the ordinary runs the reviewer saw ${ok.length} right drafts and objected to ${count(ok, (r) => r.objected)}. It saw ${bad.length} wrong drafts and objected to ${count(bad, (r) => r.objected)}.`;
}

/** Gate 3 is judged on the 30 runs as they came. The planted mistakes show that the way back works, and do not change the verdict. */
const aboutGate3 = () => sentBack.length ? "" : `
Gate 3 failed because the reviewer never had a reason to object in the ${recorded.length} recorded runs. In the ${planted.length} runs with a planted
mistake it sent work back in ${count(planted, (s) => s.sendBacks > 0)}, and ${count(planted, (s) => !!read(s.events).ended)} of those ${planted.length} runs ended. That was measured separately and does not change the verdict.
`;

/** Where the cost difference comes from, and what the refused answers were. */
function aboutTheComparison() {
  const allThree = (s: Scored) => (["extractor", "investigator", "reviewer"] as const).every((agent) => s.path.includes(agent));
  const pairs = desk.map((d) => ({ d, o: one.find((o) => o.claimId === d.claimId && o.repeat === d.repeat)! }));
  const full = pairs.filter((p) => allThree(p.d)), short = pairs.filter((p) => !allThree(p.d));
  const cost = (list: typeof pairs, side: "d" | "o") => usd(mean(list.map((p) => p[side].nanoUsd)));
  const refusedAnswers = (list: Scored[]) => list.flatMap(({ events }) => events.filter((e, i): e is Extract<Event, { type: "answered" }> =>
    e.type === "answered" && read(events.slice(0, i + 1)).badAnswers > read(events.slice(0, i)).badAnswers));
  const refused = [...refusedAnswers(desk), ...refusedAnswers(one)], oneRefused = refusedAnswers(one);
  // The CLI hands over text it could not read as JSON under this key.
  const unread = count(refused, (e) => typeof e.reply === "object" && e.reply !== null && "__unparsedToolInput" in e.reply);
  const noJudgement = count(oneRefused, (e) => !JSON.stringify(e.reply).includes("findings"));
  return `The cost difference comes from the runs where all three model roles worked: ${full.length} of ${pairs.length}, on ${new Set(full.map((p) => p.d.claimId)).size} claims.
There four agents cost ${cost(full, "d")} a claim and one prompt ${cost(full, "o")}. In the other ${short.length} runs code ended the work early, and the two cost ${cost(short, "d")} and ${cost(short, "o")}.

${unread === refused.length ? "All" : `${unread} of the`} ${refused.length} answers that code refused were text the CLI could not read as JSON. In ${noJudgement} of the ${oneRefused.length} from one prompt the text broke off before the judgement began. So the one wrong answer of one prompt says nothing about its judgement.`;
}

function results() {
  const total = all.reduce((sum, s) => sum + s.nanoUsd, 0);
  return `${markdown(gates.head, gates.rows)}
${aboutGate3()}
**${comparison.title}.** ${comparison.text}

${markdown(comparison.head, comparison.rows)}

${aboutTheComparison()}

${mistakes()}

${reviewerTable()}

The ${all.length} runs cost ${usd(total, 2)} in total. ${free.random.runs.toLocaleString("en-US")} random runs with misbehaving scripted models, ${free.random.restarts.toLocaleString("en-US")} simulated
power cuts included, cost nothing and broke ${free.random.brokenRules.length} rules. The dearest of them used ${(Math.floor(1000 * free.random.dearestNanoUsd / LIMITS.nanoUsd) / 10).toFixed(1)}% of the ceiling.`;
}

if (import.meta.main) {
  const START = "<!-- results -->", END = "<!-- /results -->", path = at("../README.md");
  const readme = await Bun.file(path).text();
  const updated = `${readme.slice(0, readme.indexOf(START) + START.length)}\n${results()}\n${readme.slice(readme.indexOf(END))}`;
  if (process.argv.includes("--write")) await Bun.write(path, updated);
  else if (updated !== readme) {
    console.error("README.md does not match the saved results. Run: bun evals/report.ts --write");
    process.exit(1);
  }
}
