# Claims Desk Agents

Four coordinated agents that work a car insurance claim inside a fixed budget, and never pay without a person.

Splitting a job across agents is easy to demo. The trouble comes later: they hand work back and forth with no
stop condition, and the bill arrives. Here the path, the number of steps and the cost are limited by code,
every step can be replayed, and I measured whether four agents were worth it at all.

**[Open the case files](https://karthik1210100.github.io/claims-desk-agents/)**: pick one of 30 recorded claims and
step through what each desk passed on, where it read it, and what it cost.

![The demo: a claims folder with its routing slip, the facts one desk passed on, and the running cost](docs/demo.png)

## How it works

1. An **extractor** reads the documents and returns typed facts, each with a quote and a line number.
2. An **investigator** answers what a rule cannot: is this an earlier claim again, and does the damage fit the story?
3. A **reviewer** compares both with the documents, and agrees or sends the work back.
4. A **supervisor** picks the next step. It is a function, not a model, so nothing in a document can talk it into skipping a step.

Code does all of the money maths and takes the decision. Three rules hold everything together:

- **Pay for the worst case first.** Before each call, the most it can cost is added to what is spent. If that might pass the
  ceiling, the claim goes to a person instead.
- **Write it down before using it.** Every reply is stored in Postgres before anything looks at it. A crashed run goes on from
  there, and a stored run can be replayed for nothing.
- **A person approves one exact draft.** The approval carries a fingerprint of what was shown. It works once.

## Results

<!-- results -->
<!-- /results -->

## Run it

Needs [Bun](https://bun.sh) 1.4, and Postgres 16 for the command-line desk and its tests. No model and no account are needed
for anything except the last command.

```bash
bun install
bun run db start              # a private Postgres in .pg/, on port 5544
bun test
bun run desk C-01 --recorded  # work a claim with its recorded replies, then approve or refuse it yourself
bun run evals                 # replays every recorded run from every event, and 2,000 misbehaving runs (free)
bun run report                # fails if this README does not match the saved results
bun run demo                  # builds the demo into dist/
bun run evals:live --set held-out --plan desk --repeats 3   # the real runs; needs the Claude CLI and uses quota
bun run db stop
```

## How the code is arranged

| File | Job |
|---|---|
| `src/handoffs.ts` | The shapes agents may pass to each other. No free text |
| `src/supervisor.ts` | Which node is next. A pure function |
| `src/rules.ts` | The decision and the money maths. A pure function |
| `src/budget.ts` | What the next call can cost at most, and whether that fits |
| `src/log.ts`, `src/store.ts` | The event log, what it means, and where it lives |
| `src/desk.ts` | The loop that ties these together, and the person's decision |
| `src/agents` | The prompts and the Claude adapter |
| `evals` | The invented claims, the recorded runs, and the scripts behind every number here |

Design principles, where they paid off:

- **Single responsibility:** deciding what is next, what it may cost and what it means are three pure functions. The loop that
  uses them is the only part that waits, writes or fails.
- **Dependency inversion and substitution:** the desk knows a `Model` only as "something that answers a question and says what
  it cost". Claude, a recording, and a script that misbehaves on purpose all take that seat. The store is swapped the same way.
- **Open/closed:** one prompt instead of four agents is another plan on the same desk, so both are measured with the same checks.

The [design document](docs/DESIGN.md) has the pass marks, the failure table and the options turned down.

## Sources and licences

The claims, people, garages, prices and the insurer are invented. No outside data is used. The libraries are
[zod](https://zod.dev) (MIT) and [OpenTelemetry for JavaScript](https://opentelemetry.io/docs/languages/js/) (Apache 2.0).

Project brief from [baswe.ai](https://baswe.ai). Built with AI coding tools. MIT licence.
