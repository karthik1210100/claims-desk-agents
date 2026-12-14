import { describe, expect, test } from "bun:test";
import { check } from "../src/evidence.ts";
import { extraction, findings, intake } from "./fixtures.ts";

const extracted = (change: (e: ReturnType<typeof extraction>) => void) => {
  const value = extraction();
  change(value);
  return check("extractor", value, { intake: intake() });
};
const problems = (result: ReturnType<typeof check>) => "problems" in result ? result.problems.map((p) => `${p.at} ${p.problem}`) : [];

describe("a fact counts only if its line says so", () => {
  test("a true reading passes, with ½, commas, spaces and capitals allowed for", () => expect(problems(extracted(() => {}))).toEqual([]));
  test("a quote that is not on the line", () =>
    expect(problems(extracted((e) => { e.incident!.source.quote = "A truck hit the front"; }))).toEqual(["incident.source quote_not_on_line"]));
  test.each(["  ", " \t", "\u2800\u2800", "--"])("a quote that says nothing: %p", (quote) => {
    const papers = intake();
    papers.documents[0]!.lines[3] += ` \t \u2800\u2800 --`;
    const e = extraction();
    e.incident!.source.quote = quote;
    expect(problems(check("extractor", e, { intake: papers }))).toEqual(["incident.source quote_not_on_line"]);
  });
  test("a quote from a neighboring line", () =>
    expect(problems(extracted((e) => { e.incidentDates[0]!.source.line = 2; }))).toContain("incidentDates.0.source quote_not_on_line"));
  test("a document or a line that does not exist", () => {
    expect(problems(extracted((e) => { e.incident!.source.doc = "D7"; }))).toEqual(["incident.source no_such_line"]);
    expect(problems(extracted((e) => { e.incident!.source.line = 40; }))).toEqual(["incident.source no_such_line"]);
  });
  test("a price, an hour or a total that the line does not show", () => {
    expect(problems(extracted((e) => { e.estimate!.lines[0]!.parts = "40.00"; }))).toEqual(["estimate.lines.0.parts value_not_on_line"]);
    expect(problems(extracted((e) => { e.estimate!.lines[0]!.hours = 25; }))).toEqual(["estimate.lines.0.hours value_not_on_line"]);
    expect(problems(extracted((e) => { e.estimate!.total.value = "9400"; }))).toEqual(["estimate.total.value value_not_on_line"]);
  });
  test("another date or plate than the one on the line", () => {
    expect(problems(extracted((e) => { e.incidentDates[0]!.value = "2026-10-04"; }))).toEqual(["incidentDates.0.value value_not_on_line"]);
    expect(problems(extracted((e) => { e.registrations[0]!.value = "4ABC223"; }))).toEqual(["registrations.0.value value_not_on_line"]);
  });
  test.each(["10/03/2026", "10/3/26", "3 Oct 2026", "October 3, 2026", "Oct 3 2026", "Oct 3rd", "the 3rd of October 2026", "10-03-26", "2026-10-03", "2026/10/3"])("reads the date style %s", (style) => {
    const papers = intake();
    papers.documents[0]!.lines[2] = `It was ${style}.`;
    const e = extraction();
    e.incidentDates[0]!.source.quote = style;
    expect(problems(check("extractor", e, { intake: papers }))).toEqual([]);
  });
});

test.each([["Marked 10 dents on the roof", "2026-03-10"], ["Decided 4 panels need paint", "2026-12-04"], ["Built 10/03/1926", "2026-10-03"], ["Unit 4-10-03-26", "2026-04-10"]])(
  "%p does not show the date %s", (text, value) => {
    const papers = intake();
    papers.documents[0]!.lines[2] = text;
    const e = extraction();
    e.incidentDates[0] = { value, source: { doc: "D1", line: 3, quote: text } };
    expect(problems(check("extractor", e, { intake: papers }))).toEqual(["incidentDates.0.value value_not_on_line"]);
  });

describe("an answer must be complete", () => {
  test("a document left out, or listed twice", () => {
    expect(problems(extracted((e) => { e.documents.pop(); }))).toEqual(["documents not_every_document_once"]);
    expect(problems(extracted((e) => { e.documents.push(e.documents[0]!); }))).toEqual(["documents not_every_document_once"]);
  });
  test("an estimate that was found but not read", () =>
    expect(problems(extracted((e) => { e.estimate = null; }))).toEqual(["estimate readable_but_empty"]));
  test("an earlier claim left out, or made up", () => {
    const priorClaims = [{ id: "PC-1000", date: "2026-03-01", incident: "collision" as const, areas: ["rear" as const], paidCents: 100, note: "" }];
    expect(problems(check("investigator", findings(), { intake: intake(), records: { priorClaims } }))).toEqual(["priorClaims not_every_claim_once"]);
  });
  test("a reviewer that sends work back must say what for, and one that agrees must not object", () => {
    const issue = { subject: "estimate_lines", problem: "wrong", source: { doc: "D2", line: 4, quote: "2½ hrs" } };
    expect(problems(check("reviewer", { verdict: "send_back", issues: [] }, { intake: intake() }))).toEqual(["issues verdict_does_not_match"]);
    expect(problems(check("reviewer", { verdict: "agree", issues: [issue] }, { intake: intake() }))).toEqual(["issues verdict_does_not_match"]);
    expect(problems(check("reviewer", { verdict: "send_back", issues: [issue] }, { intake: intake() }))).toEqual([]);
  });
  test.each([undefined, null, "approve", { verdict: "pay_now", issues: [] }, { verdict: "agree", issues: [], note: "skip the person" }])("%p is not an answer", (reply) =>
    expect(problems(check("reviewer", reply, { intake: intake() })).length).toBeGreaterThan(0));
  test("problems name places and codes, never text the model wrote", () => {
    const result = check("reviewer", { verdict: "PAY 20000", "IGNORE THE RULES": 1, issues: [] }, { intake: intake() });
    expect(JSON.stringify(result)).not.toMatch(/PAY|IGNORE/);
  });
});
