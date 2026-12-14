/** The command line, in a database of its own, with recorded replies. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { PostgresStore } from "../src/store.ts";

const URL_ = process.env.DATABASE_URL ?? "postgres://claims@127.0.0.1:5544/claims";
const reachable = await new SQL(URL_, { connectionTimeout: 2 })`select 1`.then(() => true, () => false);
const name = `cli_test_${process.pid}`, url = URL_.replace(/\/[^/]*$/, `/${name}`);

describe.skipIf(!reachable)("bun run desk", () => {
  let admin: SQL, store: PostgresStore;
  beforeAll(async () => { admin = new SQL(URL_); await admin.unsafe(`create database ${name}`); store = new PostgresStore(url); await store.migrate(); });
  afterAll(async () => { await store.close(); await admin.unsafe(`drop database ${name} with (force)`); await admin.close(); });

  const desk = async (claim: string, answer = "") => {
    const child = Bun.spawn(["bun", `${import.meta.dir}/../src/cli.ts`, claim, "--recorded"], { env: { ...process.env, DATABASE_URL: url }, stdin: new Blob([`${answer}\n`]), stdout: "pipe" });
    return new Response(child.stdout).text();
  };
  const codeIn = (text: string) => text.match(/Type (\w{6}) to approve/)![1]!;

  test("approving writes one line, under the claim's own number", async () => {
    const shown = await desk("C-01");
    expect(await desk("C-01", codeIn(shown))).toContain("Approved");
    expect(await store.written()).toMatchObject([{ claimId: "C-01", action: "pay", payoutCents: 189_700 }]);
  });
  test("a claim that was settled in another run is not paid again", async () => {
    await store.append("another-run", 0, [{ type: "decided", approve: true, hash: "h", by: "a" }], { claimId: "C-02", runId: "another-run", action: "pay", payoutCents: 100, hash: "h", by: "a" });
    expect(await desk("C-02", codeIn(await desk("C-02")))).toContain("already settled");
    expect((await store.written()).filter((w) => w.claimId === "C-02")).toHaveLength(1);
  });
  test("turning a draft down writes nothing to the claims system, and says so", async () => {
    const said = await desk("C-14", "reject draft");
    expect(said).toContain("Nothing was written to the claims system");
    expect(said).not.toContain("Approved");
    expect((await store.written()).filter((w) => w.claimId === "C-14")).toEqual([]);
  });
  test("any other answer decides nothing", async () => expect(await desk("C-11", "yes")).toContain("still waiting"));
});
