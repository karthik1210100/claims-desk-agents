/** Builds the demo into dist/: bun web/build.ts */
import { cpSync, mkdirSync } from "node:fs";
import type { Claim } from "../evals/claims/make.ts";
import { savedRuns } from "../evals/free.ts";
import { comparison, gates } from "../evals/report.ts";
import { score } from "../evals/score.ts";
import { LIMITS } from "../src/budget.ts";
import { caseFile } from "./steps.ts";

const at = (path: string) => new URL(path, import.meta.url).pathname;
const dist = at("../dist/");
mkdirSync(dist, { recursive: true });

const { claims } = await Bun.file(at("../evals/claims/held-out.json")).json() as { claims: Claim[] };
const firstRuns = async (plan: string) => (await savedRuns(plan)).filter((r) => r.repeat === 1);
const [desk, onePrompt, planted] = [await firstRuns("desk"), await firstRuns("one_prompt"), await firstRuns("planted")];
const pairs = claims.map((claim) => ({
  claim, desk: desk.find((r) => r.claimId === claim.intake.claimId)!, one: onePrompt.find((r) => r.claimId === claim.intake.claimId)!,
}));
await Bun.write(`${dist}cases.json`, JSON.stringify({ ceilingNanoUsd: LIMITS.nanoUsd, files: [...pairs.map((p) => caseFile(p.claim, p.desk)), ...planted.map((run) => caseFile(claims.find((c) => c.intake.claimId === run.claimId)!, run))] }));

const safe = (text: string | number) => String(text).replaceAll("**", "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const table = (head: string[], rows: (string | number)[][], className = "numbers") => `<div class="scroll" tabindex="0" role="region" aria-label="${safe(head.join(", "))}"><table class="${className}">
  <thead><tr>${head.map((cell) => `<th scope="col">${safe(cell)}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((row) => `<tr>${row.map((cell, i) => i ? `<td>${safe(cell)}</td>` : `<th scope="row">${safe(cell)}</th>`).join("")}</tr>`).join("")}</tbody>
</table></div>`;

const costs = pairs.map(({ claim, desk, one }) => ({ id: claim.intake.claimId, desk: score(claim, desk).nanoUsd, one: score(claim, one).nanoUsd }));
const usd = (nano: number) => `$${(nano / 1e9).toFixed(4)}`;
const share = (nano: number) => `${(100 * nano / LIMITS.nanoUsd).toFixed(2)}%`;
const bar = (c: (typeof costs)[number]) => `<button type="button" data-claim="${c.id}" aria-label="${c.id}: four agents ${usd(c.desk)}, one prompt ${usd(c.one)}. Open this claim">
  <span class="name">${c.id}</span>
  <span class="track"><i class="desk" style="width:${share(c.desk)}"></i><i class="one" style="left:${share(c.one)}"></i></span>
  <span class="tip"><strong>${usd(c.desk)}</strong> four agents<br><strong>${usd(c.one)}</strong> one prompt</span>
</button>`;

const results = `<section class="results">
  <h2>What each claim cost, against the ceiling</h2>
  <p>The desk checks the worst case of a call before it makes the call. If that might not fit under the ceiling, the claim goes to a person instead. These are the recorded runs in the folders above. Choose a bar to open its folder.</p>
  <div class="chart">
    <p class="legend"><span class="key desk"></span>Four agents <span class="key one"></span>One prompt</p>
    <div class="plot"><p class="ceiling"><span>Ceiling ${usd(LIMITS.nanoUsd)}</span></p>${costs.map(bar).join("\n")}</div>
    <p class="axis">${[0, 1, 2, 3].map((third) => `<span>${usd(LIMITS.nanoUsd * third / 3)}</span>`).join("")}</p>
  </div>
  <details><summary>The same costs as a table</summary>${table(["Claim", "Four agents", "One prompt"], costs.map((c) => [c.id, usd(c.desk), usd(c.one)]))}</details>
  <h2>${safe(comparison.title)}</h2>
  <p>${safe(comparison.text)}</p>
  ${table(comparison.head, comparison.rows)}
  <h2>The pass marks, set before the first run</h2>
  ${table(gates.head, gates.rows, "gates")}
</section>`;
await Bun.write(`${dist}index.html`, (await Bun.file(at("index.html")).text()).replace("<!-- results -->", () => results));

const built = await Bun.build({ entrypoints: [at("app.ts")], outdir: dist, target: "browser", minify: true });
if (!built.success) throw new AggregateError(built.logs);
cpSync(at("style.css"), `${dist}style.css`);
console.log(`Built ${dist}`);
