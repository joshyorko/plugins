---
name: luna-factory-t3
description: Run Luna Factory T3 on a registered local Git project with scoped writers, approved checks and independent review.
---

# Luna Factory T3

Use the single `luna-factory-t3` workflow. Keep Luna in charge. Confirm the exact project root in `t3_project_list` before starting. A registered parent does not register a nested worktree.

Build `{input, strategy}`. Use a clean named branch in a trusted local project. Supply `input.project`, the full current `base` SHA, stable `logicalKey`, positive `generation`, `objective`, ordered `acceptance` entries with IDs A1 through A8 and text, and `finish: "candidate"`. Require explicit authorization for literal `authorizedWritePaths` and each `checks` entry with `id` and `argv`. Keep credentials out of payloads. Retain the same start key and payload after an ambiguous start.

T3 owns managed worktrees. Give each worker a separate checkout and no cleanup rights over inherited directories, siblings or evidence. A writer needing scratch can create and clean only its own fresh leaf inside its checkout. Keep it out of the commit. Luna gives each approved command a separate temporary directory and removes it after the command exits.

Put every mandatory requirement in `acceptance`, fixed predicates or approved checks. Keep changing repair instructions and historical observations in `objective`. The planner and writer receive that history. A fresh reviewer receives the frozen criteria and current host results identified by run, step, base, commit and digest. Only selected checks disclose stdout.

Before starting a run or spending agent steps, decide how the reviewer can verify each criterion.

1. Match each claim to a change the reviewer can inspect, a measured result or evidence from an approved check. Reviewers cannot rerun commands. If a passing check ID alone cannot establish the claim, arrange the required evidence first. Stop if the evidence cannot safely reach the reviewer.
2. For unattended review of authorized non-sensitive work, use `strategy.reviewPacket: true`. Preserve readable code and tests. Above 16 KiB the same independent reviewer must acknowledge a digest at the end of the complete diff. The full brief, including selected output and instructions, must fit 120,000 UTF-8 bytes. List only the distinct approved check IDs needed in `strategy.reviewChecks`. Each must print complete, nonempty, digest-matched stdout of at most 1,500 characters and no stderr. Keep private data and hidden tests out of the packet. Missing evidence leaves the claim unproved.
3. Choose one candidate for one clear change. Set `strategy.directFirst: true` when the entire authorized scope can go to one writer. A new single-candidate run with one literal path, one criterion and no explicit planner defaults to direct dispatch. Use `directFirst: false` when the work needs investigation or partitioning. Explicit planner routes apply from round one unless direct work was requested. Two candidates and further rounds require planning.
4. Respect the run's `strategy.maxAgentSteps` ceiling. A direct success needs a writer and a separate reviewer. Reserve the planner when needed and enough steps for every writer and reviewer. Zero permits deterministic work only.

- Set `strategy.mode` to `feature`, `defect` or `performance`, a positive `maxRounds` and one or two `candidates`. Put cheap decisive checks first. The operator must approve each command, including the measurement.
- For defects set `regression: {check, exitCode}` to an existing check ID and its expected failing exit on the pinned base. For performance set `metric: {check: {id, argv}, direction: "min" | "max", target, minimumGain}`. The metric must print one finite JSON number. Put every mandatory constraint in checks and criteria.
- Use `input.route` for writers. Optional `strategy.planner` and `strategy.reviewer` use the same route format. A stall advances one hop. Verified progress resets the routes and the consecutive stall counter.
- Optional `maxNoImprovementRounds` defaults to 3. `checkTimeoutMs` defaults to 120000 per command and `reviewTimeoutMinutes` to 20 per review. Use positive integers capped at one day for timeouts. Only enable `stageBestOnExit: true` if review of a verified partial performance gain is wanted.

```sh
t3 workflow start luna-factory-t3 --key "$run_key" --input "$payload" --json
t3 workflow show "$run_id" --json
t3 workflow store list "luna-factory-t3/$run_id/rounds/" --json
```

For a requested graceful stop use `t3 workflow store set "luna-factory-t3/$run_id/stop-after-round" true`. Report the termination reason, score, target status, best round and usage when present. A partial review with `targetMet: false` leaves the performance goal open. Never replace missing telemetry with zero.

## Recover without duplicating work

Use the run title and `t3 workflow show "$run_id" --json` to match each writer to its one-based position in the plan. A criterion ID can have a different number. A received commit still needs full verification.

Do not send messages to managed writer threads. A turn can finish between inspection and delivery, starting untracked work. For an authorized correction to a running single-candidate, multi-batch feature, request `t3 workflow store set "luna-factory-t3/$run_id/stop-after-batch" true`. The next fresh receipt checks the flag. Already admitted work may finish. Verify a terminal boundary stop before preparing a successor. If the run has passed that boundary, preserve its result. Never treat a late edit as a receipt.

