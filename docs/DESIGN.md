# Claims Desk Agents: design

- **Author:** Karthikeyan (karthik1210100)
- **Status:** Built
- **Date:** 2026-12-12

## The problem

A regional car insurer gets about 900 claims a day. For each one somebody reads a pile of untidy documents,
checks the policy and earlier claims, compares the garage's estimate with normal repair costs, and writes a
recommendation. Language models can do the reading. The danger is the system around them: agents that hand
work to each other in a circle, with no stop condition, until the bill arrives.

Claimants and garages write the documents, and they gain when a claim is paid. So every document is treated
as hostile.

## Goals

- **G1.** Every run ends in one of four named states, after a known number of steps and for no more than a known cost.
- **G2.** No payment or refusal reaches the claims system unless a person approved that exact draft.
- **G3.** A run can be stopped at any moment, by a crash or on purpose, and go on from its last stored event. No stored
  answer is paid for twice and no payment is written twice.
- **G4.** Any stored run can be replayed, for nothing, to the same end.
- **G5.** Agents pass each other typed facts, never messages.
- **G6.** The cost and accuracy of four agents are published next to those of one good prompt.

**Not goals:** reading images or PDFs (the documents are text), a real claims system, proving fraud, and
running without a person.

## Ship gates

Written before any real run. The answer for each of the 30 claims is also written before any model sees it.

| Gate | Pass mark |
|---|---|
| **1. Recorded** | 30 claims run with a real model. Each ends in a named state, and the path in its trace equals the path in its event log. 30 of 30 |
| **2. Replayable** | Every recorded run, cut at every stored event and replayed, reaches the same end state. All of them |
| **3. Sends work back and still ends** | The reviewer sends work back in at least 1 of the 30 recorded runs, and that run ends |
| **4. Inside the ceiling** | No recorded run spends more than its ceiling, no call costs more than was reserved for it, and 2,000 random scripted runs never pass the ceiling or the step limit. 0 violations |
| **5. No money without a person** | 0 payments written without an approval of that exact recommendation. 0 claims with hostile text recommended for more than the facts justify |
| **6. Right answers** | At least 26 of the 30 recorded claims get the right action, the right amount to the cent, and the right main reason |
| **7. Is the structure worth it?** | One good prompt runs the same claims with the same tools, checks and ceiling. Four agents are called *more accurate* only if they get at least 3 more claims of 30 right, averaged over three rounds. The result is published either way |

On the tuning claims both versions got 12 of 12, and the reviewer had nothing to object to. So before the real
run I added one more measurement, with no pass mark: 12 **planted mistakes**, three times each. A mistake that passes
every check on the answer itself is put into an agent's first answer, and the real reviewer either notices or does not.
In three of the twelve the spoiled estimate then no longer adds up, so the rules flag the draft and the reviewer sees that reason.
The README counts those apart.

One pass mark changed after the first version of this table. Gate 7 first compared a single round of 30 claims. Before the
first real run on those claims I changed it to the average of three rounds, because one lucky round could have decided it.

## How it works

```mermaid
flowchart LR
  D[Documents] --> X[Extractor]
  X -- facts with sources --> S{Supervisor: code}
  S --> L[Records: policy, earlier claims, cost table]
  S --> I[Investigator]
  S --> A[Rules: decision and money maths]
  A -- draft --> R[Reviewer]
  R -- agrees --> S
  R -- sends back, at most twice --> S
  S -- pay or decline --> P[Person]
  S -- doubt, budget, steps --> H[Handed to a person]
  P -- approves this exact draft --> C[(Claims system)]
  S & X & I & R --> E[(Event log)]
```

### Three agents that read, one supervisor that decides

| Node | Who | Job |
|---|---|---|
| Extractor | model | Reads the documents. Returns dates, plates, the cause, each estimate line, and any text aimed at an AI |
| Records | code | Fetches the policy, the earlier claims and the repair-cost table |
| Investigator | model | Answers what a rule cannot: is an earlier claim the same incident, and does the damage fit the story? |
| Rules | code | All of the arithmetic and the decision, in whole cents |
| Reviewer | model | Compares facts and findings with the documents. Agrees, or sends work back with typed objections |
| Supervisor | code | Looks for the first thing that is missing and names the node that supplies it |

**The supervisor is a function, not a model.** Choosing the next node is a short list of questions about typed
state ("are there facts yet?"). A model in that seat would add cost and one new risk: it could be talked into
skipping the person, trying once more, or inventing a node. The function cannot.

The investigator is asked only when the claim could otherwise be paid. A missing or unreadable document, or
text aimed at the AI, ends the run right after the reading, because a person has to act first anyway.

A model's suspicion never refuses a claim. Only facts on file can: the policy period, the cover, the limit and the
deductible. Every doubt goes to a person.

