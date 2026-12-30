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

## Gotchas

A blocked result under a completed workflow has no review. A progress ref cannot substitute for the staged object. Never answer keep or discard during verification.