For overflow or non-text changes, stop before review. Ask for authorized read-only inspection with complete evidence or separately authorized reviewable scopes. Never shorten a change to fit a packet or send a partial diff. Existing runs retain their packet format. A proven size failure before any review can use the successor procedure below. Passing checks alone never grant acceptance.

Have the approved check emit a concise, non-sensitive failure headline. After an invalid plan, the single bounded correction asks for task assignments without free-form instructions. The same diagnostic goes to the planner and the next admitted writer.

The receiver runs approved host checks. Writers leave complete scoped edits unstaged and return `prepared` even when only host verification is unavailable. Never treat an explicit `blocked` result as a handoff. To share safe failure output with the next planner and writer, list only explicitly approved non-sensitive check IDs in `strategy.repairChecks`. This is separate from review evidence.

For a completed failed owner without review, use `strategy.retryOf` with that exact run ID. Preserve the logical key, project, base, branch, acceptance, write paths, checks, predicates and measurement contract. Increment the owner's generation once and set a finite `maxAgentSteps`. A subsequent reservation refusal does not change the owner. Use one stable start key for the new payload and repeat it only for ambiguous delivery. Preserve all earlier records.

For a waiting agent, open the exact T3 thread and inspect any pending request. Only a human can approve it. A timeout cancels the pending request and pauses the run. It grants no permission and gives no verdict. After resolving the cause, use `t3 workflow resume "$run_id"` to retry the paused step. A new provider attempt may incur cost. Reuse successful steps. Never change the objective key, bypass approvals or clear an owner to retry. Terminal runs cannot resume.

### Continue a verified prefix

Inspect the ordered plan, exact received interfaces and blocked writer. Separate a later consumer from a genuinely missing prerequisite. If the producer lacks a required field or the evidence is ambiguous, repair the producer first. Never invent default input or expand the approved paths. Earlier writers did not classify missing dependencies, so start at the earliest declared prerequisite of a blocked task. If the required repair cannot fit the authorized scope, stop.

Keep the entire original input except for the generation increment. Preserve the feature plan's routing, evidence policy and timeouts. If a writer blocked, the workflow can rebuild the earlier batches and start with the missing writer. For a correction set `strategy.retryFrom` to an object such as `{"batch":3,"instruction":"Implement the assigned interface. The later caller will use it."}`. Choose the first affected batch, including any earlier batch with suspect work. This drops that batch and every later one. A boundary stop needs this explicit choice. A failed check requires it for reuse. A correction never grants new paths, commands or requirements.

Budget every remaining writer plus one new reviewer. A changed global brief requires fresh planning and full funding. Never rebase the objective onto a candidate. Check the new round's `resumed`, `batchProgress`, charges, proofs, full host checks and independent verdict. If `stalledAt` is present, only an explicitly earlier batch can be reconsidered. At batch 1, stop. Rewording a correction cannot reset the limit. Stop on missing evidence, a stale owner or a prior review. Only the operator can keep a staged result.

### Disputed historical check

Only on explicit authorization for one new independent review of a specific historical measurement, follow this procedure. Check the disputed criterion, prior failed check, exact original owner and commit, and the full original decision's `failure` digest in its sealed round. Confirm every mandatory requirement is in the frozen gates. Never use this to contest a substantive veto.

```sh
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
payload="$(node "$workflows/lib/dispute.ts" "$owner" "$commit" "$criterion" "$check" "$veto_sha256")" &&
  t3 workflow start luna-factory-t3 --key "historical-check-$owner" --input "$payload" --json
```

Use the same Node and Git versions as the host. Preparation is read-only and requires a terminal, single-arm direct feature repair with a legacy mixed packet, one veto, a verified earlier failure and complete, passing selected evidence. The prior measurement must appear in the repair objective and veto and be absent from criteria and current selected output. Keep the payload private.

The original owner and veto remain in place. One permanent slot funds fresh proofs, all approved checks and at most one independent reviewer step on the exact commit. No planner, writer or automatic keep. A failed gate, unknown result or second veto ends the attempt. For uncertain delivery inspect the same key and run. Never rotate keys, clear the slot, retry the reviewer or change the inputs.

## Operator review

Report the run ID and current checkpoint. For a completed review, show the exact commit, review object ID, and diff from the pinned base. The operator can retain that review from the project root:

   ```sh
   workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
   node "$workflows/lib/review.ts" keep "$run_id" "$review_id"
   ```

   This command records the operator's approval and creates a local branch for those exact bytes. Do not run it on the operator's behalf. Use `discard` in place of `keep` to revoke a staged review. Discard and keep compete atomically in Git. A T3 signal does not authorize retention. T3 cancellation and Git are separate stores. Keep requires a completed run, and discard revokes the staged Git review.
