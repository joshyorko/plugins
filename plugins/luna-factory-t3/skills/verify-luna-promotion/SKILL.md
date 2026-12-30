---
name: verify-luna-promotion
description: Check Luna Factory T3 benchmark promotion, cost comparisons, stale predecessors and concurrent receipt publication after changes to the evaluator.
---

# Verify a Luna promotion

A challenger must retain every verified outcome and strictly improve outcomes per dollar. Each predecessor can have only one successor. A missing charge or a racing evaluator could otherwise crown a cheaper failure.

## Run from the repository root

Use Node 24 or later. The last local run used Node 26.15.1.

```sh
node plugins/luna-factory-t3/skills/verify-luna-promotion/scripts/mutate.mjs
```

The command breaks one rule at a time in isolated copies of the real evaluator, then checks the restored source. Require four caught mutations and a passing restored run. A setup error cannot count as a caught mutation.

For a design or ordering change, use the P-Stack /statechart skill on [Promotion.tla](spec/Promotion.tla) with [Promotion.cfg](spec/Promotion.cfg) and [the view](spec/view.mjs) in scratch. Read every TLC result with /statechart. TLC 1.7.4 with Temurin 25 checked 160 distinct states.

## Coverage

Last synchronized at `11165ab5ec12f4746dc562025cac4329e52cc89a`.

| TLA+ action or rule | Code in `plugins/luna-factory-t3/eval/promotion.ts` |
| --- | --- |
| Assess, Coverage | `decide` checks all paired tasks and vetoes a lost success |
| Priced, StrictGain | `summarize` and `decide` require known positive totals and compare integer cross-products |
| Record, Conflict, SingleSuccessor | `publish` links a complete file to the exact predecessor name without replacing it |
| Replay | `publish` accepts identical bytes after a lost response |
| Winning state | `successor` advances only on an improvement |

The model covers two distinct submissions against one predecessor and four result classes. The atomic step is the same-filesystem hard link. A recorded rejection consumes the predecessor without changing the incumbent. Retries with the same bytes leave the record unchanged. TLC does not check the provider, the honesty of the meter, code isolation, storage loss, liveness or unbounded generations.

The executable tests in `plugins/luna-factory-t3/tests/promotion.test.ts` enumerate 400 pairings of two-task masks and totals of zero through three microdollars or unknown. They also check the threshold, overflow, replay and an actual file race.

## Diagnose

Replay a reported path against the real evaluator. A cheaper arm losing a task must retain the incumbent. Two simultaneous records must leave one complete file. If only the model fails, compare its step boundaries with the current file operations. Keep a failing product case visible. Never narrow a rule to remove a counterexample.

After an intentional contract change, update the model, tests and mutants together. Advance the sync commit only after reviewing the exact code again and rerunning both checks. Use /maintain-formal-verification-skill to reconcile drift.
