import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "./model.ts";

export const CALL_TIMEOUT_MS = 120_000;

/**
 * Talks to a Claude model through the Claude Code CLI, which accepts either a Claude login or ANTHROPIC_API_KEY.
 * The CLI gets no tools, no settings and an empty folder.
 *
 * Left alone, one CLI call can hide several paid requests: when an answer hits the output limit, it asks again up to
 * three times. A spending limit of almost zero makes it stop after the first request, so one call is one request.
 */
export function claudeCli(model: string): Model {
  const cwd = mkdtempSync(join(tmpdir(), "claims-desk-"));
  return async ({ system, prompt, schema, maxOutputTokens }) => {
    const started = performance.now();
    const child = Bun.spawn([
      "claude", "-p", "--model", model, "--system-prompt", system, "--json-schema", JSON.stringify(schema),
      "--output-format", "stream-json", "--verbose", "--max-budget-usd", "0.000001", "--tools", "", "--setting-sources", "",
      "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
    ], {
      cwd, stdin: new Blob([prompt]), stdout: "pipe", stderr: "pipe", timeout: CALL_TIMEOUT_MS,
      env: { ...process.env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutputTokens), CLAUDE_CODE_MAX_RETRIES: "0" },
    });
    const [output] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const events = output.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const result = events.find((e) => e.type === "result");
    const usages = Object.values(result?.modelUsage ?? {}) as Record<string, number>[];
    // The message never repeats the CLI's own text, which can hold account details.
    if (!usages.length) throw new Error(`The model call failed (exit ${child.exitCode})`);
    const sum = (...keys: string[]) => usages.reduce((total, u) => total + keys.reduce((n, key) => n + (u[key] ?? 0), 0), 0);
    const reply = events.filter((e) => e.type === "assistant").flatMap((e) => e.message.content)
      .find((block) => block.type === "tool_use" && block.name === "StructuredOutput")?.input;
    return {
      reply, ms: Math.round(performance.now() - started),
      used: {
        inputTokens: sum("inputTokens", "cacheCreationInputTokens", "cacheReadInputTokens"), outputTokens: sum("outputTokens"),
        nanoUsd: Math.ceil(result.total_cost_usd * 1e9),
      },
    };
  };
}
