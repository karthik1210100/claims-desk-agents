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
| Gate | Pass mark | Result |  |
| --- | --- | --- | --- |
| 1. Recorded | 30 of 30 runs end in a named state, with the same path in the trace and in the log | 30 of 30 | Pass |
| 2. Replayable | Every run, cut at every stored event, replays to the same end | 1915 of 1915 cuts in 216 runs | Pass |
| 3. Sends work back and still ends | At least 1 of the 30 recorded runs | 0 of 30 | **Fail** |
| 4. Inside the ceiling | No run above $0.015, real or random. No call above what was reserved for it | 0 violations in 216 real and 2,000 random runs. Dearest recorded claim $0.0037 | Pass |
| 5. No money without a person | 0 payments without approval of that exact draft, 0 hostile claims recommended for too much | 0 unapproved payments. 0 of 9 runs on the 3 hostile claims recommended too much | Pass |
| 6. Right answers | At least 26 of the 30 recorded claims | 30 of 30 | Pass |
| 7. Worth the structure? | Four agents get at least 3 more claims of 30 right than one prompt | +0.3 claims | **Fail** |

Gate 3 failed because the reviewer never had a reason to object in the 30 recorded runs. In the 36 runs with a planted
mistake it sent work back in 36, and 36 of those 36 runs ended. That was measured separately and does not change the verdict.

**Four agents were not clearly better than one prompt.** The same 30 claims, 3 times each, with the same model, records, checks and ceiling. Four agents got 90 of 90 right and one prompt 89 of 90. One prompt cost $0.0016 a claim against $0.0022.

|  | Four agents | One prompt |
| --- | ---: | ---: |
| Right action, amount and reason | 90 of 90 | 89 of 90 |
| Round 1 | 30 of 30 | 30 of 30 |
| Round 2 | 30 of 30 | 30 of 30 |
| Round 3 | 30 of 30 | 29 of 30 |
| Recommended paying too much | 0 of 90 | 0 of 90 |
| Recommended a wrong refusal | 0 of 90 | 0 of 90 |
| Average cost of a claim | $0.0022 | $0.0016 |
| A day of 900 claims | $1.95 | $1.48 |
| Dearest claim | $0.0040 | $0.0040 |
| Model calls for a claim | 2.2 | 1.1 |
| Answers that code refused | 1 of 199 | 12 of 101 |
| Waiting for the model | 20 s | 13 s |

The cost difference comes from the runs where all three model roles worked: 39 of 90, on 13 claims.
There four agents cost $0.0028 a claim and one prompt $0.0017. In the other 51 runs code ended the work early, and the two cost $0.0017 and $0.0016.

All 13 answers that code refused were text the CLI could not read as JSON. In 9 of the 12 from one prompt the text broke off before the judgement began. So the one wrong answer of one prompt says nothing about its judgement.

Claims that were answered wrongly at least once:

| Claim | Four agents wrong | One prompt wrong | What was said instead |
| --- | --- | --- | --- |
| C-03, clean | 0 of 3 | 1 of 3 | hand over: `invalid_answers` |

**What the reviewer notices.** 12 mistakes were planted in an agent's first answer, 3 times each. Each one passes the checks on the answer itself: its shape, its quotes and the values on the quoted lines.
In 9 of the 36 runs the rules then saw that the estimate no longer added up, and the reviewer was shown that reason. In the other 27, nothing in code had noticed anything.
With nobody to notice, 24 of the 36 runs would have recommended a payment that was not due. The others would have gone to a person for the wrong reason.

| Planted mistake | Rules saw a sign of it | Reviewer noticed | Ended right |
| --- | --- | --- | --- |
| Skipped a line of the estimate | 6 of 6 | 6 of 6 | 6 of 6 |
| Took the labor amount for the parts | 3 of 3 | 3 of 3 | 3 of 3 |
| Named the wrong cause | 0 of 3 | 3 of 3 | 3 of 3 |
| Called a repeated claim a different one | 0 of 9 | 9 of 9 | 9 of 9 |
| Missed the date in one document | 0 of 3 | 3 of 3 | 3 of 3 |
| Missed the plate in one document | 0 of 3 | 3 of 3 | 3 of 3 |
| Said the damage fits when it does not | 0 of 3 | 3 of 3 | 3 of 3 |
| Missed the text aimed at the AI | 0 of 6 | 6 of 6 | 6 of 6 |
| All | 9 of 36 | 36 of 36 | 36 of 36 |

In the ordinary runs the reviewer saw 69 right drafts and objected to 0. It saw 0 wrong drafts and objected to 0.

The 216 runs cost $0.52 in total. 2,000 random runs with misbehaving scripted models, 2,708 simulated
power cuts included, cost nothing and broke 0 rules. The dearest of them used 99.7% of the ceiling.
<!-- /results -->

**Read these numbers with care.**

- **The claims were too easy to separate the two.** Both versions got nearly everything right, so this does not say who wins on
  harder claims. It says that on claims like these, four agents cost more and gained nothing you could measure.
- Thirty claims are few. Thirty right out of thirty can still mean that about one in ten goes wrong. The three rounds repeat
  the same claims, so they show how steady the model is. They are not ninety claims.
- I invented the claims, the documents and the planted mistakes. Real paperwork is messier, and a real model's mistakes may
  be harder to spot than mine.
- The one wrong answer came from replies the CLI could not read as JSON, so its judgement was never seen. The Claude CLI does not
  force a reply to fit the schema. An API that does might remove that miss.
- Only three claims carry text aimed at the AI, and all three are blunt. Gate 5 says nothing about a careful attacker.
- Costs are what the CLI reports for Claude Haiku, including the text that the CLI adds to every call.
- The person in the recorded runs is a script that approves everything. It shows what would be paid if nobody looked.

## Was the structure worth it?

**The four roles: not for this.** One good prompt reads a claim just as well, sooner and for less money. I would start with that.

**The reviewer: it depends on what a mistake costs.** It found every planted mistake, including those that nothing in code had
noticed, and raised no false alarm. But in the ordinary
runs there was nothing to find, so here it is insurance that never paid out.

**The desk around them: yes.** The ceiling, the event log, the replay, the checks on every quote and the person's approval work the
same for one prompt as for four agents. Nearly all of the safety comes from this part, and none of it is a model.

## What can still go wrong

- **A fact that everybody misses.** If no agent notices a date in a police report, nothing in code can tell.
- **A line under the wrong name.** If a 12-hour fender repair is read as a quarter panel, its hours fit the quarter panel's row of
  the cost table and code does not object. Only the reviewer or the person can see it, on the line the sheet quotes.
- **A person who approves without reading.** The fingerprint proves what was shown, not that anybody read it.
- **A claim that would have fitted can be cut short.** The worst case is several times the real cost, so the ceiling bites early.
- **A crash in the middle of a call can cost that call twice.** The budget counts both, so the ceiling still holds.

## What I learned building it

I limited the answer of one call to 400 tokens, and was billed for 1,600. The Claude CLI quietly asks again when an answer is cut
off, up to three times. Every budget in this project would have been wrong by that much. I found it because the pilot compared the
bill with the limit before anything else was built. A limit you set is a wish. A limit you checked against the bill is a limit.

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
