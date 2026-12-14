# Source Map

This file records sources inspected across RCC skill refreshes and what each source supports. Recheck sources before making new "latest" or version-current claims.

Treat Josh-owned RCC sources as the primary evidence path for current stack behavior. Use upstream Robocorp/Sema4.ai repositories and docs as dependency/interface-history evidence unless a task explicitly targets those packages, APIs, or hosted services. Preserve literal package/API names like `robocorp.tasks`, `robocorp.workitems`, `robocorp-browser`, and `ROBOCORP_HOME` when they are the real interfaces in use.

## 2026-11-08 Onboarding And Local Compatibility Refresh

Compared our router and specialists at `joshyorko/plugins@daef92df2a4e7f026b01849489226c338304126d` with upstream `robocorp/robocorp@2a0bc90cd0619431de8cdbed31da0b22ba6a83ec`:

- [Upstream automation skill](https://github.com/robocorp/robocorp/blob/2a0bc90cd0619431de8cdbed31da0b22ba6a83ec/skills/robocorp-automation/SKILL.md) and [API reference](https://github.com/robocorp/robocorp/blob/2a0bc90cd0619431de8cdbed31da0b22ba6a83ec/skills/robocorp-automation/references/api.md): empty-directory inspection, installed template discovery, exact task keys, and final PASS/artifact checks.
- `vault/src/robocorp/vault/{_vault,_adapters}.py`: hosted `RobocorpVault` default, test-only `FileSecrets`, plural `RC_VAULT_SECRETS_FILE`, and `BaseSecretManager` extension point.
- `workitems/src/robocorp/workitems/_adapters/{__init__,_file}.py`: hosted activity-context detection, explicit FileAdapter, input/output fixture paths, and payload/file shape.
- `storage/src/robocorp/storage/__init__.py`: `AssetsClient(workspace, endpoint, token)`; no generic standalone local-provider selection.
- Installed Linux RCC v18.19.9: `robot initialize --help` / `--list`, `task run --help`, and `task script --help`. Actual catalog includes `03-python-work-items` (not the unverified upstream spelling `03-python-workitems`). CLI checks do not bump the separately qualified v18.19.7 Environment Artifact baseline or template package pins.

| Upstream behavior | Before | Owner | Accepted delta or rejection |
| --- | --- | --- | --- |
| Empty-directory bootstrap | Partial; one example used unlisted `python` | `rcc-robots` command recipes; router | Inspect hidden files/Git; list actual templates; no force/overwrite; preserve pins |
| First PASS and artifact proof | Partial | `rcc-robots` run recipe | Exact task key, exit zero, final PASS, expected artifacts; declared in-environment tests |
| Work Items and local secrets | Partial; Vault variable misspelled | `rcc-workitems`; Python library audit | Explicit local adapters, producer-to-consumer file wiring; FileSecrets test-only |
| Python SDK reference | Existing specialist coverage | Python library audit; `action-server` | Reuse task/browser/log examples; remove duplicate upstream Actions/hosted Storage recommendations |
| Install and operational safety | Partial | `rcc-core`; `rcc-robots` | Community releases/checksums, bounded operations, no silent host Python or hosted deployment |
| Lean distribution | Bundled unused Dagger runtime | Manifests, catalog, generated views | Remove bridge/module/MCP declarations; display **RCC Automation**, retain stable `rcc` package/skill identifiers |

Issue #97 originally retained Dagger; the operator's subsequent removal request supersedes that requirement. Keep eight specialist skills, Environment Artifact/provider/trust/coordination guidance, CI, and Action Server functionality. Do not adopt upstream hosted signup/download requirements, Vault/Storage defaults, or implement a new control plane as part of this refresh.

Repeatable validation: `bin/check`; `python3 -m unittest discover -s plugins/rcc/tests`; opt into real disposable onboarding with `RCC_ONBOARDING_RUNTIME=1 python3 -m unittest discover -s plugins/rcc/tests -p test_onboarding.py -v`. That smoke provisions the generated environment, requires a starter PASS and artifacts, checks nonempty/hidden/Git destination preservation, and runs FileAdapter producer/consumer plus dummy FileSecrets with Python socket networking denied. It does not qualify a production secrets/storage provider or every RCC release/platform.

## 2026-09-03 RCC v18.19.7 Refresh

- Release tag: `joshyorko/rcc@v18.19.7`, exact commit `4148c2b71705c9d2baf0e88b48d08a79cb7bda0f`.
- Previous RCC source snapshot recorded by this plugin: `59011b848ee1e8a75a02d08cfd01ac09d3e57cdf` (2026-05-14).
- Exact snapshot-to-tag diff: 267 files, 43,273 insertions, and 1,842 deletions, covering releases v18.17.4 through v18.19.7.
- Installed Linux binary: published `rcc-linux64` asset, SHA-256 `7e588c01751ca2ae15ba13ef67f2f4b7567697a5a8389737059a73936f509428`.
- Exact tag workflow: run `33187409580`; Build, Release Candidate Verification, Linux amd64, Windows amd64, macOS amd64, macOS arm64, and Create GitHub Release passed.

Primary source surfaces:

- `docs/changelog.md`, `docs/environment-artifact-compatibility.md`, `docs/environment-artifact-trust.md`, and `docs/environment-build-coordination.md`.
- `environmentartifact/`: canonical identities, indexes, archives, catalogs, and compatibility.
- `environmentlifecycle/`: publish/acquire/materialize/execute, leases, recovery, repair, GC, and platform supervision.
- `artifactprovider/`, `artifactpolicy/`, and `settings/provider*.go`: provider CAS/protocol/policy/profile behavior.
- `artifacttrust/`: provenance, SBOM, signatures, revocations, carriers, policies, and receipts.
- `buildcoord/` and `cmd/environmentCoordinate.go`: coordination implementation and released CLI.
- `cmd/environment*.go`, `cmd/provider*.go`, and `cmd/cacheServe.go`: exact command/flag/output contracts.
- `robot_tests/environment_artifacts.robot`, `robot_tests/environment_artifacts/library.py`, and `robot_tests/environment_artifact_binary.robot`: source and exact-binary lifecycle acceptance.

Reconciled limitations:

- Issues `joshyorko/rcc#122`, `#124`, and `#125` remain open; do not claim complete lease/GC semantics, all carrier convergence/OCI, or selected storage optimizations.
- Shipped coordination JSON differs from the aspirational documentation; follow exact binary help/output and `build-coordination.md`.
- The tag's native matrix proves four-platform Environment Artifact lifecycle, not complete four-platform coordination/prewarm.
- `env trust verify --permissive-local` accepts a noncanonical artifact string in v18.19.7; callers must validate the canonical digest until upstream fixes it.
- Coordination completion/event state can persist `ProviderAuthorization`; never pass a real credential through that field in v18.19.7.
- `rcc cache serve` is loopback-only and unauthenticated at the server itself; it is not a remote hosted-service recipe.

## 2026-08-01 Robot Framework / RPA Framework Coverage

Sources inspected for Robot Framework and RPA Framework skill coverage:

- OpenAI plugin skills: `https://developers.openai.com/plugins/build/skills`
- OpenAI plugin packaging: `https://developers.openai.com/plugins/build/plugins`
- OpenAI plugin architecture: `https://developers.openai.com/plugins/concepts/plugins`
- RCC robot_tests: `https://github.com/joshyorko/rcc/tree/d5942d90994d7bd9034aeed6b88cc60fd7a3e330/robot_tests`
- Robot Framework User Guide: `https://robotframework.org/robotframework/latest/RobotFrameworkUserGuide.html`
- Robot Framework practical docs: `https://docs.robotframework.org/docs`
- RPA Framework docs: `https://rpaframework.org/`
- RPA Framework release notes: `https://rpaframework.org/releasenotes.html`

Robot Framework 7.4.2 and RPA Framework 32.0.1 were observed source snapshots, not permanent recommended pins. RPA Framework 32.0.2 was listed as upcoming when checked.

## 2026-05-23 Robocorp / Sema4AI Documentation Refresh

This refresh reviewed modern Robocorp Python libraries, RPA Framework, Action Server/Sema4AI packages, Josh RCC/actions forks, work-item adapters, and public Robocorp runtime/process examples. Use source-backed claims for package/API guidance. Mark Control Room backend architecture as inference when it is derived from public clients or examples rather than directly documented backend source.

Source evidence:

- `https://github.com/robocorp/robocorp` at `64cc9a3ecfd4`: modern `robocorp.*` packages.
- `https://github.com/robocorp/rpaframework` at `cc26f1a94505`: RPA Framework 32.0.0 release batch and `RPA.*` libraries.
- `https://github.com/Sema4AI/actions` at `9d9479e842ef`: Action Server 3.2.0, `sema4ai-actions`, `sema4ai-mcp`.
- `https://github.com/joshyorko/actions` branch `community` at `3bae23bb49fe`: `actions-work-items` 0.2.4 and `workflow-producer-consumer` template.
- `https://github.com/joshyorko/rcc` at `59011b848ee1`: RCC docs, holotree, freeze/export, endpoint, gateway behavior.
- `https://github.com/joshyorko/robocorp_adapters_custom` at `c56c70102423`: production-style SQLite, Redis, DocumentDB/MongoDB, Yorko Control Room adapters.

### Public Robocorp Runtime And Process Examples

- `https://github.com/robocorp/k8s-on-demand-runtimes` at `3969fc640768034011a712ae69a9d2bb082e0c71`: public Control Room on-demand runtime webhook shape, HMAC validation, Kubernetes Job provisioning, one-time runtime link token, worker env vars.
- `https://github.com/robocorp/azure-on-demand-runtimes` at `5ead74cf2851ca773348d56897709e58349294e3`: Azure Functions/Durable Functions lifecycle orchestration for ephemeral runtimes and same `start|stop|status` request family.
- `https://github.com/robocorp/example-worker-logs` at `8574600a9c5e721e4c531367b98894a877a93b56`: Workforce Agent log collection and Control Room artifact upload context.
- `https://github.com/robocorp/template-python-workitems` at `b7f25a819e8ccd3e620c741198e43c8145006d47`: modern Python producer/consumer work-item shape.
- `https://github.com/robocorp/python-producer-consumer-reporting` at `f7bf539`: producer/consumer/reporter flow, sentinel reporter item, Process API reporting.

Public Control Room-adjacent examples support client-contract inference, not unreleased backend implementation claims. Keep HMAC, runtime token, worker env var, process-step, and queue semantics labeled as public contract or inference from examples.

## Prior Python Library Audit Sources

See `python-library-audit.md` for the current cross-source Python library map, example gaps, source refresh commands, and repo scan notes.

Additional sources inspected for that audit:

- `https://github.com/Sema4AI/actions`
  - Research checkout: `/tmp/plugins-rcc-phase-review-20260523/sema4ai-actions`
  - Branch/commit inspected: `master` / `9d9479e`
  - Supports `sema4ai.actions`, `sema4ai.mcp`, `package.yaml` v2, data access query templates, `Request`, `Table`, `ActionError`, `SecretSpec`, and MCP tool annotation hints.

- `https://github.com/joshyorko/actions`
  - Research checkout: `/tmp/plugins-rcc-phase-review-20260523/joshyorko-actions-community`
  - Branch/commit inspected: `community` / `3bae23bb49fe`
  - Supports the community-only `workflow-producer-consumer` template, `actions-work-items` recipes, and Action Server RCC utility orientation.

- `https://github.com/joshyorko/rcc`
  - Research checkout: `/tmp/plugins-rcc-phase-review-20260523/joshyorko-rcc`
  - Branch/commit inspected: `main` / `59011b848ee1`
  - Supports current RCC docs for isolated Python automation packages, dependency export/freeze, `rcc task script`, endpoint overrides, uv-native mode, and holotree cache behavior.

- `https://github.com/robocorp/robocorp`
  - Research checkout: `/tmp/plugins-rcc-phase-review-20260523/robocorp`
  - Branch/commit inspected: `master` / `64cc9a3`
  - Supports `robocorp.tasks`, `robocorp.browser`, `robocorp.workitems`, `robocorp.vault`, `robocorp.storage`, and `robocorp.log` examples.

- `https://github.com/Sema4AI/gallery`
  - Research checkout: `/tmp/plugins-python-library-audit-20260501/sema4ai-gallery`
  - Branch/commit inspected: `main` / `d6afd61`
  - Supports real action package shapes, auth/model patterns, and `package.yaml` examples across prebuilt actions.

Org-level `gh repo list` scans were also run for `Sema4AI`, `robocorp`, and `joshyorko` to identify missed example repositories before updating the audit.

## Josh Repositories

- `https://github.com/joshyorko/plugins`
  - Branch/commit inspected: `main` / `d9c6289`
  - Supports RCC plugin/skill layout, generated runtime symlink views, marketplace metadata flow, and repository validation rules.

- `https://github.com/joshyorko/rcc.git`
  - Research checkout: `/tmp/plugins-rcc-research/rcc`
  - Branch/commit inspected: `main` / `59011b848ee1`
  - Supports RCC command names, `robot.yaml`/`conda.yaml` recipes, holotree commands, bundles, diagnostics, uv-native examples, and RCC remote client commands.

- `https://github.com/joshyorko/actions.git`
  - Research checkout: `/tmp/plugins-rcc-research/actions`
  - Branch/commit inspected: `community` / `3bae23bb49fe`
  - Supports Action Server community source build commands, `package.yaml` v2 examples, Sema4AI action/MCP docs, `actions-work-items`, workflow producer/consumer templates, and frontend community build notes.
  - ACTIONS container refresh, 2026-10-03: `community` / `8bdce09944c9e370917a8222243cd1a239ea7060`; current repository toolkit uses `developer/toolkit.yaml`, `Bootstrap`, and `InstallCommunity`. PyPI `actions-runtime` 1.0.2 and `actions-core` 1.0.1 are the container baseline, with MCP v2. See `../../action-server/references/container-deployment.md` for release metadata, local Docker/Compose examples, and the runnable starter.

- `https://github.com/joshyorko/robot-templates.git`
  - Research checkout: `/tmp/plugins-rcc-research/robot-templates`
  - Branch/commit inspected: `main` / `487cdfc`
  - Supports template names and patterns for minimal Python, browser, work items, Assistant AI, Action Server work items, uv-native, and maintenance robot workflows.

- `https://github.com/joshyorko/fetch-repos-bot.git`
  - Research checkout: `/tmp/rcc-public-examples/fetch-repos-bot`
  - Branch/commit inspected: `main` / `1531c178`
  - Supports full producer/consumer/reporter robot shape, role-specific adapter env files, Assistant task, sharded consumers, SQLite/Redis/DocumentDB/Yorko queue recipes, and operational recovery scripts.

- `https://github.com/joshyorko/fizzy-symphony.git`
  - Research checkout: `/tmp/rcc-public-examples/fizzy-symphony`
  - Branch/commit inspected: `main` / `6685376e`
  - Supports RCC diagnostic dev task patterns such as `Doctor`, work item env printing, SQLite smoke runs, contract/parity robot tests, and hosted-smoke style validation.

- `https://github.com/joshyorko/robocorp_adapters_custom.git`
  - Research checkout: `/tmp/plugins-rcc-research/robocorp_adapters_custom`
  - Branch/commit inspected: `main` / `c56c70102423`
  - Supports custom adapter class names, env variables, SQLite/Redis/DocumentDB/Yorko Control Room behavior, Fizzy orchestration helpers, and adapter tests.

- `https://github.com/joshyorko/rccremote-docker.git`
  - Research checkout: `/tmp/plugins-rcc-research/rccremote-docker`
  - Branch/commit inspected: `self-hosted` / `b265fbc`
  - Supports RCC remote deployment/client orientation and `RCC_REMOTE_ORIGIN` usage.

- `https://github.com/joshyorko/actions-robot-boostrapper.git`
  - Research checkout: `/tmp/rcc-public-examples/actions-robot-boostrapper`
  - Branch/commit inspected: `main` / `2769fb7a`
  - Supports Action Server packages that wrap `action-server` and `rcc` subprocess operations.

- `https://github.com/joshyorko/home-lab-actions.git`
  - Research checkout: `/tmp/rcc-public-examples/home-lab-actions`
  - Branch/commit inspected: `main` / `88d0786d`
  - Supports typed response models, Kubernetes client actions, and `@action(is_consequential=False)` examples.

- `https://github.com/joshyorko/linkedin-easy-apply.git`
  - Research checkout: `/tmp/rcc-public-examples/linkedin-easy-apply`
  - Branch/commit inspected: `main` / `1c620080`
  - Supports modern `package.yaml` v2 fields: `external-endpoints`, `post-install`, `dev-dependencies`, multi-line `dev-tasks`, database/browser dependencies, and packaging excludes.

- `https://github.com/joshyorko/yo-dawg.git`
  - Research checkout: `/tmp/rcc-public-examples/yo-dawg`
  - Branch/commit inspected: `main` / `fdaf7422`
  - Supports browser/action packages with `ActionError`, `Response`, dotenv/env development handling, and packaging excludes.

- `https://github.com/joshyorko/robocorp-action-server041.git`
  - Research checkout: `/tmp/plugins-rcc-research/robocorp-action-server041`
  - Branch/commit inspected: `main` / `2c860cc`
  - Optional probe result: available during this run.
  - Supports historical Robocorp/Action Server 0.4.1 source orientation only; do not use it for current-version claims.

- `https://github.com/joshyorko/room-of-requirement.git`
  - Research checkout: `/tmp/plugins-room-of-requirement`
  - Branch/commit inspected: `main` / `a7e00e632865e0af434c78b7da809f2c07420fe7`
  - Supports RCC maintenance robot structure, scheduled GitHub Actions pattern, pinned RCC install, `ROBOCORP_HOME` cache key, telemetry disable, no-cache commit guard, allowlist strategy, and maintenance report artifact behavior.

- `https://github.com/joshyorko/homebrew-tools.git`
  - Research checkout: `/tmp/rcc-public-examples/homebrew-tools`
  - Branch/commit inspected: `main` / `f3d5a44`
  - Supports maintenance robot reuse in a real repository and Josh Homebrew tap context for Linux-friendly RCC/Action Server installation.

- `https://github.com/joshyorko/dudleys-second-bedroom.git`
  - Branch/commit inspected: `main` / `e06ec20`
  - Supports Bluefin/Homebrew-oriented install context for RCC and Action Server on Josh's Linux workstation.

- `https://github.com/joshyorko/dsb-common.git`
  - Branch/commit inspected: `main` / `4f6eeeb`
  - Supports shared Bluefin/Homebrew helper context for repeatable workstation CLI setup.

- `https://github.com/joshyorko/hermetic_coding_eniveronments_dags.git`
  - Branch/commit inspected: `main` / `5a82aef`
  - Supports architectural research for RCC inside Dagger/container execution, `ROBOCORP_HOME` cache volumes, `rccremote` sidecars, preflight network builds, and no-network run phases. Treat as design evidence, not canonical RCC docs.

- `https://github.com/joshyorko/rcc-selfextracting-assistant.git`
  - Branch/commit inspected: `main` / `9089c01`
  - Supports offline/air-gapped delivery patterns: bundled `rcc`, local `.rcc_home`/Holotree assets, single-file launchers, and GitHub Actions packaging guidance.

- `https://github.com/joshyorko/04-python-assistant-ai.git`
  - Branch/commit inspected: `main` / `136aa1e`
  - Supports Assistant UI examples with `rpaframework-assistant`, `robocorp.tasks`, key validation tasks, and AI/HITL robot shape.

- `https://github.com/joshyorko/order-bot.git`
  - Branch/commit inspected: `main` / `0b0ef5d`
  - Supports older robot freeze-file ordering and Assistant/browser dependency examples.

- `https://github.com/joshyorko/cook-with-gas-rpa-challenge.git`
  - Branch/commit inspected: `main` / `09efd11`
  - Supports browser/Excel RPA examples and Prefect orchestration that shells out to `rcc run -t ...`.

- `https://github.com/joshyorko/prefect-setup.git`
  - Branch/commit inspected: `main` / `e591f19`
  - Supports containerized RCC examples that install Playwright/RCC, copy robot files, and prebuild environments with `rcc holotree vars`.

- `https://github.com/joshyorko/context-eng-copilot.git`
  - Branch/commit inspected: `main` / `d1d44df`
  - Supports Action Server as LangChain/LangGraph tools via `ActionServerToolkit(...).get_tools()` and `ToolNode`.

## Local-Only Josh Repositories

- `bps-rpa-cx-qa-bot-main`
  - Local path inspected: `/var/home/kdlocpanda/Projects/plugins/bps-rpa-cx-qa-bot-main`
  - Inspected date: 2026-05-14
  - Supports production DocDB/MongoDB RPA patterns: run-scoped queue ladder, `robocorp_adapters_custom._docdb.DocumentDBAdapter`, `RunDocDBHelper`, `DOCDB_HELPER_ARGS_JSON`, per-job secret loading through RCC, dynamic worker matrix from DocDB counts, retry/outbox/replay, artifact and screenshot storage, failure categories, timing payloads, and workflow contract tests.

- `git@github.com:yorko-io/control-room.git`
  - Local branch/commit inspected: `main` / `57c29f0`
  - Supports private Control Room parity notes, robot test structure, Helm holotree init context, and custom adapter env patterns.

- `git@github.com:yorko-io/assistant.git`
  - Local branch/commit inspected: `main` / `3b9d509`
  - Supports Electron-hosted RCC usage, bundled RCC binary versioning, and UI exposure of run/holotree/tasks operations.

## Upstream Dependency / Interface History

- `https://github.com/robocorp/rcc`
  - Branch/commit inspected: `master` / `f70394b`
  - Supports upstream RCC docs, command behavior orientation, holotree/cache terminology, `robot.yaml` template history, dependency freeze flow, diagnostics, and troubleshooting commands. The current checkout is docs-focused; use Josh's `joshyorko/rcc` fork for source-tree internals and current behavior assumptions in this stack.

- `https://github.com/Sema4AI/actions`
  - Branch/commit inspected: `master` / `9d9479e`
  - Supports current Action Server 3.2.0, `package.yaml` v2, dev tasks, external endpoints, OAuth2, `SecretSpec`, MCP endpoint behavior, `Response[T]`, and deployment commands when the task explicitly targets those interfaces.

- `https://github.com/robocorp/robocorp`
  - Branch/commit inspected: `master` / `64cc9a3`
  - Supports literal `robocorp.tasks`, `robocorp.workitems`, and `robocorp.browser` package behavior.

- `https://github.com/robocorp/rpaframework`
  - Branch/commit inspected: `master` / `cc26f1a94505`
  - Supports legacy Robot Framework/RPA work item env names, `RPA.Robocorp.WorkItems`, Robot Framework browser usage, and Assistant package context.

- `https://github.com/robocorp/template-python`
  - Branch/commit inspected: `master` / `294d020`
  - Supports historical minimal modern Python `robot.yaml` project structure.

- `https://github.com/robocorp/template-python-browser`
  - Branch/commit inspected: `master` / `f33eb62`
  - Supports historical browser `robot.yaml` structure with `robocorp.browser`.

- `https://github.com/robocorp/template-python-workitems`
  - Branch/commit inspected: `master` / `fb0942c`
  - Supports historical Python work item producer/consumer local dev env files.

- `https://github.com/robocorp/example-advanced-python-template`
  - Branch/commit inspected: `main` / `b17d743`
  - Supports historical advanced producer/consumer/reporter Python flow and CI examples.

- `https://github.com/robocorp/template-producer-consumer`
  - Branch/commit inspected: `master` / `655360f`
  - Supports historical Robot Framework producer/consumer work item flow.

- `https://github.com/robocorp/template-extended-producer-consumer`
  - Branch/commit inspected: `master` / `96df1e0`
  - Supports historical Robot Framework producer/consumer/reporter flow, `preRunScripts`, and local devdata.

- `https://github.com/robocorp/example-python-workitem-files`
  - Branch/commit inspected: `master` / `8e8ea40`
  - Supports work item attachment patterns.

## Optional Repository Probe

- No optional Josh repositories were private/unavailable during this run. Probe status is recorded in `/tmp/plugins-rcc-research/OPTIONAL-UNAVAILABLE.txt`.

## Official Docs Fetched

Fetched into `/tmp/plugins-rcc-research/official-docs/`.

- `https://raw.githubusercontent.com/Sema4AI/actions/master/action_server/docs/guides/00-startup-command-line.md`
  - Supports Action Server startup/import/start behavior.
- `https://raw.githubusercontent.com/Sema4AI/actions/master/action_server/docs/guides/01-package-yaml.md`
  - Supports `package.yaml` v2 structure.
- `https://raw.githubusercontent.com/Sema4AI/actions/master/action_server/docs/guides/07-secrets.md`
  - Supports Action Server/Sema4AI secret handling.
- `https://raw.githubusercontent.com/Sema4AI/actions/master/action_server/docs/guides/14-dev-tasks.md`
  - Supports package dev task examples.
- `https://raw.githubusercontent.com/Sema4AI/actions/master/actions/docs/api/sema4ai.actions.md`
  - Supports `@action`, `Response`, `Secret`, `OAuth2Secret`, and action runtime API usage.
- `https://raw.githubusercontent.com/Sema4AI/actions/master/mcp/docs/api/sema4ai.mcp.md`
  - Supports `@tool`, `@resource`, and `@prompt`.
- `https://raw.githubusercontent.com/robocorp/robocorp/master/tasks/README.md`
  - Supports `robocorp.tasks` usage and task runtime positioning.
- `https://raw.githubusercontent.com/robocorp/robocorp/master/workitems/README.md`
  - Supports classic `robocorp.workitems` usage.
- `https://raw.githubusercontent.com/robocorp/robocorp/master/browser/README.md`
  - Supports `robocorp.browser` package positioning.

The RPA Framework Assistant raw docs URL tried during the run returned 404. Assistant guidance therefore uses Josh template/repo evidence and PyPI package metadata, not a fetched Assistant docs page.

## PyPI Metadata Fetched

The versions below are PyPI JSON `info.version` values checked during the May 23, 2026 refresh. Use them for package availability/version context; they are not automatic template pin recommendations.

- `actions-work-items`: `0.2.4`
- `black`: `26.3.1`
- `fastapi`: `0.136.1`
- `httpx`: `0.28.1`
- `joblib`: `1.5.3`
- `openpyxl`: `3.1.5`
- `pydantic`: `2.13.3`
- `pytest`: `9.0.3`
- `pytest-asyncio`: `1.3.0`
- `python-multipart`: `0.0.27`
- `requests`: `2.33.1`
- `robocorp`: `3.1.1`
- `robocorp-adapters-custom`: `0.1.6`
- `robocorp-browser`: `2.4.0`
- `robocorp-log`: `3.1.2`
- `robocorp-storage`: `1.1.0`
- `robocorp-tasks`: `4.1.1`
- `robocorp-truststore`: `0.9.1`
- `robocorp-vault`: `1.4.0`
- `robocorp-workitems`: `1.5.0`
- `robotframework`: `7.4.2`
- `robotframework-browser`: `19.14.2`
- `rpaframework`: `32.0.0`
- `rpaframework-assistant`: `6.0.0`
- `ruff`: `0.15.12`
- `sema4ai-action-server`: `3.2.0`
- `sema4ai-actions`: `1.6.6`
- `sema4ai-mcp`: `0.0.3`
- `uv`: `0.11.8`
- `uvicorn`: `0.46.0`

## Package provider guidance refresh

For portable uv pins and inheritance, use [RCC v18.20.1](https://github.com/joshyorko/rcc/blob/v18.20.1/docs/package-providers.md) and its `conda/provider_schema.go`.

Earlier provider contracts were inspected at RCC v18.20.0, `734a6ed24b603ab1c32ee9246e17f04686216f31`, rather than inferred from older uv-native examples or the PyPI metadata snapshot above. See the [package-provider reference](../../rcc-core/references/package-providers.md#sources-and-evaluation) for exact files, qualification limits and synthetic evaluation rubrics. The historical Rattler+pip quickstart retains its separate Linux runtime receipt. The 2026-12-02 follow-up verified schema-v1 robot list normalization, independent installer choices and task/tool pins against that release, cold/warm Linux amd64 tasks for Rattler+uv and uv-runtime+uv, and the released Actions Runtime 1.2.0 mapping package build plus shipped compiler/rewrite/RCC input admission. Managed compiler metadata restrictions and unrun platforms/combinations remain explicit in the provider reference; no full managed deployment is claimed.
