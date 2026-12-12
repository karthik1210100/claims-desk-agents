import type { Ask, Usage } from "./agents/model.ts";

export interface Limits { nanoUsd: number; tokens: number; steps: number; sendBacks: number }
/** Per claim. Money is counted in whole billionths of a dollar, so sums are exact. */
export const LIMITS: Limits = { nanoUsd: 15_000_000, tokens: 60_000, steps: 14, sendBacks: 2 };

/** The dearest rate that can apply to one token. Input is priced as a one-hour cache write, which costs twice plain input. */
const NANO_USD_PER_TOKEN: Record<string, { input: number; output: number }> = { haiku: { input: 200, output: 500 } };
/** Tokens the CLI and the API add around our text. 1,100 were measured. */
const OVERHEAD_TOKENS = 2_500;

/**
 * The most one call can cost, known before it is made. A token is at least one byte of text, so the byte count is a
 * ceiling on input tokens that needs no tokenizer and no network. The output limit is enforced by the API.
 */
export function worstCase(ask: Ask, model: string): Usage {
  const price = NANO_USD_PER_TOKEN[model];
  if (!price) throw new Error(`No price is known for the model "${model}", so its cost cannot be bounded`);
  const inputTokens = Buffer.byteLength(ask.system + ask.prompt + JSON.stringify(ask.schema)) + OVERHEAD_TOKENS;
  return { inputTokens, outputTokens: ask.maxOutputTokens, nanoUsd: inputTokens * price.input + ask.maxOutputTokens * price.output };
}

export const fits = (spent: { nanoUsd: number; tokens: number }, next: Usage, limits: Limits) =>
  spent.nanoUsd + next.nanoUsd <= limits.nanoUsd && spent.tokens + next.inputTokens + next.outputTokens <= limits.tokens;
