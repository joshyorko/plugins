# Luna Factory for T3

Luna Factory on T3 runs fixed Git reports and prepares repository code and test changes for exact operator review.

## Install

On the machine running T3, use a checkout of this repository at the desired revision.

```sh
./plugins/luna-factory-t3/install.sh "$(git rev-parse HEAD)"
```

Use a T3 build with durable workflows and an authenticated Codex provider that offers `gpt-6-luna`. Enable **Settings → Labs → Workflows** in T3. Use Node.js 24 or newer for the review command.

The installer reads the workflow, helpers, policy snapshots, and skill from the same Git commit. T3 hot-loads the definitions from `${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}`. The skill goes to `~/.agents/skills/luna-factory-t3/`. For a disposable install, set `T3CODE_WORKFLOWS` and `LUNA_FACTORY_T3_SKILL_DIR` to separate directories. Start a fresh conversation to discover the installed skill.

Start new runs with `$luna-factory-t3` or `t3 workflow start luna-factory`. The server selects the latest installed definition. The installer also registers the original `luna-factory` version 1 and the previous read-only `luna-factory-v2` definition for replay of their existing runs. Resume by run ID. The native T3 installation requires no Luna Factory Rust runtime.

## Request a candidate

Use a registered, trusted local Git project on a clean named branch at the exact base SHA. Supply the objective, acceptance criteria, literal paths the operator authorizes, and the repository test commands the operator approves for this change. Candidate mode supports adding, modifying and deleting regular files, including executable files. A rename requires authorization for both paths. Symlinks, submodules, overlapping paths, and files outside the authorized set block review.

The default is one managed writer. For dependent work, provide an ordered `batches` array whose entries have `id`, `paths`, and `dependsOn`. Assign every authorized path to exactly one batch and list dependencies before the batches that use them. Each batch receives the preceding accepted snapshot. A separate managed verifier checks the combined candidate. V2 allows one repair on a definite proof, test, or acceptance failure.

```sh
base=$(git rev-parse HEAD)
payload=$(jq -cn --arg project "$(pwd -P)" --arg base "$base" '{input:{
  project:$project, logicalKey:"maintenance-notice-1", generation:1,
  objective:"Clarify when readers must save their work and exercise the deadline in tests",
  acceptance:[{id:"A1",text:"The notice says to save before 18:00 UTC and the test covers this deadline"}],
  authorizedWritePaths:["src/notice.mjs","test/notice.test.mjs"],
  predicates:[{id:"whitespace",criterion:"A1",kind:"git.diff-check",baseCommit:$base}],
  checks:[{id:"test",argv:["node","--test","test/notice.test.mjs"]}],
  finish:"candidate",base:$base
}}')
t3 workflow start luna-factory --key maintenance-notice-1 --input "$payload" --json
```

Use one fixed Git predicate per criterion. Use `git.file-sha256` with `path` and `sha256` in place of `baseCommit` when you know the expected bytes of an authorized file. A whitespace predicate establishes whitespace cleanliness. Review the actual change against the acceptance criteria.

A run accepts up to 128 literal paths, eight ordered batches, and eight test commands. A command accepts up to 32 arguments, each at most 1024 characters, with 16 KiB total JSON for all commands. These are workflow scope limits. Writer output carries a commit ID and the receiver uses local Git objects, so source files have no workflow per-file content cap. Divide larger changes into dependent runs with separately reviewed bases. Use a fresh logical key and start key for each new objective. After an ambiguous response, repeat the exact start key and payload.

## Review and keep

Open the run in **Workflows** or use `t3 workflow show "$run_id" --json`. A completed candidate review identifies the commit, tree, base, changed paths, fixed proof digests, test receipt binding, and review object ID. Inspect the actual diff with `git diff "$base" "$commit"`. The source checkout, index, and branch stay in place.

From the project root, run the following command only after you have reviewed and approved those exact bytes.

```sh
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
node "$workflows/v2/review.ts" keep "$run_id" "$review_id"
```

The command reads the completed native result and verifies the matching Git review. It atomically creates `refs/heads/luna-factory/<run-id>` and the exact retention receipt. Repeating the same command returns the existing result if both refs still match. A conflicting branch or a moved base blocks the first keep. Run the command with `discard` to revoke the review and release its staged candidate. Keep and discard have one winner. A T3 workflow signal grants no Git authority.

## Request a read-only report

Use `finish:"report"` and `authorizedWritePaths:[]` with the same entrypoint and one fixed proof per criterion. The report checks the exact committed subject and asks Luna to judge only the supplied proof data. Criteria without enough evidence remain unproved. Report mode does not stage Git candidates.

See [qualification and trust limits](docs/v2-work.md#trust-and-retention) for the scope of the native workflow.
