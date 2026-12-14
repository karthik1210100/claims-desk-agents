/** Reading what the Claude CLI prints. A bill that cannot be read must never count as free. */
import { expect, test } from "bun:test";
import { readAnswer } from "../src/agents/claude-cli.ts";

const usage = { haiku: { inputTokens: 10, cacheCreationInputTokens: 5, cacheReadInputTokens: 1, outputTokens: 20 } };
const printed = (result: object) => [
  { type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: { verdict: "agree" } }] } },
  { type: "result", ...result },
].map((e) => JSON.stringify(e)).join("\n");

test("the answer and its bill", () =>
  expect(readAnswer(printed({ modelUsage: usage, total_cost_usd: 0.0015 }))).toEqual({ reply: { verdict: "agree" }, used: { inputTokens: 16, outputTokens: 20, nanoUsd: 1_500_000 } }));
test.each([{}, { total_cost_usd: 0 }, { total_cost_usd: null }, { total_cost_usd: "0.1" }, { total_cost_usd: -1 }])("a call without a readable bill has failed: %p", (bill) =>
  expect(() => readAnswer(printed({ modelUsage: usage, ...bill }))).toThrow("bill"));
test("a call without token counts has failed", () => {
  expect(() => readAnswer(printed({ total_cost_usd: 0.1 }))).toThrow("bill");
  expect(() => readAnswer(printed({ modelUsage: { haiku: {} }, total_cost_usd: 0.1 }))).toThrow("bill");
});
