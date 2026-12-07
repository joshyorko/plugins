---
name: luna-factory-t3
description: Start or inspect native Luna Factory runs for fixed Git reports and reviewable repository code and test changes on T3 Code.
---

# Luna Factory for T3

Use the installed `luna-factory` workflow. Resume an existing run by its ID with T3's workflow controls.

1. Confirm the objective, mandatory acceptance criteria, and eligible registered local Git project. Use the canonical project root and full committed HEAD SHA, or the requested exact SHA if it matches HEAD. Check the project's worktree setup for unexpected effects. Use a trusted project under the existing Codex provider and T3 permissions.
2. Use `finish: "report"` for read-only work with no write paths, batches, or test commands. Use `finish: "candidate"` after the user explicitly authorizes literal paths and repository test commands. Use a clean named branch. Authorized regular files can be added, modified, or deleted. Include both paths for a rename. A run supports up to 128 paths, eight ordered batches, and eight approved test commands. Split larger work into dependent reviewed runs.
3. Use one fixed predicate per criterion, with criterion IDs `A1` through `A8` in order. Use `git.file-sha256` for a known byte digest, or `git.diff-check` for Git whitespace verification against the exact base. Supply approved tests as `checks:[{id,argv}]`. Use one writer by default. Supply `batches:[{id,paths,dependsOn}]` when work benefits from ordered batches. Assign each authorized path once and list dependencies first. Keep secrets out of the payload and receipts.
4. Pass `{input:{project,logicalKey,objective,generation,acceptance,authorizedWritePaths,predicates,finish,base,checks,batches}}` to the normal entrypoint. Omit candidate-only fields for reports and omit `batches` for a single writer. Use generation 1 for a new objective. Give each new payload a fresh logical key and transport key. Retry an ambiguous start with the exact same transport key and payload.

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

Managed agents write and verify in T3 worktrees under the existing managed runtime and approval gates. Workflow code rebuilds and checks the authorized Git tree, and binds the managed test receipt to the review. Review the actual diff and test evidence before keeping it. Use the usual T3 controls to inspect or cancel a live run. If Workflows is off, ask the user to enable Settings → Labs → Workflows.
