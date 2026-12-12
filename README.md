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
