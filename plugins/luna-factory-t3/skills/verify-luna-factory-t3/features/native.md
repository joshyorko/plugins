# Validate a native candidate

Follow a real T3 run to its staged review. Inspect it without retaining a branch.

## Sub-features

- Prepare a remote-free trial and inspect the frozen baseline.
- Verify a staged Git subject on independent cases.
- Reconcile measured step costs.

## How to get to it (user POV)

Use the T3 Workflows panel or the local T3 CLI. Use [the protocol](../../../docs/experiments.md) for the project and evidence files.

## Driving it with the CLI

Preconditions

- A registered clean project, approved paths and commands, an enabled workflow and a pinned base are required for a live trial. Use a fresh directory for preparation.

Run `node plugins/luna-factory-t3/eval/self-host.ts "$proof" "$(git rev-parse HEAD)"` to print the payload. Check that no run starts. For an authorized live run inspect `t3 workflow show "$run" --json`. Require a completed run whose result is a review.

Run `node plugins/luna-factory-t3/eval/holdout.ts "$proof" "$run" "$review" "$freeze"`. Require paired results with equal outcomes. Use `node plugins/luna-factory-t3/eval/eval.ts usage --rounds "$rounds"` on the exported checkpoints. Retain null measurements.

## Failed-generation checkpoints

Run `node --test plugins/luna-factory-t3/tests/checkpoints.test.ts` for synthetic receipts, real local Git and check subprocesses, and simulated scheduling and agent replies. The eight-batch comparison must measure both a full restart and a continuation. No live provider is needed.

For a separately authorized native comparison, save the baseline run's title, terminal reason, plan, step attempts, successful receiver refs and round charges privately. Confirm the last usable batch by ordinal and exact parent. Compare the next run's `resumed` digest and `batchProgress` to the old round. Count planner calls, new writers, receiver reuses, verification steps, independent reviews and total elapsed time separately. Verify the original base, changed paths, full checks and review gate. Preserve missing telemetry as unknown. A different global brief, changed approvals, a veto or absent evidence disqualifies a reuse comparison.

## Large review packets

Run `node --test --test-name-pattern='packet|capacity|clipped or rebound|over-capacity' plugins/luna-factory-t3/tests/workflow.test.ts plugins/luna-factory-t3/tests/registration.test.ts`. The offline tests use real Git changes and checks with simulated reviewer decisions. They exercise the UTF-8 boundary, selected evidence, replay, corrupted receipts and recovery after both older and current size failures.

With an explicitly authorized native reviewer, use a disposable T3 home and a synthetic two-file diff. Put a contradictory assertion and an unpredictable label in the last test. Verify the full Git bytes against the delivered turn, require the final label and the correct veto, and compare the returned packet digest with SHA-256 of the entire brief before the receipt line. Check the permission mode, actual model, agent attempts, provider turns and approvals separately.

On T3 nightly 20261230.7032, the turn guard counted 120,000 characters. The step projection shortened JSON at 8,000 characters, while pause and resume preserved complete strings through 262,144 characters in a synthetic probe. The default Luna catalog reported 272,000 context tokens with 95% effective. Its 10,000-token tool truncation policy does not size incoming briefs. Do not reconstruct evidence from the shortened step display.

The native fixture delivered a 22,794-byte patch in one 24,494-byte brief. Luna found the last assertion mismatch, returned both private fixture labels and matched the digest. One logical step took two provider turns including a submission reminder. This qualifies reviewer delivery only.

## Gotchas

A blocked result under a completed workflow has no review. A progress ref cannot substitute for the staged object. Never answer keep or discard during verification.
