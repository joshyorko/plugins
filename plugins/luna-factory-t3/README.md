# Luna Factory for T3

Luna Factory on T3 runs fixed Git reports and prepares repository code and test changes for exact operator review.

## Install

On the machine running T3, use a checkout of this repository at the desired revision.

```sh
./plugins/luna-factory-t3/install.sh "$(git rev-parse HEAD)"
```

Use a T3 build with durable workflows and an authenticated provider for your selected `route` (default: Codex with `gpt-6-luna`). Enable **Settings → Labs → Workflows** in T3. Use Node.js 24 or newer for the review and evaluation commands.

The installer reads the workflow, helpers, policy snapshots, and skill from the same Git commit. T3 hot-loads the definitions from `${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}`. The skill goes to `~/.agents/skills/luna-factory-t3/`. For a disposable install, set `T3CODE_WORKFLOWS` and `LUNA_FACTORY_T3_SKILL_DIR` to separate directories. Start a fresh conversation to discover the installed skill.

Start V2 with `t3 workflow start luna-factory`. V3 has its own `luna-factory-v3` name. Installing the full bundle also retains the original `luna-factory` version 1 and read-only `luna-factory-v2` for existing runs. Resume by run ID. Managed installations should pin one revision and use the installer to include the entrypoints and both helper directories. Keep provider routes and project-specific commands in the caller's payload. T3 needs no separate Luna Factory runtime.

## Adaptive V3

To run the factory against itself, start with the [isolated evaluation guide](docs/experiments.md). It separates offline replay, a real native competition and metered release qualification.

In a fresh conversation, ask the installed skill to run a specific task. This example assumes a trusted project with the listed files and check.

