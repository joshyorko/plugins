---
name: luna-factory-t3
description: Use when the user explicitly asks for Luna Factory on T3 Code, including durable Luna-first repository work, worktree fan-out, independent verification, and local candidate approval.
---

# Luna Factory for T3

Start or inspect the native `luna-factory` workflow in the local T3 server. The workflow reads the original Luna Factory skill and routing reference from `luna-factory-policy/` in the server's workflow directory. Use those installed source snapshots for policy questions. A missing snapshot is an installation error.

## Start from a T3 conversation

1. Confirm the user explicitly requested this workflow and supplied an objective, observable mandatory acceptance criteria, and the eligible local Git project. Resolve the registered project's canonical absolute root. Use the exact requested base commit if supplied, otherwise the workflow pins current committed HEAD. Identify any enabled project worktree setup scripts and any check with unknown effects before starting relevant work. Use managed T3 runtime mode. If the project or current conversation requires per-tool approval, retain that by setting `runtimeMode: "approval-required"`.
2. Verify the local Codex catalog offers `gpt-6-luna` at Max. Use `orchestrator_capabilities` if available. The workflow starts one persistent Luna Max owner, routes admitted workers to the cheapest sufficient Luna effort, and makes Sol an optional bounded interrupt. Catalog support is distinct from observed execution.
3. Set `finish` to `report` for read-only work. Use `candidate` only for an explicitly authorized local code change. Supply authorized verification commands as lists of executable and arguments in `checks`. A candidate requires at least one check. Use an empty array for report-only work without executable checks. Keep secrets out of the payload and receipts.
4. Use the local T3 CLI:

   ```sh
   t3 workflow start luna-factory --key "$run_key" --input "$payload" --json
   t3 workflow show "$run_id" --json
   ```

   The payload fields are `project`, `objective`, `acceptance` (array of strings), `finish`, `checks`, optional `base` (full local Git SHA), optional `runtimeMode` (`auto` by default or `approval-required`), and optional `sourceThread` (use `T3CODE_THREAD_ID` in a T3 conversation). Choose one key for the objective in this conversation. Reuse that exact key and payload on ambiguous submission, and retain the returned run ID. A request to start again with a different key authorizes a separate run.
5. Report the run ID and current checkpoint. The user can inspect Workflows and open its owner or worker threads in T3. Answer any pending candidate approval only on the user's explicit instruction for that exact checkpoint and head. A failed acceptance gate cannot be overridden with a keep signal. If Workflows is off, ask the user to enable Settings → Labs → Workflows.

The workflow can keep an approved local candidate branch. Publishing, merging, deploying, destructive actions, and changing acceptance require a separately authorized operation. Use T3's existing workflow controls and the owner's thread for live steering. A change to the objective or acceptance needs a new authorized run. Use targeted P-Stack methods when they fit the engineering work.
