---
name: luna-factory-t3
description: Start or inspect native Luna Factory runs for fixed Git reports and reviewable one-file text replacements on T3 Code.
---

# Luna Factory for T3

Use the installed `luna-factory` workflow. Resume an existing run by its ID with T3's workflow controls.

1. Confirm the objective, mandatory acceptance criteria, and eligible registered local Git project. Use the canonical project root and full committed HEAD SHA, or the requested exact SHA if it matches HEAD. Check the project's worktree setup for unexpected effects. Use a trusted project under the existing Codex provider and T3 permissions.
2. Use `finish: "report"` for read-only work and supply no write paths. Use `finish: "candidate"` only when the user explicitly authorizes replacement of one named, existing, non-executable UTF-8 text file. Candidate mode requires a clean named branch. The file and replacement can each contain at most 4096 bytes. If the requested scope exceeds this contract, explain the limit and stop.
3. Use one fixed predicate per criterion, with criterion IDs `A1` through `A8` in order. Use `git.file-sha256` for a known byte digest, or `git.diff-check` for Git whitespace verification against the exact base. A whitespace check does not establish the meaning of the change. The operator judges semantic criteria from the actual diff before keeping a candidate. Keep secrets out of the payload, source file, and receipts.
4. Pass `{input:{project,logicalKey,objective,generation,acceptance,authorizedWritePaths,predicates,finish,base}}` to the normal entrypoint. Use generation 1 for a new objective. Give each new payload a fresh logical key and transport key. Retry an ambiguous start with the exact same transport key and payload.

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

The agent proposes text under approval-required permissions. Workflow code creates the Git candidate and runs fixed checks. Use the usual T3 controls to inspect or cancel a live run. If Workflows is off, ask the user to enable Settings → Labs → Workflows.
