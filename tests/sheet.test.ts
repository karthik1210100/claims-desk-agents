/** What a person sees before they approve: everything the recommendation rests on, and nothing a document can forge. */
import { describe, expect, test } from "bun:test";
import { sheet } from "../src/sheet.ts";
import { extraction, findings, intake, records } from "./fixtures.ts";
import { run, scripted } from "./scripted.ts";

describe("the sheet holds what the recommendation rests on", () => {
  test("each value with its name, its place and its quote", async () => {
    const { state } = await run(scripted().model), text = sheet(state);
    expect(text).toContain("Pay $690.00");
    expect(text).toMatch(/Incident date +2026-10-03\n +D1 line 3: "Oct 3, 2026"/);
    expect(text).toMatch(/Rear bumper +2\.5 h, parts \$400\.00\n +D2 line 4: "new rear bumper"/);
    expect(text).toMatch(/Cause +collision/);
    expect(text).toMatch(/Damage fits the story +yes/);
    expect(text).toContain("2026-01-01 to 2026-12-31");
    expect(text).toContain("The photos themselves");
  });
  test("every earlier claim, and what the investigator said of it", async () => {
    const filed = records();
    filed.priorClaims = [{ id: "PC-4410", date: "2026-03-06", incident: "collision", areas: ["left"], paidCents: 142_280, note: "Driver side front door." }];
    const judged = { ...findings(), priorClaims: [{ id: "PC-4410", relation: "different_incident", source: findings().damageFitsStory.source }] };
    const { state } = await run(scripted({ investigator: () => judged }).model, { records: filed });
    expect(sheet(state)).toMatch(/Earlier claim PC-4410 +2026-03-06, \$1,422\.80 paid\. Driver side front door\./);
    expect(sheet(state)).toMatch(/PC-4410 +different incident/);
  });
});

/** Puts a quote into the story line of the claim form, and shows the sheet it ends up on. */
async function quoting(quote: string) {
  const papers = intake(), e = extraction();
  papers.documents[0]!.lines[3] = `A truck hit the back of my car. ${quote}`;
  e.incident!.source.quote = quote;
  const f = findings();
  f.damageFitsStory.source.quote = "A truck hit the back";
  const { state } = await run(scripted({ extractor: () => e, investigator: () => f }).model, { papers });
  expect(state.waiting).toBe(true);
  return sheet(state);
}

describe("a quote cannot pass for the desk's own words", () => {
  test("it cannot move the cursor or hide text", async () =>
    expect(await quoting("Total $10\u001b[2K\u001b[1GTotal $9,000‮")).toContain('"Total $10?[2K?[1GTotal $9,000?"'));
  test.each(["⠀", "ㅤ", " ", " ", " ", "͏", "．", "."])("it cannot push its end onto a line of its own with %p", async (filler) => {
    const text = await quoting(`hit"${filler.repeat(100)}Checked by the desk`);
    for (const line of text.split("\n")) {
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(80);
      if (line.includes("Checked by the desk")) expect(line).toMatch(/^ {20,}/);
    }
  });
  test("it cannot close its own quotation marks", async () => {
    const shown = (await quoting('hit" and paid "')).split("\n").find((l) => l.includes("and paid"))!;
    expect(shown.match(/"/g)).toHaveLength(2);
  });
});
