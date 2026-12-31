# Luna Factory for T3

Luna plans scoped changes, runs approved checks and stages verified commits for independent review.

## Install

On the machine running T3, use a checkout of this repository at the desired revision.

```sh
./plugins/luna-factory-t3/install.sh "$(git rev-parse HEAD)"
```

Use a T3 build with durable workflows and an authenticated provider for your selected `route` (default: Codex with `gpt-6-luna`). Enable **Settings → Labs → Workflows** in T3. Use Node.js 24 or newer for the review and evaluation commands.

The installer reads the workflow, helpers and canonical skill from the same Git commit. The release version lives in `plugin.json` and the generated `plugin.yaml`. The workflow and skill are both named `luna-factory-t3`.

## Start a run

To run the factory against itself, start with the [isolated evaluation guide](docs/experiments.md). It separates offline replay, a real native competition and metered release qualification.

In a fresh conversation, ask the installed skill to run a specific task. This example assumes a trusted project with the listed files and check.

> $luna-factory-t3 Add stable sorting to the report exporter. Preserve existing output by default. I authorize edits to src/export.mjs and test/export.test.mjs and the command node --test test/export.test.mjs. Try two approaches per round for up to four rounds. Stop after two rounds without improvement. Require independent review and leave the result staged for my decision.

The CLI equivalent uses a clean named branch and a registered local project. Run from the Git root with `jq` installed. Use fresh keys for a new task. Repeat an ambiguous start with its exact key and payload.

```sh
key=export-sort-1
payload=$(jq -n --arg project "$(pwd -P)" --arg base "$(git rev-parse HEAD)" --arg key "$key" '{
  input: {
    project:$project, base:$base, logicalKey:$key, generation:1, finish:"candidate",
    objective:"Add stable sorting to the report exporter",
    acceptance:[{id:"A1", text:"The new option preserves equal-key order and tests cover it"},
                {id:"A2", text:"Existing output stays unchanged by default"}],
    authorizedWritePaths:["src/export.mjs","test/export.test.mjs"],
    checks:[{id:"unit",argv:["node","--test","test/export.test.mjs"]}]
  },
  strategy:{mode:"feature",reviewPacket:true,candidates:2,maxRounds:4,maxNoImprovementRounds:2}
}')
t3 workflow start luna-factory-t3 --key "$key" --input "$payload" --json
```

Before starting, identify how a read-only reviewer can verify each criterion. Use a review packet only when the complete change and selected check outputs are safe to share. The reviewer cannot run checks.

Put every requirement in the ordered acceptance criteria, approved checks or fixed predicates. The objective is a working brief for the planner and writers and can contain older repair observations. New reviewers see the immutable criteria, base, head, run, check step, exit codes and host binding. Selected stdout carries its own digest. The original brief and earlier failures remain in the workflow history. Existing runs retain their original review format.

The first round can go directly to a writer. When planning is needed, the planner uses prior evidence to partition the authorized paths into one to eight ordered tasks per approach and names dependencies. One or two approaches can run concurrently in isolated worktrees. Each batch must produce a nonempty change. A receiver rebuilds each contribution against its exact parent. The engine serializes measurement, stops checks at the first failure and sends qualified trees to fresh reviewers. An unknown outcome blocks selection. Every criterion must pass on the exact commit. Feature and defect ties use plan order. No run automatically keeps or publishes a change.

Choose the strategy for the task. The project supplies all workloads, criteria, checks and measurement policy.

- **Feature** uses the example above. Supply checks in increasing cost order.
- **Defect** adds `"regression":{"check":"unit","exitCode":1}` with `"mode":"defect"`. The named input check must exit with the expected code (1–125) on the base, then pass on the candidate. Use a check that distinguishes the intended failure from setup errors.
- **Performance** adds `"metric":{"check":{"id":"sample","argv":["node","bench/score.mjs"]},"direction":"min","target":20,"minimumGain":1}` with `"mode":"performance"`. Supply a distinct approved measurement command that prints one finite JSON number and nothing on stderr. Use `min` or `max`. Gains are absolute units and must be strictly positive. The same command measures the base and qualified trees. The best verified gain becomes the next starting point. Put repeated sampling, noise controls and fixed workload checks in a trusted external harness. Keep mandatory constraints in checks and criteria. A baseline already at target ends without a staged review.

`input.route` selects writers. Optional `strategy.planner` and `strategy.reviewer` default to that route. Each takes one to three ordered entries such as `[{"instanceId":"codex","model":"gpt-6-luna","effort":"high"}]`. A stall advances each role one hop, capped at its last entry. A verified improvement resets the routes and stall count.

