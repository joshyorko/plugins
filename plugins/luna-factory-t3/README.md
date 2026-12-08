# Luna Factory for T3

Luna Factory on T3 runs fixed Git reports and prepares repository code and test changes for exact operator review.

## Install

On the machine running T3, use a checkout of this repository at the desired revision.

```sh
./plugins/luna-factory-t3/install.sh "$(git rev-parse HEAD)"
```

Use a T3 build with durable workflows and an authenticated provider for your selected `route` (default: Codex with `gpt-6-luna`). Enable **Settings → Labs → Workflows** in T3. Use Node.js 24 or newer for the review and evaluation commands.

The installer reads the workflow, helpers, policy snapshots, and skill from the same Git commit. T3 hot-loads the definitions from `${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}`. The skill goes to `~/.agents/skills/luna-factory-t3/`. For a disposable install, set `T3CODE_WORKFLOWS` and `LUNA_FACTORY_T3_SKILL_DIR` to separate directories. Start a fresh conversation to discover the installed skill.

Start new runs with `$luna-factory-t3` or `t3 workflow start luna-factory`. The server selects the latest installed definition. The installer also registers the original `luna-factory` version 1 and the previous read-only `luna-factory-v2` definition for replay of their existing runs. Resume by run ID. The native T3 installation requires no Luna Factory Rust runtime.

## Request a candidate

Use a registered, trusted local Git project on a clean named branch at the exact base SHA. Supply the objective, acceptance criteria, literal paths the operator authorizes, and the repository test commands (`checks`) the operator approves for this change. Candidate mode supports adding, modifying and deleting regular files, including executable files. A rename requires authorization for both paths. Symlinks, submodules, overlapping paths, and files outside the authorized set block review.

The workflow verifies the rebuilt Git tree deterministically (`git.diff-check` plus any optional `predicates`) and then executes `checks` directly in a fresh detached worktree via `runApprovedChecks` (`execFile` with `shell: false`, clean-status verification before and after, timeout + `SIGKILL`, and guaranteed worktree cleanup). These checks run under the T3 workflow host process on trusted local repositories—this provides deterministic exit codes and SHA-256 digests, not hostile-code sandboxing. A real non-zero test exit fails fast straight into bounded repair without spending a verifier LLM turn.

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

## Review and keep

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

See [qualification and trust limits](docs/v2-work.md#trust-and-retention) for the scope of the native workflow.
