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

## Crash recovery

Last synchronized at `c0d6f2e33b4bed09b5c6a62c4afd9b48fbe2b38d`. A restart must never bill the same missing review twice or stage a stale, failed or unverified change.

```sh
node --test plugins/luna-factory-t3/tests/recovery.test.ts plugins/luna-factory-t3/tests/workflow.test.ts
```

Read [Recovery.tla](spec/Recovery.tla) with /statechart, [its configuration](spec/Recovery.cfg) and [its view](spec/recovery.mjs). TLC 1.7.4 reached 50 distinct states. The model starts with a pinned writer result, one remaining review slot and two competing readers. A pending turn may stay unresolved forever. The counters saturate at two to detect a second effect, even from the same process.

| Safety property | Implementation under `plugins/luna-factory-t3` | Failure to reproduce |
| --- | --- | --- |
| OneReview | `tests/fixtures/restart.ts` reserves a unique turn before dispatch | Two readers spend the same slot |
| CurrentPin | `workflows/lib/repository.ts#revalidateSubject` and `workflows/lib/candidate.ts#stageReview` | A replacement pin is consumed by a stale worker |
| IndependentEvidence | `eval/replay.ts#inspectJournal` and the T3 `stage-review` step | A late pass supersedes a checkpointed failure |
| OnePublication | `workflows/lib/candidate.ts#stageReview` creates both refs in one Git transaction | Replaying a lost acknowledgment replaces the committed review |

The model treats the conditional SQLite reservation and Git ref transaction as separate atomic operations. The disposable adapter owns the reservation. Real T3 owns native agent dispatch. The tests use process death, not disk or machine failure. They assume committed SQLite records and Git objects survive. Check the native journal separately with the [read-only inspector](../../docs/experiments.md). Never turn a diagnostic into a keep decision.
