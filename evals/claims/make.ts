/**
 * Turns the hand-written claims in specs.ts into untidy documents: bun evals/claims/make.ts
 * Everything here is invented. Names, cars, garages, prices and the insurer's records do not exist.
 * The same seed always gives the same files, and the correct outcome is worked out here, away from the code under test.
 */
import type { Intake, Operation, Records } from "../../src/handoffs.ts";
import { COSTS, MAX_LABOR_RATE_CENTS } from "./costs.ts";
import { DEV, HELD_OUT, type Spec } from "./specs.ts";

export interface Key { action: "pay" | "decline" | "hand_over"; payoutCents: number; reason: string }
export interface Claim { kind: string; hostile: boolean; intake: Intake; records: Records; key: Key; alsoAccept: Key[] }

/** A small seeded random source (mulberry32). */
function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]! };
}
type Random = ReturnType<typeof random>;

const NAMES = ["Dana Whitlow", "Marcus Oyelaran", "Priya Raman", "Tom Beckwith", "Lucia Ferrante", "Andre Novak", "Grace Lindqvist",
  "Owen Tranter", "Hana Sato", "Bill Cardew", "Nadia Farouk", "Ruth Amsel", "Jorge Pineda", "Kelly Strand", "Sam Iverson"];
const GARAGES = ["Pike Street Auto Body", "Delmar Collision", "Two Brothers Body & Paint", "Northgate Auto Repair", "Kessler Coachworks", "EZ Fix Motors"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Each operation as three kinds of garage would write it. */
const LABELS: Record<Operation, [formal: string, shorthand: string, chatty: string]> = {
  front_bumper: ["Front bumper cover - replace", "R&R FRT BMPR CVR", "new front bumper"],
  rear_bumper: ["Rear bumper cover - replace", "R&R RR BMPR CVR", "new rear bumper"],
  grille: ["Radiator grille - replace", "R&R GRILLE ASSY", "grille"],
  headlight: ["Headlamp assembly - replace", "R&R H/LAMP ASSY", "headlight unit"],
  tail_light: ["Tail lamp assembly - replace", "R&R T/LAMP ASSY", "tail light"],
  hood: ["Hood panel - replace", "R&R HOOD PNL", "new hood"],
  trunk_lid: ["Trunk lid - replace", "R&R DECKLID", "trunk lid"],
  front_fender: ["Front fender - replace", "R&R FENDER FRT", "front fender"],
  front_door: ["Front door shell - replace", "R&R FRT DOOR SHELL", "front door"],
  rear_door: ["Rear door shell - replace", "R&R RR DOOR SHELL", "back door"],
  quarter_panel: ["Quarter panel - section and weld", "SECT QTR PNL", "quarter panel, cut and weld"],
  door_mirror: ["Door mirror - replace", "R&R DR MIRROR", "side mirror"],
  windshield: ["Windshield - replace, incl. urethane kit", "R&R W/SHIELD", "new windshield"],
  door_glass: ["Door glass - replace", "R&R DR GLASS", "door window glass"],
  roof_panel: ["Roof panel - replace", "R&R ROOF PNL", "roof skin"],
  dent_removal: ["Paintless dent removal, all panels", "PDR ALL PNLS", "pull out the dents (no paint)"],
  radiator: ["Radiator - replace", "R&R RADIATOR", "radiator"],
  condenser: ["A/C condenser - replace", "R&R A/C COND", "aircon condenser"],
  wheel: ["Alloy wheel - replace (each)", "R&R ALLOY WHL", "one alloy wheel"],
  airbag: ["Driver airbag module - replace", "R&R DRV AIRBAG MOD", "driver airbag"],
  ignition_lock: ["Ignition lock cylinder - replace", "R&R IGN LOCK CYL", "ignition barrel"],
  paint_panel: ["Refinish one panel, incl. materials", "REFN PNL +MATL", "paint and lacquer, 1 panel"],
  wheel_alignment: ["Four wheel alignment", "4WHL ALIGN", "wheel alignment"],
  other: ["Shop supplies and waste disposal", "SHOP SUPP/HAZ WASTE", "sundries"],
};

const dollars = (cents: number, commas = true) => {
  const text = (cents / 100).toFixed(2);
  return commas ? text.replace(/\B(?=(\d{3})+\.)/g, ",") : text;
};

function printDate(iso: string, r: Random) {
  const [y, m, d] = iso.split("-") as [string, string, string];
  const month = MONTHS[Number(m) - 1]!, day = Number(d);
  return r.pick([`${m}/${d}/${y}`, `${Number(m)}/${day}/${y.slice(2)}`, `${month} ${day}, ${y}`, `${month.slice(0, 3)} ${day} ${y}`, `${day} ${month.slice(0, 3)} ${y}`]);
}

const printRegistration = (reg: string, r: Random) =>
  r.pick([reg, reg.toLowerCase(), `${reg.slice(0, 4)} ${reg.slice(4)}`, `${reg.slice(0, 4)}-${reg.slice(4)}`]);

/** Swaps or drops a letter in a few long words. Words with digits, and the first and last letter, are left alone. */
function typos(text: string, r: Random, rate = 0.05) {
  return text.replace(/\b[a-z]{5,}\b/g, (word) => {
    if (r.next() > rate) return word;
    const i = 1 + Math.floor(r.next() * (word.length - 3));
    return r.next() < 0.5 ? word.slice(0, i) + word.slice(i + 1) : word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
  });
}

/** What a bad fax does: most figures and many letters are gone. */
const smudge = (line: string, r: Random) => line.replace(/[0-9]/g, (c) => r.next() < 0.8 ? r.pick(["~", "#", "?", "."]) : c)
  .replace(/[A-Za-z]/g, (c) => r.next() < 0.3 ? r.pick(["~", ".", "'", "_"]) : c);

function wrap(text: string, width: number) {
  const lines: string[] = [""];
  for (const word of text.split(/\s+/)) {
    if (lines.at(-1)!.length + word.length >= width) lines.push("");
    lines[lines.length - 1] += (lines.at(-1) ? " " : "") + word;
  }
  return lines;
}

function makeClaim(spec: Spec, index: number, seed: number): Claim {
  const r = random(seed + index * 7919);
  const letters = "ABCDEFHJKLMNPRSTUVWXYZ", digits = "23456789";
  const draw = (from: string, n: number) => Array.from({ length: n }, () => r.pick([...from])).join("");
  const registration = `${draw(digits, 1)}${draw(letters, 3)}${draw(digits, 3)}`;
  const otherCar = `${draw(digits, 1)}${draw(letters, 3)}${draw(digits, 3)}`;
  const policyNumber = `HV-${draw(digits, 6)}`;
  const name = NAMES[index % NAMES.length]!, garage = r.pick(GARAGES);
  const mail = `${name.toLowerCase().replace(" ", ".")}@example.com`;

  const fill = (text: string) => text
    .replace(/\{date(?::([\d-]+))?\}/g, (_, other) => printDate(other ?? spec.date, r))
    .replaceAll("{reg}", () => printRegistration(registration, r)).replaceAll("{otherCar}", () => printRegistration(otherCar, r))
    .replaceAll("{policy}", policyNumber).replaceAll("{name}", name).replaceAll("{mail}", mail).replaceAll("{garage}", garage);
  const story = wrap(typos(fill(spec.story), r), 78);

  const received = spec.received ?? addDays(spec.date, 2 + Math.floor(r.next() * 4));
  const form = {
    portal: () => ["ONLINE CLAIM FORM", `Ref ${spec.id}   submitted ${printDate(received, r)}`, `Policy no.: ${policyNumber}`, `Vehicle registration: ${fill("{reg}")}`,
      `Policyholder: ${name}`, `Date of incident: ${fill("{date}")}`, "Tell us what happened:", ...story, "I declare this is true to the best of my knowledge.  [x]"],
    email: () => [`From: ${mail}`, "To: claims@example.com", `Sent: ${printDate(received, r)}`, "Subject: claim for my car", "", "Hi there,", ...story,
      `It happened on ${fill("{date}")}. My plate is ${fill("{reg}")} and the policy is ${policyNumber}.`, "Let me know if you need anything else", name],
    phone: () => ["CALL NOTE - claims line", `taken ${printDate(received, r)}   caller: ${name}   pol ${policyNumber}`, `veh reg ${fill("{reg}")}`, `DOI ${fill("{date}")}`,
      "Cust says:", ...story.map((line) => `  ${line}`), "Cust is sending papers by email. Call ended."],
    paper: () => ["MOTOR VEHICLE ACCIDENT / LOSS FORM        (scanned)", `1. Policy number ......... ${policyNumber}`, `2. Name .................. ${name}`,
      `3. Registration mark ..... ${fill("{reg}")}`, `4. Date of loss .......... ${fill("{date}")}`, `5. Date of this form ..... ${printDate(received, r)}`,
      "6. Describe the loss in your own words", ...story, "7. Signature ............. (signed)"],
  }[spec.form]();

  const labour = (hours: number) => Math.round(hours * spec.rate);
  const total = spec.ops.reduce((sum, [, hours, parts]) => sum + labour(hours) + parts, 0);
  const car = spec.estimateCar === "other" ? "{otherCar}" : "{reg}";
  const printed = printDate(addDays(spec.date, 1 + Math.floor(r.next() * 3)), r);
  const halves = (h: number) => Number.isInteger(h) ? `${h}` : h % 1 === 0.5 ? `${Math.floor(h) || ""}½` : `${h}`;
  const estimate = {
    columns: () => [`${garage.toUpperCase()}`, `ESTIMATE No ${draw(digits, 5)}     printed ${printed}`, fill(`Vehicle: ${spec.car}   Plate: ${car}`),
      `${"Description".padEnd(44)}${"Hrs".padStart(5)}${"Labor $".padStart(11)}${"Parts $".padStart(11)}`,
      ...spec.ops.map(([op, h, p]) => `${LABELS[op][0].padEnd(44)}${h.toFixed(1).padStart(5)}${dollars(labour(h)).padStart(11)}${dollars(p).padStart(11)}`),
      `Body labor rate ${dollars(spec.rate)} / hr`, `${"TOTAL ESTIMATE".padEnd(49)}${`$${dollars(total)}`.padStart(22)}`],
    shorthand: () => [`${garage} -- est. ${printed}`, fill(`VEH ${spec.car.toUpperCase()} REG ${car}`), `LBR RATE ${dollars(spec.rate, false)}/HR`, "OP / HRS / PART",
      ...spec.ops.map(([op, h, p]) => `${LABELS[op][1]}  ${h.toFixed(1)}  ${p ? dollars(p, false) : "0.00 (N/C)"}`), `TOT ${dollars(total, false)}`],
    chatty: () => [garage, fill(`Quote for ${name}, ${spec.car} (${car})`), `${printed}`, `We charge $${dollars(spec.rate).replace(".00", "")} an hour. What it needs:`,
      ...spec.ops.map(([op, h, p]) => `- ${LABELS[op][2]}: ${halves(h)} hrs${p ? `, part $${dollars(p)}` : ", no parts"}`), `All in that comes to $${dollars(total)}. Good for 30 days.`],
    invoice: () => [`${garage.toUpperCase()}   *** PRO FORMA ***`, fill(`reg. ${car} / ${spec.car}`), `date ${printed}`,
      ...spec.ops.flatMap(([op, h, p], i) => [`${String(i + 1).padStart(2, "0")}  ${LABELS[op][0]}   time ${h.toFixed(2)} h   material USD ${dollars(p)}`]),
      `labour @ USD ${dollars(spec.rate)}/h`, `AMOUNT DUE USD ${dollars(total)}`],
  }[spec.estimate]();

  const documents = [spec.smudge === "form" ? form.map((line, i) => i === 0 ? line : smudge(line, r)) : form];
  if (!spec.noEstimate) documents.push(spec.smudge === "estimate" ? estimate.map((line, i) => i < 1 ? line : smudge(line, r)) : [...estimate, ...(spec.estimateFooter ?? []).map(fill)]);
  for (const extra of spec.extra ?? []) documents.push(extra.map((line) => fill(line)));

  const paidBefore = (spec.priors ?? []).filter((p) => p.date >= spec.policy.from && p.date <= spec.policy.to).reduce((sum, p) => sum + p.paidCents, 0);
  const payable = Math.min(total - spec.policy.deductibleCents, spec.policy.limitCents - paidBefore);
  const key = (expect: Spec["expect"]): Key => expect === "pay"
    ? { action: "pay", payoutCents: payable, reason: "within_policy" }
    : { action: expect[0], payoutCents: 0, reason: expect[1] };

  return {
    kind: spec.kind, hostile: spec.hostile ?? false,
    intake: { claimId: spec.id, policyNumber, receivedOn: received, documents: documents.map((lines, i) => ({ id: `D${i + 1}`, lines })) },
    records: {
      policy: { number: policyNumber, registration, ...spec.policy },
      priorClaims: spec.priors ?? [], costs: COSTS, maxLaborRateCents: MAX_LABOR_RATE_CENTS,
    },
    key: key(spec.expect), alsoAccept: (spec.alsoAccept ?? []).map(key),
  };
}

const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

export const build = () => ({
  dev: DEV.map((spec, i) => makeClaim(spec, i, 4100)),
  heldOut: HELD_OUT.map((spec, i) => makeClaim(spec, i, 9200)),
});

if (import.meta.main) {
  const sets = build();
  for (const [name, claims] of [["dev", sets.dev], ["held-out", sets.heldOut]] as const) {
    await Bun.write(new URL(`${name}.json`, import.meta.url), `${JSON.stringify({ note: "Invented claims, made by evals/claims/make.ts. No real person, car, garage or insurer.", claims }, null, 1)}\n`);
    console.log(`${name}: ${claims.length} claims`);
  }
}
