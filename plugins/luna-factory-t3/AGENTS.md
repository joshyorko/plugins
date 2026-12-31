# Luna Factory T3

Run `node --test plugins/luna-factory-t3/tests/*.test.ts` from the repository root with Node 24 or later. Use the same command as the Luna Factory T3 CI job.

| Decision | Enforced by |
| --- | --- |
| Require every mandatory baseline check before reporting a met target | T3 baseline proof and `tests/workflow.test.ts` |
| Deliver a complete, digest-bound packet or block before review. Keep a started reviewer ineligible for transfer | `workflows/lib/packet.ts`, `tests/workflow.test.ts` and `tests/registration.test.ts` |
| Separate repair history from review evidence. A historical measurement dispute consumes one slot without transferring ownership or replacing the veto | `workflows/lib/dispute.ts` and `tests/dispute.test.ts` |
| Charge every admitted role and reserve the entire proposed round | T3 step budget and `tests/workflow.test.ts` |
| Match each closed round's agent steps to charges exactly once | `eval/replay.ts#inspectJournal`, `eval/eval.ts#summarizeUsage` and `tests/recovery.test.ts` |
| Preserve explicit planner choices and predeclare reviewer evidence before dispatch | T3 freeze and admission, `tests/workflow.test.ts` |
| Give every command its own temporary directory. Only the allocator may remove the original directory | `workflows/lib/scratch.ts#withScratch`, `workflows/lib/checks.ts` and `tests/checks.test.ts` |
| Reject dropped, repeated or incompatible tasks | `eval/eval.ts` and `tests/eval.test.ts` |
| Compare measured outcomes on a fixed suite and prevent conflicting successors | `eval/league.ts`, `tests/league.test.ts` and the verify-luna-promotion skill |
| Never dispatch a missing agent in a checkpointed round, even if its charge is gone | `eval/replay.ts#replayFactory` and the sealed-round cases in `tests/recovery.test.ts` |
| Recover only missing work and preserve a recorded reviewer failure | `eval/replay.ts#inspectJournal`, the T3 staging step and `tests/recovery.test.ts` |
| Reuse only a verified prefix under unchanged requirements. Invalidate affected and later work, then repeat all gates | `workflows/lib/checkpoints.ts`, `tests/checkpoints.test.ts` and [defect ledger](docs/defects.md) |

Keep raw history, meter exports and holdout material outside version control. A benchmark win does not authorize retention, publication or a live routing change.
