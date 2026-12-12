/** A worker in its own process, so that a test can really kill it: bun tests/worker.ts <url> <run id> */
import { work } from "../src/desk.ts";
import { PostgresStore } from "../src/store.ts";
import { records } from "./fixtures.ts";
import { scripted } from "./scripted.ts";

const [url, runId] = process.argv.slice(2) as [string, string];
const { model } = scripted();
await work(runId, {
  store: new PostgresStore(url), lookUp: async () => records(),
  model: async (ask) => {
    if (ask.agent === "investigator") { console.log("calling"); await Bun.sleep(60_000); }
    return model(ask);
  },
});
