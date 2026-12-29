---
name: luna-factory-t3
description: Run Luna Factory on T3 Code for V2 Git reports and candidates or V3 adaptive feature, defect and performance work with independent review.
---

# Luna Factory for T3

Use `luna-factory` (V2) for fixed reports and ordinary single-plan requests. Use `luna-factory-v3` for explicit V3 requests, adaptive planning, competition or performance rounds. Keep existing runs on their registered version. Inspect by run ID and resume a paused run only after diagnosing its failure.

## Shared authority

1. Confirm the objective, mandatory acceptance criteria, and eligible registered local Git project. Use the canonical project root and full committed HEAD SHA, or the requested exact SHA if it matches HEAD. Check the project's worktree setup for unexpected effects. Use a trusted local project under the existing provider and T3 permissions.
2. Use `finish: "report"` for read-only work with `authorizedWritePaths: []` and no `checks`, `batches`, `route`, or `skipSemanticReview`. Use `finish: "candidate"` after the user explicitly authorizes literal paths and approved repository test commands (`checks`). Use a clean named branch. Authorized regular files can be added, modified, or deleted. Include both paths for a rename. A run supports up to 128 paths, eight ordered batches, eight approved test commands, and up to three `route` hops. Split larger work into dependent reviewed runs.
3. Use one to eight mandatory criteria, ordered consecutively from `A1`. Keep credentials out of prompts, commands and receipts. Use fresh logical and start keys for a new task. Retry an ambiguous start with the identical key and payload.

## Adaptive V3

For `$luna-factory-t3 V3`, build `{input, strategy}` with the same candidate input as V2. Omit `batches` and `skipSemanticReview`. Each round plans its own tasks. Every staged commit needs deterministic checks and independent semantic review.

- Set `strategy.mode` to `feature`, `defect` or `performance`, a positive `maxRounds` and one or two `candidates`. Put cheap decisive checks first. The operator must approve each command, including the measurement.
- For defects set `regression: {check, exitCode}` to an existing check ID and its expected failing exit on the pinned base. For performance set `metric: {check: {id, argv}, direction: "min" | "max", target, minimumGain}`. The metric must print one finite JSON number. Put every mandatory constraint in checks and criteria.
- Use `input.route` for writers. Optional `strategy.planner` and `strategy.reviewer` use the same route format. A stall advances one hop. Verified progress resets the routes and the consecutive stall counter.
- Optional `maxNoImprovementRounds` defaults to 3. `checkTimeoutMs` defaults to 120000 per command and `reviewTimeoutMinutes` to 20 per review. Use positive integers capped at one day for timeouts. Only enable `stageBestOnExit: true` if review of a verified partial performance gain is wanted.

```sh
t3 workflow start luna-factory-v3 --key "$run_key" --input "$payload" --json
t3 workflow show "$run_id" --json
t3 workflow store list "luna-factory/v3/$run_id/rounds/" --json
```

For a requested graceful stop use `t3 workflow store set "luna-factory/v3/$run_id/stop-after-round" true`. Report the termination reason, score, target status, best round and usage when present. A partial review with `targetMet: false` leaves the performance goal open. Never replace missing telemetry with zero.

## V2 compatibility

1. In `finish: "report"` mode, supply one fixed Git predicate per criterion (`git.diff-check` or `git.file-sha256`). In `finish: "candidate"` mode, `predicates` is optional (defaults to `[]` because whitespace `git.diff-check` always runs automatically); supply `checks:[{id,argv}]` for deterministic test execution. Optional `route:[{instanceId,model,effort?}]` (1–3 hops; default two `codex/gpt-6-luna/medium` hops) controls bounded repair escalation, with automatic short-circuit on repeated candidate tree or failure digest. Optional `skipSemanticReview: true` skips the read-only semantic review turn and binds review directly to the deterministic checks digest. Use `batches:[{id,paths,dependsOn}]` when work benefits from ordered batches. Keep secrets out of payloads and receipts.
2. Pass `{input:{project,logicalKey,objective,generation,acceptance,authorizedWritePaths,finish,base,checks,predicates,batches,route,skipSemanticReview}}` to the normal entrypoint (omit optional fields when unused, and omit candidate-only fields for reports). Use generation 1 for a new objective.

   ```sh
   t3 workflow start luna-factory --key "$run_key" --input "$payload" --json
   t3 workflow show "$run_id" --json
   ```

## Operator review for both versions

Report the run ID and current checkpoint. For a completed review, show the exact commit, review object ID, and diff from the pinned base. The operator can retain that review from the project root:

   ```sh
   workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
   node "$workflows/v2/review.ts" keep "$run_id" "$review_id"
   ```

   This command records the operator's approval and creates a local branch for those exact bytes. Do not run it on the operator's behalf. Use `discard` in place of `keep` to revoke a staged review. Discard and keep compete atomically in Git. A T3 signal does not authorize retention. T3 cancellation and Git are separate stores. Keep requires a completed run, and discard revokes the staged Git review.

Managed agents write in T3 worktrees under the existing managed runtime and approval gates. Workflow code deterministically rebuilds the authorized Git tree, executes approved `checks` directly in a clean detached worktree under the T3 workflow host process (trusted local repos only—not hostile-code sandboxing), and binds the deterministic check digest and semantic evidence (optional only in V2) into the staged review. Review the actual diff and evidence before keeping it. Use the usual T3 controls to inspect or cancel a live run. If Workflows is off, ask the user to enable Settings → Labs → Workflows.
