import { expect, test } from "bun:test";
import { z } from "zod";
import { SCHEMAS } from "../src/agents/prompts.ts";

/** Every string an agent can send, as [path, schema]. */
function strings(node: unknown, defs: Record<string, unknown>, at = ""): [string, Record<string, unknown>][] {
  if (typeof node !== "object" || node === null) return [];
  const n = node as Record<string, unknown>;
  if (typeof n.$ref === "string") return strings(defs[n.$ref.replace("#/$defs/", "")], defs, at);
  if (n.type === "string") return [[at, n]];
  return Object.entries(n).filter(([key]) => key !== "$defs")
    .flatMap(([key, child]) => strings(child, defs, ["properties", "items", "anyOf"].includes(key) ? at : `${at}/${key}`));
}

test("no agent can send a message: every string is from a list, matches a strict pattern, or is a checked quote", () => {
  for (const [agent, schema] of Object.entries(SCHEMAS)) {
    const json = z.toJSONSchema(schema) as { $defs?: Record<string, unknown> };
    const found = strings(json, json.$defs ?? {});
    expect(found.length).toBeGreaterThan(3);
    const free = found.filter(([at, s]) => !s.enum && !s.pattern && !at.endsWith("/quote")).map(([at]) => `${agent}${at}`);
    expect(free).toEqual([]);
  }
});

test("no shape accepts a field that is not in it, so a reply cannot carry extra instructions", () => {
  const open: string[] = [];
  const look = (node: unknown, at: string) => {
    if (typeof node !== "object" || node === null) return;
    const n = node as Record<string, unknown>;
    if (n.type === "object" && n.additionalProperties !== false) open.push(at);
    for (const [key, child] of Object.entries(n)) look(child, `${at}/${key}`);
  };
  for (const [agent, schema] of Object.entries(SCHEMAS)) look(z.toJSONSchema(schema), agent);
  expect(open).toEqual([]);
});
