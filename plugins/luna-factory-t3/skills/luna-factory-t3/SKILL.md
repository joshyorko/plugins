---
name: luna-factory-t3
description: Start or inspect native Luna Factory runs for fixed Git reports and reviewable repository code and test changes on T3 Code.
---

# Luna Factory for T3

Use the installed `luna-factory` workflow. Resume an existing run by its ID with T3's workflow controls.

1. Confirm the objective, mandatory acceptance criteria, and eligible registered local Git project. Use the canonical project root and full committed HEAD SHA, or the requested exact SHA if it matches HEAD. Check the project's worktree setup for unexpected effects. Use a trusted local project under the existing provider and T3 permissions.
2. Use `finish: "report"` for read-only work with `authorizedWritePaths: []` and no `checks`, `batches`, `route`, or `skipSemanticReview`. Use `finish: "candidate"` after the user explicitly authorizes literal paths and approved repository test commands (`checks`). Use a clean named branch. Authorized regular files can be added, modified, or deleted. Include both paths for a rename. A run supports up to 128 paths, eight ordered batches, eight approved test commands, and up to three `route` hops. Split larger work into dependent reviewed runs.
3. Criteria must be ordered `A1` through `A8`. In `finish: "report"` mode, supply one fixed Git predicate per criterion (`git.diff-check` or `git.file-sha256`). In `finish: "candidate"` mode, `predicates` is optional (defaults to `[]` because whitespace `git.diff-check` always runs automatically); supply `checks:[{id,argv}]` for deterministic test execution. Optional `route:[{instanceId,model,effort?}]` (1–3 hops; default two `codex/gpt-6-luna/medium` hops) controls bounded repair escalation, with automatic short-circuit on repeated candidate tree or failure digest. Optional `skipSemanticReview: true` skips the read-only semantic review turn and binds review directly to the deterministic checks digest. Use `batches:[{id,paths,dependsOn}]` when work benefits from ordered batches. Keep secrets out of payloads and receipts.
4. Pass `{input:{project,logicalKey,objective,generation,acceptance,authorizedWritePaths,finish,base,checks,predicates,batches,route,skipSemanticReview}}` to the normal entrypoint (omit optional fields when unused, and omit candidate-only fields for reports). Use generation 1 for a new objective. Give each new payload a fresh logical key and transport key. Retry an ambiguous start with the exact same transport key and payload.

   ```sh
   t3 workflow start luna-factory --key "$run_key" --input "$payload" --json
   t3 workflow show "$run_id" --json
   ```

5. Report the run ID and current checkpoint. For a completed review, show the exact commit, review object ID, and diff from the pinned base. The operator can retain that review from the project root:

   ```sh
   workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
   node "$workflows/v2/review.ts" keep "$run_id" "$review_id"
   ```

   This command records the operator's approval and creates a local branch for those exact bytes. Do not run it on the operator's behalf. Use `discard` in place of `keep` to revoke a staged review. Discard and keep compete atomically in Git. A T3 signal does not authorize retention. T3 cancellation and Git are separate stores. Keep requires a completed run, and discard revokes the staged Git review.

Managed agents write in T3 worktrees under the existing managed runtime and approval gates. Workflow code deterministically rebuilds the authorized Git tree, executes approved `checks` directly in a clean detached worktree under the T3 workflow host process (trusted local repos only—not hostile-code sandboxing), and binds the deterministic check digest (plus optional read-only semantic review) into the staged review. Review the actual diff and evidence before keeping it. Use the usual T3 controls to inspect or cancel a live run. If Workflows is off, ask the user to enable Settings → Labs → Workflows.
