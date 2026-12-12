/** The nodes that cost money. `one_prompt` is the baseline that does the first two jobs in a single call. */
export type Agent = "extractor" | "investigator" | "reviewer" | "one_prompt";

/** One question to a model. The answer may be anything: the desk checks it before using it. */
export interface Ask { agent: Agent; system: string; prompt: string; schema: object; maxOutputTokens: number }
export interface Usage { inputTokens: number; outputTokens: number; nanoUsd: number }
export interface Answer { reply: unknown; used: Usage; ms: number }
/** May throw. A call that throws is charged at its worst case, because nobody knows whether it was billed. */
export type Model = (ask: Ask) => Promise<Answer>;
