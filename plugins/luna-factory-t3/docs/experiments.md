# Evaluate a factory change

Use Node 24 or later and Git from the repository root. The commands below separate three questions. Can the evaluator detect a regression? Can T3 improve a real workflow? Does an observed release deliver more verified outcomes per dollar?

## Run the offline experiment

```sh
lab=plugins/luna-factory-t3/eval
work=$(mktemp -d "${TMPDIR:-/tmp}/codex-luna-lab-$(date +%Y%m%d)-XXXXXX")
export TMPDIR="$work"
node "$lab/learn.ts" "$work/study"
node "$lab/league.ts" status "$work/study/league"
```

The learner generates transaction records with repeated IDs, computes separate expected results and seeds an isolated Git repository. Its three jobs cover rounding, event reconciliation and a file deletion. The first shortcut deliberately passes the public shape check while dropping rows. The external checks must reject it. Next the learner chooses a remaining planning call from observed work, tries a direct route for that family and replays both policies on all jobs.

The runner uses the real T3 workflow, Git receiver, detached checks and review storage. A local adapter supplies scheduler effects, writer changes and reviewer replies. Each observed agent step costs 1,000 synthetic microdollars for this exercise. No provider runs. Costs, prices and simulated model labels do not establish production savings.

The [verification driver](../skills/verify-luna-factory-t3/SKILL.md) preserves evidence and cleans up its own fixtures. If you use the commands above, keep the reports you need outside the disposable study before removing it.

## Prepare an isolated T3 competition

Choose a dedicated, unused path for a project that must stay available until the operator decides on the review. Set `project` to that path. Keep the private evidence directory separate.

```sh
node "$lab/self-host.ts" "$project" "$(git rev-parse HEAD)" > "$work/request.json"
git -C "$project" status --short --branch
(cd "$project" && node verify.mjs && node measure.mjs)
```

Preparation copies only committed workflow code, the T3 regression suite and its replay fixtures. It creates a named local branch with no remote. It does not register a project or start a run. Inspect the generated payload, exact base, allowed files and commands before using the installed Luna Factory T3 skill. Select the T3 workflow explicitly. Register only an approved, trusted project with no unexpected setup scripts.

The generated strategy sends one task directly to the writer. It supplies a bounded diff and only the approved controls output to the reviewer. Use an installed host that supports these options. The controlled metric counts agent requests in three replayed jobs. Each successful job needs a writer and a distinct reviewer. The baseline and challenger use identical inputs. Losing, missing and vetoed checks cannot earn credit. The fixed workload is public. Freeze independent challenges outside the project before starting.

```sh
node "$lab/holdout.ts" freeze "$project" "$work/freeze.json"
```

Record the freeze digest apart from candidate-writable files. For a native result, verify `t3 workflow show "$run" --json` reports a completed review. Set `review` to its exact object ID. Inspect the diff before executing trusted local code. Never pass a progress ref as a review.

```sh
node "$lab/holdout.ts" "$project" "$run" "$review" "$work/freeze.json" > "$work/trials.json"
t3 workflow store list "luna-factory-t3/$run/rounds/" --json > "$work/rounds.json"
node "$lab/eval.ts" usage --rounds "$work/rounds.json"
```

The verifier checks the staged and source refs before and after five alternating paired trials. It reads both programs from Git and supplies the same external fixtures to each arm. It checks an exact verified subject, replay, deletion, retry, stale review, veto, lost writer, mixed ownership, explicit planner choices, a satisfied baseline, conflicting checks, cancellation and an empty budget. Controls earn no credit. A complete gain needs fewer dispatches in every pair and no changed outcome. This is an engineering proxy. Missing usage stays unknown.

For a local T3 journal with the T3 projection tables, use the same Node and Git versions as the original proof. The read-only replay command checks the recorded authority, source, Git proofs and check bindings. It never dispatches native work. The usage export binds agent steps to provider turns without prompts or command text. A missing, partial, retried or ambiguous turn retains an unknown token total. Provider tokens are input plus output. Cached input is already included. Dollar cost remains unknown.

```sh
node "$lab/replay.ts" "$HOME/.t3/userdata/statev2.sqlite" "$run"
node "$lab/replay.ts" "$HOME/.t3/userdata/statev2.sqlite" "$run" --usage > "$work/usage.json"
node "$lab/eval.ts" usage --rounds "$work/rounds.json" --telemetry "$work/usage.json"
```

