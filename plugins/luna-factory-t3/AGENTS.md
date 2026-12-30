# Luna Factory T3

Run `node --test plugins/luna-factory-t3/tests/*.test.ts` from the repository root with Node 24 or later. Use the same command as the Luna Factory T3 CI job.

| Decision | Enforced by |
| --- | --- |
| Require every mandatory baseline check before reporting a met target | V3 baseline proof and `tests/v3.test.ts` |
| Charge every admitted role and reserve the entire proposed round | V3 step budget and `tests/v3.test.ts` |
| Match each closed round's agent steps to charges exactly once | `eval/replay.ts#inspectJournal`, `eval/eval.ts#summarizeUsage` and `tests/recovery.test.ts` |
| Preserve explicit planner choices and predeclare reviewer evidence before dispatch | V3 freeze and admission, `tests/v3.test.ts` |
| Give every command its own temporary directory. Only the allocator may remove the original directory | `workflows/v2/scratch.ts#withScratch`, `workflows/v2/checks.ts` and `tests/checks.test.ts` |
| Reject dropped, repeated or incompatible tasks | `eval/eval.ts` and `tests/eval.test.ts` |
| Compare measured outcomes on a fixed suite and prevent conflicting successors | `eval/league.ts`, `tests/league.test.ts` and the verify-luna-promotion skill |
| Never dispatch a missing agent in a checkpointed round, even if its charge is gone | `eval/replay.ts#replayV3` and the sealed-round cases in `tests/recovery.test.ts` |
| Recover only missing work and preserve a recorded reviewer failure | `eval/replay.ts#inspectJournal`, the V3 staging step and `tests/recovery.test.ts` |

Keep raw history, meter exports and holdout material outside version control. A benchmark win does not authorize retention, publication or a live routing change.