> $luna-factory-t3 V3. Add stable sorting to the report exporter. Preserve existing output by default. I authorize edits to src/export.mjs and test/export.test.mjs and the command node --test test/export.test.mjs. Try two approaches per round for up to four rounds. Stop after two rounds without improvement. Require independent review and leave the result staged for my decision.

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
  strategy:{mode:"feature",candidates:2,maxRounds:4,maxNoImprovementRounds:2}
}')
t3 workflow start luna-factory-v3 --key "$key" --input "$payload" --json
```

Use V2 candidate inputs without `batches` or `skipSemanticReview`. Before starting, identify how a read-only reviewer can verify each criterion. Use a review packet only when the complete change and selected check outputs are safe to share. The reviewer cannot run checks.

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
| `reviewPacket` | Opt in on non-sensitive work to include a complete UTF-8 Git patch in the independent review. A binary or oversized patch (over 16 KiB) blocks the packet. Reviewer permissions stay unchanged. |
| `reviewChecks` | Select approved check IDs whose stdout the reviewer needs. Requires `reviewPacket`. Empty, truncated or digest-mismatched output and nonempty stderr block the review. Keep selected output under 1,500 characters and free of private data. |
| `maxRounds` | Required positive integer ceiling. Each completed competition counts, including one with no winner. |
| `maxNoImprovementRounds` | Positive consecutive stall limit, default 3. Repeated trees or failure digests can end a search earlier. Reusing a hypothesis on an unchanged incumbent blocks dispatch. |
| `checkTimeoutMs` | Positive integer per approved command, including baseline and measurement. Default 120000, maximum 86400000. |
| `reviewTimeoutMinutes` | Positive integer per independent review attempt. Default 20, maximum 1440. A timeout leaves the outcome unknown. |
| `stageBestOnExit` | Default false. Set true to offer the best fully verified performance improvement on hard budget, plateau or requested stop. `termination`, `bestRound`, `score` and `targetMet` distinguish partial progress from a reached goal. Blocked runs and runs without a verified improvement cannot stage a partial result. |

### Recovery, graceful stop and accounting

```sh
t3 workflow show "$run_id" --json
root="luna-factory/v3/$run_id"
t3 workflow store list "$root/rounds/" --json > "$HOME/rounds-$run_id.json"
# Only when asking the run to stop after current work
t3 workflow store set "$root/stop-after-round" true
```

Write exports outside the project so they do not dirty the source. The switch is read at admission and at the round checkpoint. An already admitted round finishes verification and selection. Read the contiguous immutable round records in order. Older installations also wrote a `latest` cursor, which recovery ignores. T3 replays journaled steps on recovery. Paused steps have two scheduled resume intervals (one and five minutes). Inspect a remaining pause and correct its cause before `t3 workflow resume "$run_id"`. A terminal result cannot be resumed this way. For a new task choose a reviewed base and fresh keys. The original branch stays unchanged.

Each round records step names and requested models. Missing host telemetry stays `null`. From the plugin directory run `node eval/eval.ts usage --rounds /path/to/rounds.json`. Optionally supply `--telemetry /path/to/usage.json`, a JSON array of `{runId,step,tokens,costUsd}` objects, one per measured agent step including all host retries. Either numeric field may be null. The tool rejects duplicates, mixed runs and conflicting numbers. Incomplete totals stay unknown. Daily provider totals cannot isolate concurrent runs. The report covers checkpointed rounds only.

## V2 candidate requests


Use a registered, trusted local Git project on a clean named branch at the exact base SHA. Supply the objective, acceptance criteria, literal paths the operator authorizes, and the repository test commands (`checks`) the operator approves for this change. Candidate mode supports adding, modifying and deleting regular files, including executable files. A rename requires authorization for both paths. Symlinks, submodules, overlapping paths, and files outside the authorized set block review.

The workflow verifies the rebuilt Git tree (`git.diff-check` plus any optional `predicates`) and executes approved commands directly in a fresh detached worktree. It checks cleanliness before and after and kills timed-out commands. A real non-zero exit skips semantic review and enters bounded repair. V2 collects remaining check outcomes. V3 stops at the first failed command.

T3 owns managed agent worktrees and sets agent permissions. For commands Luna launches, `withScratch` allocates a private directory per invocation and sets `TMPDIR`, `TMP`, `TEMP` and `TEMPDIR` for that child. Cleanup checks the original directory identity and refuses replacements. Only the specific detached checkout is unregistered. Commands still run as the host user. Use trusted repositories and commands because existing host permissions can allow access to other paths.

By default, after deterministic checks pass, a read-only semantic review turn judges prose acceptance criteria against the exact commit diff and check digest without running shell commands. Set `skipSemanticReview: true` to skip that turn and bind the staged review directly to the deterministic checks digest.

The default `route` is two hops of `{ instanceId: "codex", model: "gpt-6-luna", effort: "medium" }` (one initial pass plus one repair). Pass an optional provider-agnostic `route` array of 1 to 3 entries (`{ instanceId, model, effort? }`) to bound or escalate across models/efforts on repair. If a repair reproduces the exact same candidate tree SHA or failure digest as the previous attempt, the workflow stops immediately (`blocked`).

For dependent work, provide an ordered `batches` array whose entries have `id`, `paths`, and `dependsOn`. Assign every authorized path to exactly one batch and list dependencies before the batches that use them.

```sh
base=$(git rev-parse HEAD)
payload=$(jq -cn --arg project "$(pwd -P)" --arg base "$base" '{input:{
  project:$project, logicalKey:"maintenance-notice-1", generation:1,
  objective:"Clarify when readers must save their work and exercise the deadline in tests",
  acceptance:[{id:"A1",text:"The notice says to save before 18:00 UTC and the test covers this deadline"}],
  authorizedWritePaths:["src/notice.mjs","test/notice.test.mjs"],
  checks:[{id:"test",argv:["node","--test","test/notice.test.mjs"]}],
  finish:"candidate",base:$base
}}')
t3 workflow start luna-factory --key maintenance-notice-1 --input "$payload" --json
```

In `finish: "candidate"` mode, `predicates` is optional and defaults to `[]` because `finishRepository` already runs a built-in `git.diff-check` against `base`. Supply `predicates` when you also want fixed byte checks (`git.file-sha256` on an authorized path).

A run accepts up to 128 literal paths, eight ordered batches, eight test commands, and up to three `route` hops. A command accepts up to 32 arguments, each at most 1024 characters, with 16 KiB total JSON for all commands. Writer output carries a commit ID and the receiver uses local Git objects, so source files have no workflow per-file content cap. Divide larger changes into dependent runs with separately reviewed bases. Use a fresh logical key and start key for each new objective. After an ambiguous response, repeat the exact start key and payload.

## Review and keep for both versions

Open the run in **Workflows** or use `t3 workflow show "$run_id" --json`. A completed candidate review identifies the commit, tree, base, changed paths, fixed proof digests, deterministic verification digest, and review object ID. Inspect the actual diff with `git diff "$base" "$commit"`. The source checkout, index, and branch stay in place.

From the project root, run the following command only after you have reviewed and approved those exact bytes.

```sh
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
node "$workflows/v2/review.ts" keep "$run_id" "$review_id"
```

The command reads the completed native result and verifies the matching Git review. It atomically creates `refs/heads/luna-factory/<run-id>` and the exact retention receipt. Repeating the same command returns the existing result if both refs still match. A conflicting branch or a moved base blocks the first keep. Run the command with `discard` to revoke the review and release its staged candidate. Keep and discard have one winner. A T3 workflow signal grants no Git authority.

## Request a read-only report

Use `finish:"report"` and `authorizedWritePaths:[]` with the same entrypoint and one required fixed proof predicate per criterion (omit `checks`, `batches`, `route`, and `skipSemanticReview`). The report checks the exact committed subject and asks Luna to judge only the supplied proof data. Criteria without enough evidence remain unproved. Report mode does not stage Git candidates.

## Independent paired evaluation

Score candidate commits independently against frozen task manifests and external holdout tests with `eval/eval.ts` (see `eval/tasks.example.json`):

```sh
node plugins/luna-factory-t3/eval/eval.ts score --manifest tasks.json --task fix-1 --candidate "$sha" --arm baseline --out baseline.jsonl
node plugins/luna-factory-t3/eval/eval.ts compare --baseline baseline.jsonl --candidate candidate.jsonl
```

Comparison requires matching tasks, base revisions and definition digests. Re-score old rows without a digest. The report is descriptive. The [release evaluator](docs/experiments.md) rechecks actual commits and takes costs from a separate observer.

See [qualification and trust limits](docs/v2-work.md#trust-and-retention) for the scope of the native workflow.
