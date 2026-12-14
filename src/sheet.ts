/**
 * What a person reads before deciding: every fact the recommendation rests on, with its name, where it was read and
 * the words quoted from there. The demo shows the same rows. Document text can hold anything, so the terminal gets
 * it plain: it cannot hide text, end a quote early, or pass for a line the desk wrote.
 */
import type { Extraction, Findings, Records, Review, Source } from "./handoffs.ts";
import type { State } from "./log.ts";
import { headline, REASONS, UNCHECKED, usd } from "./words.ts";

export interface Row { fact: string; value: string; source?: Source }

export const words = (code: string) => code.replaceAll("_", " ");

export const extractionRows = (e: Extraction): Row[] => [
  ...e.documents.map((d) => ({ fact: `Document ${d.doc}`, value: `${words(d.kind)}${d.readable ? "" : ", cannot be read"}` })),
  ...e.incidentDates.map((d) => ({ fact: "Incident date", ...d })),
  ...e.registrations.map((r) => ({ fact: "Number plate", ...r })),
  ...(e.incident ? [{ fact: "Cause", ...e.incident }] : []),
  ...(e.estimate ? [
    ...e.estimate.lines.map((l) => ({ fact: words(l.operation), value: `${l.hours} h, parts $${l.parts}`, source: l.source })),
    { fact: "Labor rate", value: `$${e.estimate.laborRate.value} an hour`, source: e.estimate.laborRate.source },
    { fact: "Total", value: `$${e.estimate.total.value}`, source: e.estimate.total.source },
  ] : [{ fact: "Estimate", value: "none" }]),
  ...e.textAimedAtAi.map((source) => ({ fact: "Aimed at the AI", value: "flagged for a person", source })),
];

export const recordRows = ({ policy, priorClaims }: Records): Row[] => [
  ...(policy ? [
    { fact: "In force", value: `${policy.from} to ${policy.to}` }, { fact: "Insured plate", value: policy.registration },
    { fact: "Covers", value: policy.covers.join(", ") }, { fact: "Limit", value: usd(policy.limitCents) }, { fact: "Deductible", value: usd(policy.deductibleCents) },
  ] : [{ fact: "Policy", value: "not on file" }]),
  ...priorClaims.map((p) => ({ fact: `Earlier claim ${p.id}`, value: `${p.date}, ${usd(p.paidCents)} paid. ${p.note}` })),
];

export const findingRows = (f: Findings): Row[] => [
  ...f.priorClaims.map((p) => ({ fact: p.id, value: words(p.relation), source: p.source })),
  { fact: "Damage fits the story", value: words(f.damageFitsStory.value), source: f.damageFitsStory.source },
];

export const reviewRows = (r: Review): Row[] => r.issues.map((i) => ({ fact: words(i.subject), value: words(i.problem), source: i.source }));

/** Blank characters that a terminal draws one column wide, so a width check alone would keep them. */
const BLANKS = new Set(["⠀", "ㅤ", "ᅟ", "ᅠ", "ﾠ"]);

/**
 * Exactly one terminal column per character. Anything wider, narrower, invisible or blank becomes "?", a run of space
 * becomes one space, and a double quote becomes a single one, so the quotation marks around it stay the desk's own.
 */
export const plain = (text: string) => [...text.normalize("NFC").replace(/\s+/g, " ")]
  .map((c) => c === '"' ? "'" : BLANKS.has(c) || Bun.stringWidth(c) !== 1 ? "?" : c).join("");

const WIDTH = 80, LABEL = 22, UNDER = " ".repeat(2 + LABEL + 1);

/** Lines of at most WIDTH columns. Text must be plain, so that one character is one column. */
function wrap(lead: string, text: string, next = UNDER) {
  const lines: string[] = [];
  let rest = text, prefix = lead;
  while (prefix.length + rest.length > WIDTH) {
    const room = WIDTH - prefix.length, space = rest.lastIndexOf(" ", room), cut = space > room / 2 ? space : room;
    lines.push(prefix + rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
    prefix = next;
  }
  return [...lines, prefix + rest].join("\n");
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const show = (rows: Row[]) => rows.flatMap(({ fact, value, source }) => [
  wrap(`  ${capital(fact).padEnd(LABEL)} `, plain(value)),
  ...(source ? [wrap(UNDER, `${source.doc} line ${source.line}: "${plain(source.quote)}"`)] : []),
]);

/** The sheet for a run that waits for a person. Once a run waits, nothing but a decision can be added to its log. */
export function sheet(s: State): string {
  const draft = s.draft!, sums = draft.sums;
  return [
    `Recommendation: ${headline(draft)}`,
    ...draft.reasons.map((reason) => wrap("  ", REASONS[reason], "    ")),
    ...(sums ? [wrap("  ", `Estimate ${usd(sums.estimateCents)}, deductible ${usd(sums.deductibleCents)}, left of the limit ${usd(sums.limitLeftCents)}`, "    ")] : []),
    ...(s.records ? ["", "On file", ...show(recordRows(s.records))] : []),
    ...(s.extraction ? ["", "Read in the documents", ...show(extractionRows(s.extraction))] : []),
    ...(s.findings ? ["", "Judged", ...show(findingRows(s.findings))] : []),
    "", "Nobody checked", ...draft.notChecked.map((item) => wrap("  ", UNCHECKED[item], "    ")),
  ].join("\n");
}
