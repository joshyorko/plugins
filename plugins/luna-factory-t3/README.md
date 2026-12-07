# Luna Factory for T3

Luna Factory on T3 runs fixed Git reports and prepares single-file text replacements for exact operator review.

## Install

On the machine running T3, use a checkout of this repository at the desired revision.

```sh
./plugins/luna-factory-t3/install.sh "$(git rev-parse HEAD)"
```

Use a T3 build with durable workflows and an authenticated Codex provider that offers `gpt-6-luna`. Enable **Settings → Labs → Workflows** in T3. Use Node.js 24 or newer for the review command.

The installer reads the workflow, helpers, policy snapshots, and skill from the same Git commit. T3 hot-loads the definitions from `${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}`. The skill goes to `~/.agents/skills/luna-factory-t3/`. For a disposable install, set `T3CODE_WORKFLOWS` and `LUNA_FACTORY_T3_SKILL_DIR` to separate directories. Start a fresh conversation to discover the installed skill.

Start new runs with `$luna-factory-t3` or `t3 workflow start luna-factory`. The server selects the latest installed definition. The installer also registers the original `luna-factory` version 1 and the previous read-only `luna-factory-v2` definition for replay of their existing runs. Resume by run ID. The native T3 installation requires no Luna Factory Rust runtime.

## Request a candidate

In a registered local project, ask the skill to replace a specific existing text file and give the expected outcome. Candidate mode accepts one tracked, non-executable regular UTF-8 file. The original and replacement each have a 4096-byte limit. Use a clean named branch at the exact base SHA. Eligible requests include notices, short configuration files, and documentation fixes. Requests for multiple files, new files, binary data, executable files, and arbitrary verification commands fail closed when supplied as unsupported inputs.

For a direct CLI start, supply literal paths and one fixed Git predicate per acceptance criterion. This example checks whitespace. You verify the notice's meaning when you review the diff.

```sh
base=$(git rev-parse HEAD)
payload=$(jq -cn --arg project "$(pwd -P)" --arg base "$base" '{input:{
  project:$project, logicalKey:"maintenance-notice-1", generation:1,
  objective:"Clarify when readers must save their work",
  acceptance:[{id:"A1",text:"Tell readers to save before 18:00 UTC"}],
  authorizedWritePaths:["docs/notice.txt"],
  predicates:[{id:"whitespace",criterion:"A1",kind:"git.diff-check",baseCommit:$base}],
  finish:"candidate",base:$base
}}')
t3 workflow start luna-factory --key maintenance-notice-1 --input "$payload" --json
```

Use `git.file-sha256` with `path` and `sha256` instead of `baseCommit` when you know the expected bytes. A candidate digest predicate must reference the authorized file. Use a fresh logical key and start key for a new objective. After an ambiguous response, repeat the exact start key and payload.

## Review and keep

Open the run in **Workflows** or use `t3 workflow show "$run_id" --json`. A completed candidate review identifies the commit, tree, base, authorized path, fixed proof digests, and review object ID. Inspect the actual diff with `git diff "$base" "$commit"`. The source checkout, index, and branch stay in place.

From the project root, run the following command only after you have reviewed and approved those exact bytes.

```sh
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
node "$workflows/v2/review.ts" keep "$run_id" "$review_id"
```

The command reads the completed native result and verifies the matching Git review. It atomically creates `refs/heads/luna-factory/<run-id>` and the exact retention receipt. Repeating the same command returns the existing result if both refs still match. A conflicting branch or a moved base blocks the first keep. Run the command with `discard` to revoke the review and release its staged candidate. Keep and discard have one winner. A T3 workflow signal grants no Git authority.

## Request a read-only report

Use `finish:"report"` and `authorizedWritePaths:[]` with the same entrypoint and one fixed proof per criterion. The report checks the exact committed subject and asks Luna to judge only the supplied proof data. Criteria without enough evidence remain unproved. Report mode does not stage Git candidates.

See [qualification and trust limits](docs/v2-work.md#trust-and-retention) for the scope of the native workflow.