| Strategy option | Behavior |
| --- | --- |
| `directFirst` | New runs default to direct dispatch for one candidate, one literal path and one criterion with no explicit planner. Set `false` to require planning or `true` to send one candidate's complete scope to one writer. Later rounds use planning. Replays preserve the original choice, including older runs that defaulted to planning. |
| `maxAgentSteps` | Nonnegative integer ceiling on logical agent steps. Reserve writers and reviewers before dispatch. Zero permits deterministic checks only. A provider retry inside one step requires separate accounting. |
| `reviewPacket` | Opt in on non-sensitive work to deliver the full UTF-8 base-to-head patch and selected check output to one independent reviewer. See [packet capacity](#packet-capacity). Reviewer permissions stay unchanged. |
| `reviewChecks` | Select approved check IDs whose stdout the reviewer needs. Requires `reviewPacket`. Empty, truncated or digest-mismatched output and nonempty stderr block the review. Keep selected output under 1,500 characters and free of private data. |
| `repairChecks` | Opt in by approved check ID to share a bounded non-sensitive failure diagnostic with the next planner and writer. Only complete digest-matched single-stream output qualifies. Keep secrets and private data out of these checks. |
| `retryOf` | Name the exact failed owner for a new generation with a finite `maxAgentSteps`. See recovery below. |
| `maxRounds` | Required positive integer ceiling. Each completed competition counts, including one with no winner. |
| `maxNoImprovementRounds` | Positive consecutive stall limit, default 3. Repeated trees or failure digests can end a search earlier. Reusing a hypothesis on an unchanged incumbent blocks dispatch. |
| `checkTimeoutMs` | Positive integer per approved command, including baseline and measurement. Default 120000, maximum 86400000. |
| `reviewTimeoutMinutes` | Positive integer per independent review attempt. Default 20, maximum 1440. A timeout leaves the outcome unknown. |
| `stageBestOnExit` | Default false. Set true to offer the best fully verified performance improvement on hard budget, plateau or requested stop. `termination`, `bestRound`, `score` and `targetMet` distinguish partial progress from a reached goal. Blocked runs and runs without a verified improvement cannot stage a partial result. |

### Packet capacity

Keep implementation, comments and tests intact. Changes through 16 KiB use the ordinary inline verdict. Larger changes use one complete brief with a SHA-256 receipt after the final diff line. A missing or mismatched receipt blocks staging. The receiver also checks the pinned base, candidate, byte count and patch digest. The receipt binds delivery. Every criterion still needs independent evidence.

The full brief has a 120,000 UTF-8 byte budget, including instructions, goal, selected outputs and receipt. This conservatively fits the measured 120,000-character T3 turn limit and the default Luna context. A smaller provider context can fail sooner. Binary data, invalid UTF-8 or overflow stops before review. No text is truncated. Request explicit read-only inspection with the required evidence available, or agree on separate reviewable scopes. Never silently disable packet privacy or drop evidence.

A terminal failure caused by a verified size overflow can use the [successor procedure](#recovery) after checking that no reviewer started. Every check and review runs afresh. Existing runs retain their frozen packet format. See [native qualification](skills/verify-luna-factory-t3/features/native.md#large-review-packets).

### Recovery, graceful stop and accounting

```sh
t3 workflow show "$run_id" --json
root="luna-factory-t3/$run_id"
t3 workflow store list "$root/rounds/" --json > "$HOME/rounds-$run_id.json"
# Only when asking the run to stop after current work
t3 workflow store set "$root/stop-after-round" true
```

Write exports outside the project so they do not dirty the source. The switch is read at admission and at the round checkpoint. An already admitted round finishes verification and selection. Read the contiguous immutable round records in order. Older installations also wrote a `latest` cursor, which recovery ignores. T3 replays journaled steps on recovery. A terminal result cannot be resumed this way. For a new task choose a reviewed base and fresh keys. The original branch stays unchanged.

Each round records step names and requested models. Missing host telemetry stays `null`. From the plugin directory run `node eval/eval.ts usage --rounds /path/to/rounds.json`. Optionally supply `--telemetry /path/to/usage.json`, a JSON array of `{runId,step,tokens,costUsd}` objects, one per measured agent step including all host retries. Either numeric field may be null. The tool rejects duplicates, mixed runs and conflicting numbers. Incomplete totals stay unknown. Daily provider totals cannot isolate concurrent runs. The report covers checkpointed rounds only.

## Recovery

If a plan exceeds the format limits, the one permitted correction returns a hypothesis and task assignments. The workflow supplies a fixed instruction, rechecks the complete partition and dependencies, and keeps the same failure evidence. An opted-in diagnostic retains a safe error headline and up to three trailing lines. Checks should print the first actionable error, since the workflow cannot recover text missing from their output.

For a paused run resolve the cause and resume that run. For a completed, unreviewed failure, keep the project, logical key, base, branch, acceptance criteria, paths, checks, predicates and measurement contract. Set `strategy.retryOf` to the failed owner's full run ID and increase its generation by exactly one. A rejected reservation never owned the objective. Clarify the objective and set an explicit new step budget. Submit this changed payload once with a stable start key unique to the successor. Reuse that key for transport retries. Never clear a reservation.

The host verifies the predecessor's terminal records and sealed charges before atomically comparing the previous run ID and authority. A started review, stale snapshot, unresolved owner, missing evidence or changed gates prevent transfer. Previous charges and failed results remain in their original journals. Only the receiver runs the approved checks. Each task names a single criterion. An omitted instruction uses the hypothesis and assigned paths. A rejected plan with invalid size or criterion gets one correction in the next round if the remaining round, stall and step limits allow it.

The workflow checks the exact registered root in the local T3 projection before reserving the objective. Register a missing project, then resume the paused run. The planner uses the supplied packet without shell commands. For authorized non-sensitive changes use `reviewPacket: true` to supply the full bounded diff to the independent reviewer. Select only approved evidence in `reviewChecks`. With packet sharing off, inspection can require a native approval.

Inspect waiting approvals in the agent thread. A timeout cancels the pending request and pauses the workflow. It conveys no decision. After resolving the cause, resume the same run with `t3 workflow resume "$run_id"`. Completed steps are retained. A retry may incur provider cost. Never delete ownership records or rotate logical keys. Same-generation recovery still requires identical authority and proof that the first planner never launched.

### Recover received batches

Use the ordered plan to distinguish received prerequisites from later consumers. The receiver proves scope and exact bytes. A missing interface still needs repair. A blocked writer can identify prerequisite task IDs in `missingDependencies`. If that field is absent, including on earlier versions, the workflow conservatively invalidates all declared prerequisites of the blocked task. Use the earliest affected batch or stop if its repair needs additional authority.

A planned feature with a single candidate can continue an unreviewed failed generation. Keep the original input unchanged except for the generation number. Preserve the routing and evidence policy. A blocked writer can reuse the consecutive receiver snapshots before it. A changed global brief starts a new plan. An explicit correction is rejected when reuse cannot be verified.

For a scoped correction, add `"retryFrom":{"batch":3,"instruction":"Implement the interface using the two received prerequisites."}` to the successor strategy. The number is the first affected position in the plan, even if its criterion has another number. The workflow invalidates that batch and everything after it. This choice is required after a batch stop and for partial reuse after a failed host check. The plan must still cover all the original literal paths. Reserve a step for every remaining writer plus an independent reviewer.

The receiver validates the sealed round, writer outcomes, charges, original refs, exact parents and path deltas. It reproduces each eligible tree under the new authority, then runs fresh proofs, every required check and independent review on a single commit against the original base. No mutable writer checkout is used as a checkpoint. Earlier versions require complete native plan and receipt evidence. A clipped display alone cannot supply missing assignments.

Follow the run title and round records. `batchProgress` reports planned, received and reused batches. `resumed` links a continued round to its predecessor. Never steer a managed writer thread directly. See [the operator procedure](skills/luna-factory-t3/SKILL.md#recover-without-duplicating-work) for bounded corrections and the [defect ledger](docs/defects.md) for the synthetic comparison.

If a continued plan blocks again without advancing its received prefix, `stalledAt` records the first retried batch. Only an explicitly earlier repair is eligible. A stall at the first batch ends recovery on this owner.

### One review for a misattributed historical measurement

An explicitly disputed, pre-fix review can qualify for [one independent review of the same commit](skills/luna-factory-t3/SKILL.md#disputed-historical-check). The read-only helper reconstructs the exact delivered, acknowledged packet and checks the sealed veto against its single failed criterion. It requires a one-round direct feature repair of a different pinned attempt whose approved diagnostic contained the same measured value and unit as the repair brief and veto. The current selected evidence must be complete and passing, with that measurement absent from both the criteria and current output.

The workflow compares the entire request with the original contract. A transaction reserves one permanent slot per original owner without transferring the objective. It revalidates Git and predicates, reruns the approved commands and requests one fresh independent decision on every criterion. The attempt records its own charges and links the original veto, checkpoint, patch and packet digests. Failures consume the slot. The reviewer cannot create another candidate or remove a veto. Even a unanimous pass only stages a local review for the operator.

## Review and keep

Open the run in **Workflows** or use `t3 workflow show "$run_id" --json`. A completed candidate review identifies the commit, tree, base, changed paths, fixed proof digests, deterministic verification digest, and review object ID. Inspect the actual diff with `git diff "$base" "$commit"`. The source checkout, index, and branch stay in place.

From the project root, run the following command only after you have reviewed and approved those exact bytes.

```sh
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
node "$workflows/lib/review.ts" keep "$run_id" "$review_id"
```

The command reads the completed native result and verifies the matching Git review. It atomically creates `refs/heads/luna-factory/<run-id>` and the exact retention receipt. Repeating the same command returns the existing result if both refs still match. A conflicting branch or a moved base blocks the first keep. Run the command with `discard` to revoke the review and release its staged candidate. Keep and discard have one winner. A T3 workflow signal grants no Git authority.

## Independent paired evaluation

Score candidate commits independently against frozen task manifests and external holdout tests with `eval/eval.ts` (see `eval/tasks.example.json`):

```sh
node plugins/luna-factory-t3/eval/eval.ts score --manifest tasks.json --task fix-1 --candidate "$sha" --arm baseline --out baseline.jsonl
node plugins/luna-factory-t3/eval/eval.ts compare --baseline baseline.jsonl --candidate candidate.jsonl
```

Comparison requires matching tasks, base revisions and definition digests. Re-score old rows without a digest. The report is descriptive. The [release evaluator](docs/experiments.md) rechecks actual commits and takes costs from a separate observer.
