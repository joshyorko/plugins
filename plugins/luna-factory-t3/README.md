# Luna Factory for T3

A native T3 Code workflow for local Git work. The original [Luna Factory skill](../luna-factory/skills/luna-factory/SKILL.md) owns the orchestration policy. The installer reads that skill and its routing reference directly from the same commit as the workflow. The runtime installation takes byte-for-byte snapshots so installed agents and resumed runs can find their policy without the checkout.

## Install on a Dakota host

From a checkout of this repository at the desired revision:

```sh
./plugins/luna-factory-t3/install.sh "$(git rev-parse HEAD)"
t3 workflow list --json
```

Use a T3 build with native durable workflows and the Codex `gpt-6-luna` route. The server operator enables Workflows in Settings → Labs. The installer uses `$T3CODE_WORKFLOWS` if set, otherwise `${T3CODE_HOME:-$HOME/.t3}/workflows`. Run it on the machine that runs T3, with the same workflow directory as the server. It installs the global agent skill under `~/.agents/skills/luna-factory-t3/`. Start a fresh Codex conversation so the harness refreshes skill discovery. T3 hot-loads the workflow file.

In an ordinary conversation:

> Use $luna-factory-t3 in this project's local repository. Investigate the failing parser test. Return a read-only report with the failing command, observed failure, and smallest credible repair.

For a local candidate, explicitly request it and supply acceptance and verification. Example CLI equivalent from a registered Git project:

```sh
payload=$(jq -cn --arg project "$(pwd -P)" '{
  project: $project, objective: "Fix the parser regression",
  acceptance: ["The parser handles an empty record"],
  checks: [["npm", "test", "--", "parser"]], finish: "candidate"
}')
t3 workflow start luna-factory --key parser-regression-1 --input "$payload" --json
t3 workflow show "$run_id" --json
```

Use Workflows to see receipts, open the owner thread and answer the local candidate question for the exact approved SHA. The CLI equivalents are `t3 workflow questions`, `t3 workflow signal '{"choice":"keep"}' --run "$run_id" --wait keep-candidate`, `t3 workflow resume "$run_id"` for a paused step, and `t3 workflow cancel "$run_id"`. Use the same start key after a lost response. T3 owns worktree retention and thread cleanup.

## What T3 replaces

| Original runtime responsibility | Native slice |
| --- | --- |
| `native`, `backends`, `qualification`, `workspaces`, `peer_identity` | T3 owns Codex thread launch, model configuration and managed worktrees. Runtime qualification, peer attestation, descendant cessation proof and out-of-repository safety remain outside this slice. |
| `store`, `continuation`, `lifecycle`, `control`, `schemas` | T3 journals named steps, receipts, questions and continuation. The workflow owns a single READY wave with zero or two to three workers, one integration writer, and at most two same-goal repairs. Cross-run repository claims, campaign admission fences and legacy run migration remain separate contracts. |
| `evidence` | Git checks commit identity, ancestry and worker write scope. Fresh Luna verification records command exits and criterion evidence for the exact candidate. The owner adjudicates. Agent receipts are cooperative evidence and the worktree is a checkout boundary. |
| `http`, `mcp`, `presentation`, `timeline`, workbench UI | T3 Workflows, CLI and ordinary T3 threads expose execution. |
| `config`, `repositories`, `github`, `campaign`, `graph`, `mentions`, `extensions`, `cas`, `cas_boundary`, packaging and tunnel stack | The local slice uses a registered Git root and explicit inputs. Hosted intake, issue graphs, authorization overlays, GitHub/PR effects, CAS negotiation and remote distribution are outside its scope. |

Workers commit only to their T3 worktrees. The owner integrates them in its own worktree. The workflow requires a clean exact-head verification receipt and per-criterion acceptance before asking to create a run-specific local branch. Git compare-and-swap makes that write retry-safe, including when Git writes the ref before T3 records the result. Existing conflicting refs are preserved. Starting the same key twice returns one run. Git commits inside isolated agent worktrees may be retried by T3 if an agent turn crashes. There is no exactly-once guarantee for arbitrary agent-side effects.

Use only registered, trusted local Git projects and checks with understood effects. The workflow requests managed T3 execution and uses the project's worktree setup. Set `runtimeMode` to `approval-required` if the project requires per-tool approvals. Agent roles rely on the provider sandbox and cooperative policy. T3's native model and effort configuration can be inspected separately from effective provider telemetry. Keep previous workflow versions registered while their runs are unfinished.

## Install V2 beside V1 (opt in)

The default installer and `$luna-factory-t3` invocation remain V1. To install only the versioned V2 workflow and its two fixed Git helpers from one exact revision:

```sh
./plugins/luna-factory-t3/install.sh --v2 "$(git rev-parse HEAD)"
t3 workflow list --json
```

V2 is a separate version 2 `luna-factory-v2` workflow; it does not replace the skill or `luna-factory.ts`. Its payload wraps the objective under `input`. Use an empty `authorizedWritePaths` list with `finish: "report"`; candidate requests require literal authorized paths. The workflow freezes the canonical input and authority digests, reserves the logical key in native T3.store, and invokes its execution under a digest-specific native key. A second native run for the same logical key cannot take over the reservation; resume the owning run instead. Give each outer start a fresh `--key`: T3 does not expose the caller's transport key to workflow code, so a repeated raw key can be coalesced before the logical CAS sees the new payload.

```sh
payload=$(jq -cn --arg project "$(pwd -P)" --arg base "$(git rev-parse HEAD)" '{input:{project:$project,logicalKey:"parser-audit-1",objective:"Check the parser acceptance criteria",generation:1,acceptance:[{id:"A1",text:"The parser preserves empty records"}],authorizedWritePaths:[],predicates:[{id:"a1-base-diff",criterion:"A1",kind:"git.diff-check",baseCommit:$base}],finish:"report",base:$base}}')
t3 workflow start luna-factory-v2 --key parser-audit-1 --input "$payload" --json
```

Before semantic review, report mode reobserves every fixed read-only predicate at the frozen subject. A false, unknown, stale, or incomplete proof ends the report without a semantic reviewer. When every fixed proof passes, the same owner judges the supplied subject, objective, complete criterion/predicate bindings, and trusted per-criterion proof data. That judgment must not run or request commands and must return unproved when the supplied evidence is insufficient.

The installed native agent API does not expose enforceable writer boundaries or descendant-cessation evidence. Candidate mode therefore reports this missing obligation before any agent dispatch. V2 runs as read-only and leaves candidate retention blocked. See the [qualification record](docs/v2-work.md#review-status) for the runtime evidence and writer gate.