## Rehearse a crash without spending inference

```sh
node --test plugins/luna-factory-t3/tests/recovery.test.ts plugins/luna-factory-t3/tests/workflow.test.ts
```

The fixture starts a separate Node process for each boot. It kills only those processes. SQLite stands in for the T3 journal and store. The Git transactions and check subprocesses are real. The fixture counts requests independently and reads the Git reflog after recovery.

| Observation | Safe action |
| --- | --- |
| No reviewer was admitted | Revalidate the subject, authority and evidence. Reserve the missing review only if it fits. |
| The original turn is unresolved | Stay idle. An unrelated change does not justify another call. |
| Failure is durable | Complete a missing checkpoint and preserve the block. |
| The selected subject or evidence changed | Refuse publication. A late response cannot override the recorded decision. |
| The Git transaction completed before acknowledgment | Verify the exact record and candidate refs. Do not create a second review. |

The read-only inspector reports an inconsistency separately from a historical verdict. It never resumes or rewrites the run. A native terminal block remains terminal. The model covers safety under process loss with surviving durable state, not storage corruption or guaranteed progress after losing the only copy of a result.

## Qualify a model or policy release

Use an independent observer on a trusted evaluation machine. The CLI generates assignments and scores completed work. It never buys inference or changes an installed route. Keep the suite, observer and hidden tests inaccessible to the workers. A detached worktree alone cannot isolate hostile code. Use an isolated machine for untrusted subjects.

Use a manifest with the tasks from [the example](../eval/tasks.example.json) and three top-level fields. Set `pricing` to `observed` for real host charges or `synthetic` for fixtures. Set `trials` from 1 through 100. Predeclare the improvement floor in `minimumBps` (100 means 1%). Use canonical absolute Git roots. Each holdout command must take an absolute file argument outside that Git root. The base must fail the holdout. Pin the command environment and transitive dependencies separately.

```sh
node "$lab/league.ts" freeze "$work/bench" "$work/tasks.json" incumbent-release
node "$lab/league.ts" release "$work/bench" new-release > "$work/jobs.json"
```

Expose only the assigned public job and task to each worker. Run both arms under the same budget. The release plan alternates order across trials and places prior failures first. Collect independently measured receipts for every assigned slot and step. Use distinct immutable release identifiers and unique run IDs. In the following examples, field names are literal and the records are abbreviated to one slot.

```json
{"parent":"digest from jobs","model":"new-release","attempts":[{"slot":"0/fix-discount-rounding/1","runId":"trial-001","candidate":null,"steps":["writer-1","retry-1"]}]}
```

```json
{"parent":"digest from jobs","pricing":"observed","charges":[{"slot":"0/fix-discount-rounding/1","runId":"trial-001","candidate":null,"model":"new-release","step":"writer-1","microUsd":4000},{"slot":"0/fix-discount-rounding/1","runId":"trial-001","candidate":null,"model":"new-release","step":"retry-1","microUsd":null}]}
```

Use the exact receiver commit in both files when available. It must have the pinned base as its only parent and change authorized regular files. Record a missing result as null and charge it. Record missing prices as null. Include all planner, worker, retry, verifier, integration and other attributable charges, in integer millionths of a dollar. The model field identifies the assigned release. The observer must verify the actual execution identity and capture the complete costs. A writer's own price or success claim is inadmissible.

```sh
node "$lab/league.ts" compete "$work/bench" "$work/event.json" "$work/meter.json"
node "$lab/league.ts" status "$work/bench"
```

The evaluator scores the commits again. A win preserves every previous success, strictly improves total verified outcomes per dollar and reaches the frozen floor. A tie, missing price or zero denominator retains the incumbent. Overall spend includes both arms of recorded events. Rejected malformed submissions have no trustworthy total. Keep external invoices for those and for setup costs.

An immutable local receipt consumes one predecessor. An identical resubmission returns its receipt. If another event has won the race, request fresh assignments. This protocol assumes a trusted owner, local filesystem with atomic hard links, unchanged evaluator and intact storage. Changed checks or input definitions require a new freeze. It does not attest to host integrity, measure subscription utilization, guarantee model generalization or authorize deployment.
