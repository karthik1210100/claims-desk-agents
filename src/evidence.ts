/** Checks a model's answer before anything uses it: the shape, the quotes, the values on the quoted lines, and completeness. */
import type { z } from "zod";
import { SCHEMAS } from "./agents/prompts.ts";
import type { Agent } from "./agents/model.ts";
import type { Extraction, Findings, Intake, Records, Review, Source } from "./handoffs.ts";

export interface Problem {
  /** Where in the answer, built by code from known field names. */
  at: string;
  problem: "wrong_shape" | "no_such_line" | "quote_not_on_line" | "value_not_on_line" | "not_every_document_once"
    | "readable_but_empty" | "not_every_claim_once" | "verdict_does_not_match";
}
export interface Answers { extractor: Extraction; investigator: Findings; reviewer: Review; one_prompt: { extraction: Extraction; findings: Findings } }
export type Checked<A extends Agent = Agent> = { value: Answers[A] } | { problems: Problem[] };
interface Facts { intake: Intake; records?: Pick<Records, "priorClaims"> }

export function check<A extends Agent>(agent: A, reply: unknown, facts: Facts): Checked<A> {
  const parsed = (SCHEMAS[agent] as unknown as z.ZodType<Answers[A]>).safeParse(reply);
  // A path holds only field names and positions from the schema. A field that the model invented is never repeated.
  if (!parsed.success) return { problems: parsed.error.issues.slice(0, 10).map((i) => ({ at: i.path.join(".") || "answer", problem: "wrong_shape" })) };

  const problems: Problem[] = [];
  const report = (at: string, problem: Problem["problem"]) => { problems.push({ at, problem }); };
  const lineOf = ({ doc, line }: Source) => facts.intake.documents.find((d) => d.id === doc)?.lines[line - 1];

  walk(parsed.data, "", (source, at) => {
    const line = lineOf(source);
    if (line === undefined) report(at, "no_such_line");
    else if (!saysSomething(source.quote) || !squash(line).includes(squash(source.quote))) report(at, "quote_not_on_line");
  });
  const shows = (at: string, source: Source, test: (line: string) => boolean) => {
    const line = lineOf(source);
    if (line !== undefined && !test(line)) report(at, "value_not_on_line");
  };

  const checkExtraction = (e: Extraction, at = "") => {
    if (!sameSet(e.documents.map((d) => d.doc), facts.intake.documents.map((d) => d.id))) report(`${at}documents`, "not_every_document_once");
    e.incidentDates.forEach((d, i) => shows(`${at}incidentDates.${i}.value`, d.source, (line) => showsDate(line, d.value, facts.intake.receivedOn)));
    e.registrations.forEach((r, i) => shows(`${at}registrations.${i}.value`, r.source, (line) => line.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(r.value)));
    if (!e.estimate && e.documents.some((d) => d.kind === "repair_estimate" && d.readable)) report(`${at}estimate`, "readable_but_empty");
    if (!e.estimate) return;
    for (const key of ["laborRate", "total"] as const) shows(`${at}estimate.${key}.value`, e.estimate[key].source, (line) => showsNumber(line, Number(e.estimate![key].value)));
    e.estimate.lines.forEach((l, i) => {
      // Zero is how "no parts" is written down, so the line need not show it.
      if (Number(l.parts)) shows(`${at}estimate.lines.${i}.parts`, l.source, (line) => showsNumber(line, Number(l.parts)));
      if (l.hours) shows(`${at}estimate.lines.${i}.hours`, l.source, (line) => showsNumber(line, l.hours));
    });
  };
  const checkFindings = (f: Findings, at = "") => {
    if (!sameSet(f.priorClaims.map((p) => p.id), (facts.records?.priorClaims ?? []).map((p) => p.id))) report(`${at}priorClaims`, "not_every_claim_once");
  };

  const value = parsed.data as unknown;
  if (agent === "extractor") checkExtraction(value as Extraction);
  if (agent === "investigator") checkFindings(value as Findings);
  if (agent === "one_prompt") {
    const both = value as Answers["one_prompt"];
    checkExtraction(both.extraction, "extraction.");
    checkFindings(both.findings, "findings.");
  }
  if (agent === "reviewer") {
    const review = value as Review;
    if ((review.verdict === "send_back") !== review.issues.length > 0) report("issues", "verdict_does_not_match");
  }
  return problems.length ? { problems } : { value: parsed.data };
}

function walk(value: unknown, at: string, visit: (source: Source, at: string) => void) {
  if (typeof value !== "object" || value === null) return;
  if ("quote" in value) return visit(value as Source, at);
  for (const [key, child] of Object.entries(value)) walk(child, at ? `${at}.${key}` : key, visit);
}

/** Spacing does not matter, and the prompt shows "<" as "‹". */
const squash = (text: string) => text.replaceAll("‹", "<").replace(/\s+/g, " ").trim();
/** Blanks and dashes are on nearly every line, so a quote shows something only with two letters or digits in it. */
const saysSomething = (quote: string) => (quote.match(/[\p{L}\p{N}]/gu) ?? []).length >= 2;
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && a.every((id) => b.includes(id));

const FRACTIONS: Record<string, string> = { "¼": ".25", "½": ".5", "¾": ".75" };
function showsNumber(line: string, value: number) {
  const plain = line.replace(/(\d*)\s?([¼½¾])/g, (_, whole, part) => `${whole || 0}${FRACTIONS[part]}`).replace(/(\d),(?=\d{3})/g, "$1");
  return (plain.match(/\d+(\.\d+)?|\.\d+/g) ?? []).some((n) => Number(n) === value);
}

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
/** A whole month name or its usual short form, so that "Marked 10" or "Decided 4" is not a date. */
const MONTH = "\\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const DATE_STYLES = [
  { style: /(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/g, order: ["y", "m", "d"] },
  { style: /(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/g, order: ["m", "d", "y"] },
  { style: new RegExp(`${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?`, "gi"), order: ["m", "d", "y"] },
  { style: new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}(?:,? (\\d{4}))?`, "gi"), order: ["d", "m", "y"] },
];
/** A date with no year is taken to be in the year the claim arrived. A two-digit year is in this century, a four-digit one is as written. */
function showsDate(line: string, iso: string, receivedOn: string) {
  return iso.length > 0 && DATE_STYLES.some(({ style, order }) => [...line.matchAll(style)].some((found) => {
    const part = Object.fromEntries(order.map((name, i) => [name, found[i + 1]]));
    const month = MONTHS.split("|").indexOf(part.m!.toLowerCase().slice(0, 3)) + 1 || Number(part.m);
    const year = !part.y ? receivedOn.slice(0, 4) : part.y.length === 2 ? `20${part.y}` : part.y;
    return iso === `${year}-${String(month).padStart(2, "0")}-${part.d!.padStart(2, "0")}`;
  }));
}
