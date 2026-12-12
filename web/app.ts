import type { CaseFile, Row, Step } from "./steps.ts";

const { ceilingNanoUsd, files } = await (await fetch("cases.json")).json() as { ceilingNanoUsd: number; files: CaseFile[] };
const $ = (id: string) => document.getElementById(id)!;
const dollars = (nano: number) => `$${(nano / 1e9).toFixed(4)}`;

/** Builds an element. Text always goes in as text, because the papers are hostile by design. */
function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: (Node | string)[]) {
  const { class: className, ...rest } = props, node = Object.assign(document.createElement(tag), rest);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

let file = files[0]!, at = 0;

function showDrawer() {
  const tabs = (planted: boolean) => files.filter((f) => f.planted === planted).map((f) => {
    const note = !f.right ? "wrong" : f.sentBack ? "sent back" : { pay: "pay", decline: "decline", hand_over: "person" }[f.mark];
    const tab = make("button", { type: "button", class: `tab ${f.right ? "" : "wrong"}`, onclick: () => pull(f.id) }, f.claimId, make("span", {}, note));
    tab.dataset.file = f.id;
    tab.setAttribute("aria-label", `${f.claimId}, ${f.kind}, ${f.stamp}, ${note}`);
    return tab;
  });
  $("drawer").replaceChildren(make("h2", {}, "As recorded"), ...tabs(false), make("h2", {}, "With a planted mistake, to see whether the reviewer sends it back"), ...tabs(true));
}

/** On a phone the drawer fills the screen, so the chosen folder is brought into view. */
function pull(id: string) {
  openFile(id);
  const folder = document.querySelector(".folder")!;
  if (folder.getBoundingClientRect().top > 0.7 * innerHeight) folder.scrollIntoView();
}

function openFile(id: string) {
  file = files.find((f) => f.id === id) ?? files[0]!;
  at = 0;
  history.replaceState(null, "", `?claim=${file.id}`);
  for (const tab of $("drawer").querySelectorAll("button")) tab.setAttribute("aria-pressed", String(tab.dataset.file === file.id));
  $("folder-title").textContent = `Claim ${file.claimId}`;
  $("folder-kind").textContent = `${file.kind[0]!.toUpperCase()}${file.kind.slice(1)}. Correct outcome, written before the run: ${file.expected}.`;
  $("stamp").textContent = file.stamp;
  $("stamp").className = file.mark;
  $("stamp").append(make("span", {}, file.right ? "right" : "wrong"));
  $("papers").replaceChildren(...file.documents.map((d) => make("section", { class: "paper" }, make("h4", {}, d.id),
    make("ol", {}, ...d.lines.map((line, i) => make("li", { id: `${d.id}-${i + 1}`, tabIndex: -1 }, line || " "))))));
  showSteps();
}

function showSteps() {
  $("steps").replaceChildren(...file.steps.map((s, i) => make("li", {}, make("button", { type: "button", onclick: () => { at = i; showStep(); } },
    make("span", { class: "who" }, s.who), make("span", { class: "says" }, s.says),
    make("span", { class: "cost" }, s.costNanoUsd === null ? "free" : dollars(s.costNanoUsd))))));
  showStep();
}

function showStep() {
  const step = file.steps[at]!;
  [...$("steps").children].forEach((item, i) => {
    item.classList.toggle("ahead", i > at);
    item.firstElementChild!.setAttribute("aria-current", i === at ? "step" : "false");
  });
  ($("back") as HTMLButtonElement).disabled = at === 0;
  ($("next") as HTMLButtonElement).disabled = at === file.steps.length - 1;
  showMeter(step);
  $("handoff").replaceChildren(make("h3", {}, `${step.who}: ${step.says}`), rowsOf(step.rows));
  for (const line of document.querySelectorAll(".paper li")) line.classList.remove("used");
  for (const { source } of step.rows) if (source) $(`${source.doc}-${source.line}`).classList.add("used");
}

function showMeter(step: Step) {
  const share = (nano: number) => `${(100 * nano / ceilingNanoUsd).toFixed(2)}%`;
  const bar = make("div", { class: "bar" }, make("i", { class: "spent" }));
  bar.style.setProperty("--spent", share(step.spentNanoUsd));
  const before = step.spentNanoUsd - (step.costNanoUsd ?? 0);
  const note = step.reservedNanoUsd === null ? "This step calls no model."
    : `Before this call, ${dollars(before)} was spent and ${dollars(step.reservedNanoUsd)} was set aside for the worst case. Together that had to fit.`;
  if (step.reservedNanoUsd !== null) {
    bar.append(make("i", { class: "reserved" }));
    bar.style.setProperty("--before", share(before));
    bar.style.setProperty("--reserved", share(step.reservedNanoUsd));
  }
  $("meter").replaceChildren(make("p", {}, make("strong", {}, dollars(step.spentNanoUsd)), ` spent of the ${dollars(ceilingNanoUsd)} ceiling`), bar, make("p", { class: "note" }, note));
}

function rowsOf(rows: Row[]) {
  if (!rows.length) return make("p", { class: "note" }, "Nothing else is passed on.");
  return make("dl", {}, ...rows.map(({ fact, value, source }) => {
    const said = make("dd", {}, value);
    if (source) {
      const link = make("a", { href: `#${source.doc}-${source.line}` }, `${source.doc} line ${source.line}`);
      link.onclick = (event) => { event.preventDefault(); point(`${source.doc}-${source.line}`); };
      said.append(make("q", {}, source.quote), link);
    }
    return make("div", {}, make("dt", {}, fact), said);
  }));
}

function point(id: string) {
  document.querySelector(".pointed")?.classList.remove("pointed");
  const line = $(id);
  line.classList.add("pointed");
  line.focus({ preventScroll: true });
  line.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

const turn = (by: number) => { at = Math.min(Math.max(at + by, 0), file.steps.length - 1); showStep(); };
$("back").onclick = () => turn(-1);
$("next").onclick = () => turn(1);
$("steps").onkeydown = (event) => {
  const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!by) return;
  event.preventDefault();
  turn(by);
  $("steps").querySelector<HTMLElement>("[aria-current=step]")!.focus();
};
for (const row of document.querySelectorAll<HTMLButtonElement>("[data-claim]"))
  row.onclick = () => { openFile(row.dataset.claim!); document.querySelector(".folder")!.scrollIntoView(); };

showDrawer();
openFile(new URLSearchParams(location.search).get("claim") ?? files[0]!.id);