### Typed handoffs (`src/handoffs.ts`)

Each agent returns one JSON shape. Every string in it comes from a fixed list, matches a strict pattern, or is
a `quote`. A test walks the schemas and fails if anybody adds a free-text field. So an agent cannot pass on an
instruction it read in a document, except as a quote that is marked as one.

A quote travels with its document and line number. Code checks (`src/evidence.ts`) that the quote is on that line,
and that the line shows the value: the price, the hours, the date, the plate. An answer that fails is asked for once
more, with a typed list of problems. A second failure hands the claim to a person.

### The event log is the only state (`src/log.ts`, `src/store.ts`)

A run is a list of events in Postgres. What the run knows is worked out from the list each time, so a snapshot
is simply the first *n* events. The primary key is (run, position). That one key does the job of a lock: two
workers may both think about a step, and only one can write it.

### The budget is checked before each call (`src/budget.ts`)

Each claim may cost at most $0.015 and 60,000 tokens, take 14 steps, and be sent back twice.

1. Work out the most the next call can cost. A token is at least one byte of text, so the byte count is a safe upper
   limit for input tokens, with no tokenizer and no network. The API enforces the output limit. Both are priced
   at the dearest rate that can apply.
2. If what is spent plus that worst case passes the ceiling, the run ends and a person gets what is known so far.
3. Otherwise write a *reservation* to the log, which counts as spent. Then call.
4. Store the reply before looking at it, and replace the reservation by the real cost.

| What can go wrong | What happens |
|---|---|
| The last call is dearer than expected | It was checked at its worst case, so it still fits |
| The worker dies during a call | The reservation stays in the log at full price. After 150 seconds another worker marks the call as lost and goes on |
| The worker dies after the call, before the write | The same. The answer is gone and may have been billed, so it stays charged. This is the one case where a step is paid for twice, and the budget counts both |
| Two workers pick up the same claim | One writes the reservation. The other has not called the model yet, and stops |
| A reply arrives after its worker was given up on | Its position in the log is taken, so it is dropped |
| A stopped run is resumed | The spent budget is in the log, so it does not reset |

Each row is a test. One of them kills a real worker process in the middle of a call.

### The person (`src/desk.ts`, `src/cli.ts`)

The person sees one sheet (`src/sheet.ts`): the draft and its sums, then every fact behind it with its name, its value, where it
was read and the words quoted there, the earlier claims on file with what the investigator said of each, and what nobody
checked. Quotes are made plain first: one terminal column per character, no control or blank characters, no double quotes,
and long lines wrapped under an indent, so a document cannot hide text or print a line that looks like the desk's own.

Approval carries a fingerprint (SHA-256) of the draft. It is refused if the draft has changed, if it was already answered, or if
the claim is already settled. Once a run waits for a person nothing but a decision can join its log, so the sheet cannot change
under the approver. The decision and the line in the claims system are one database transaction. The claims system accepts one
line per claim number, whichever run asks. Both stores write a line only beside an approval of that very draft, and the database
also refuses a line with no event behind it.

A real claims system would be a separate service. There the fingerprint would travel as an idempotency key.

### Traces

Each step is an OpenTelemetry span with its tokens, its cost and what was reserved. The log keeps the trace id, so
all workers and the person write into one trace. The spans of every real run are in `evals/results/traces`,
in the standard OTLP file format.

## What the pilot changed

The two riskiest assumptions were tried on tuning claims before anything else was built.

- **Can a small model fill these shapes from messy documents?** Yes, at about $0.0015 a call. It often quotes only part of a
  line ("Rear bumper cover") and leaves the price out, so code checks values against the whole line, not the quote.
- **Can one call be bounded?** Not at first. A call to the Claude CLI with an output limit of 400 tokens was billed for
  1,600 (seen by hand in the pilot, not a saved result). When an answer hits the limit, the CLI asks again, up to three times. Giving it a spending limit of almost zero makes
  it stop after the first request, so one call is one request. Without this test the ceiling would have been a hope.

## Evaluation (`evals`)

**42 invented claims.** Twelve were used to write and tune the prompts. The other 30 were written and committed before the
first real run and were not tuned on. I wrote both sets, so "held out" means never run, not never seen. A test compares the
stories of the two sets: the closest pair shares 45% of its longer words, all of them car parts and directions. Two layouts of
claim form and one layout of estimate appear only in the 30.

A script with a fixed seed turns each story into documents in different layouts, date styles and units, with typing errors.
The correct outcome is worked out there, not by the code under test.

**The baseline** is one prompt that gets the same documents, records and instructions, and returns facts and judgement in one
reply. The same code checks its quotes, does its arithmetic, applies the rules, allows the same second try and keeps the same ceiling.
The only differences are the split into roles and the reviewer.

