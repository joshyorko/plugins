# Luna Factory T3 defect ledger

These observations come from a multi-batch feature run. Public examples and regression fixtures use synthetic tasks. Received means the repository receiver has accepted a scoped snapshot. It does not establish correctness, reviewer approval or permission to keep.

| Observation | Impact | Factory action and proof |
| --- | --- | --- |
| A planner gave a range where one criterion was required. Another plan needed a correction for an absent instruction. | One attempt stopped before writing. Another paid for a second plan. | Constrain the response to one declared ID. Fill only an omitted instruction from the validated assignment. [Planner regressions](../tests/workflow.test.ts) cover both cases. |
| A writer blocked after earlier receipts. Successors rebuilt from the base. | Changing plan or scope can make old work unsafe, but a restart also discards valid work. | Rebuild only a verified prefix under the new authority. Race successors, remove a pin during review and replay a lost acknowledgment in the [recovery suite](../tests/checkpoints.test.ts). |
| A message to a finished writer started a separate turn after receipt. | The extra work cost time without changing the accepted snapshot. | Fence the checkout around receipt and check writer turn identity on reuse. A workflow stop at the next fresh receipt avoids messaging a writer. A direct external send is still outside the plugin's control. |
| A writer declined a task because two assigned files did not yet exist. | The whole attempt ended before those files could be created. | Make file creation authority explicit. The prepared-writer test creates new files, removes the writer checkouts and recovers solely from Git. A real block stays binding. |
| A writer expected later consumers to exist and also reported a missing field. | Retrying that writer alone could repeat the same block. | Supply the ordered dependency evidence. Require repair at or before the earliest affected producer. The missing-field test deliberately leaves the field absent and verifies that the host check prevents review. |
| A corrected attempt stopped at the same position in a synthetic replay. | Rephrasing a correction could buy an unbounded series of identical attempts. | A stalled continuation requires a strictly earlier repair boundary. The full-rewind test proves a second attempt stops before spending. |
| The title only identified the round. | Progress required repeated thread inspection. | Show writer ordinal, received count, reuse and verification phase. Compare the title and the durable counts against actual dispatches. |

## Product observations

A writer changed an existing interface, a draft exposed metadata, a handler was unreachable with its normal binding, and a later writer misunderstood a concurrency requirement. These remain product or assignment issues. The final observed attempt stopped at the third writer after two receipts. There was no host verification or independent verdict. A reference to a stored object alone does not demonstrate that its contents supply a required field. The field might require an earlier producer change or a different approved scope.

## Synthetic comparison

The eight-batch fixture uses disposable Git, a local SQLite projection, real checks and simulated agent answers. It counts dispatched roles independently of the workflow ledger. Each successful path runs both checks and one new independent review step.

| Retry after two receipts | Planners | Writers | Reviewers | Total steps |
| --- | ---: | ---: | ---: | ---: |
| Changed brief, new plan | 1 | 8 | 1 | 10 |
| Both prerequisites usable, same plan | 0 | 6 | 1 | 7 |
| Older receipt with unclassified dependencies, repair from the first producer | 0 | 8 | 1 | 9 |

The last row is the conservative comparison for the observed block. It saves the planner only. It does not prove that the missing product contract is implementable. No provider cost, native retry performance or real acceptance is inferred. Compare the next separately authorized run using the [verification procedure](../skills/verify-luna-factory-t3/features/native.md#failed-generation-checkpoints).
