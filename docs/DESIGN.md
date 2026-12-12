# Claims Desk Agents: design

- **Author:** Karthikeyan (karthik1210100)
- **Status:** Draft, written before the code
- **Date:** 2026-12-12

## The problem

A regional car insurer gets about 900 claims a day. For each one somebody reads a pile of untidy documents,
checks the policy and earlier claims, compares the garage's estimate with normal repair costs, and writes a
recommendation. Language models can do the reading. The danger is the system around them: agents that hand
work to each other in a circle, with no stop condition, until the bill arrives.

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
| **7. Is the structure worth it?** | One good prompt runs the same claims with the same tools, checks and ceiling. Four agents are called *more accurate* only if they get at least 3 more claims of 30 right. The result is published either way |