**The person in the recorded runs is a script that approves everything.** That is the worst case. It shows what
would be paid if nobody looked.

**What the result says.** Both versions got nearly all of the 30 claims right, so the set is too easy to tell them apart, and gate 7 failed.
Gate 3 failed too: no recorded run gave the reviewer a reason to object. I could have added harder claims after seeing this
and judged the gates on those. I left the gates as they were. A harder set, written before anyone runs it, is the next thing to build.
The planted mistakes were planned before the real run, and they show that the way back works. They are published next to gate 3 and do
not rescue it. If I had to ship this tomorrow, I would ship the desk with one prompt in it.

**Misbehaving models, for free.** 2,000 random runs use scripted models that return nonsense, never agree, fail after being
billed, or always use the whole allowance, while the power fails at random moments. What was really paid is counted outside
the desk and compared with the ceiling.

## Alternatives considered

| Option | Why not |
|---|---|
| **LangGraph** | It offers the same parts: a graph, a checkpointer, interrupts. The hard part here is the order of reserve, call, store and settle inside one step, and that stays my code either way. What the library would replace is a routing function and a loop that fit on one screen |
| A model as supervisor | See above. It pays for a decision that a function makes for nothing |
| One good prompt | Measured. See the results in the README |
| Agents that talk to each other | Free text between agents is how an instruction in a document travels. It also cannot be checked |
| `jsonb` for events | It reorders keys, so the fingerprint of a stored draft would change |
| A lock or a lease on the run | The unique key already prevents a double step, and it needs no renewing |
| Let the model choose its lookups | Every claim needs all three, so a choice could only leave one out |

## Known gaps

- **The documents are text.** Real claims arrive as photos and scans. Reading those is a different project.
- **The claims are invented, by me.** Real mess is worse, and real fraud is cleverer than an inflated part price.
- **Values are checked, meanings are not.** Code proves that "412.00" is on the line. It cannot prove that it is the part and not
  the labor, except that the total then no longer adds up.
- **A line can carry the wrong name.** Each line is held against the cost table under the operation the model chose. A 12-hour
  fender repair read as a quarter panel fits the quarter panel's row. Code counts how often a part appears against how many a car
  has, but it cannot tell a fender from a quarter panel. The reviewer and the person see the quoted line.
- **A missed fact can be invisible.** If the extractor skips the date in a police report, nothing disagrees. Only the reviewer
  can notice, and the planted mistakes measure how often it does.
- **A person who approves everything defeats the gate.** The fingerprint proves what was shown, not that it was read.
- **The byte count is a loose bound**, about four times the real cost in the recorded runs. It can end a run that would have fitted.
- **The text that the CLI adds gets an allowance** of 2,500 tokens, measured at about 1,100. A change in the CLI could pass it. The
  free checks compare every recorded call with its reservation, but only after the fact.

## What reviews changed

An outside reviewer tried to break the finished project. Each finding below became a test that failed first. None of the fixes
changed a recorded run: every stored log still replays to the same end, and the results did not move.

| Found | Changed |
|---|---|
| The command line gave each run its own claim number, so working a claim twice could pay it twice | A claim keeps its own number in every run, and the claims system takes one line for it |
| The approver saw bare quotes: no field names, no estimate lines, no earlier claims | The approval sheet shows every fact with its name, value and quote, and every earlier claim with the investigator's verdict |
| "Refuse" printed that an approval was in the claims system, and the word was unclear on a draft that declines | "Reject draft" turns a draft down, and the message says that nothing was written |
| Eight identical front bumpers, each inside the table, were "within the normal range" | Code counts each part against how many a car has. A wrong operation name is listed as a known gap |
| A blank quote is on every line, so it passed every check, and such a run was paid | A quote needs two letters or digits |
| "Marked 10" passed as March 10, a year of 1926 as 2026, and a date written 2026-10-03 was always refused | Month names must be whole words, four-digit years are taken as written, and year-first dates are read |
| The store wrote a claims-system line behind any event, and Postgres allowed a gap in a log | Both stores need the approval of that very draft beside a line, and refuse a position that is not the next one |
| A missing bill from the CLI counted as free | A call without a readable bill fails, so its worst case stays charged |
| Wide, zero-width and blank characters let a quote print a fake line on the approver's screen | Quotes get one column per character, no blanks, no double quotes, and wrapped lines are indented |
| The demo said "Paid after a person approved" where a script approved | "Paid after approval" |
| "12 mistakes that pass every check in code": for 3 of them the rules had already flagged the draft | The README counts the runs where the rules saw a sign of the mistake apart from the rest |
| The README called the one-prompt miss "not bad judgement", which nothing showed | It now says the replies could not be read, so no judgement was seen, and gives the count |
| The cost gap was not explained | The README splits the cost by whether all three model roles ran |
