# Source/Version Pin Matrix & Scoped Capability Qualification Matrix

This document records the authoritative version pins, upstream commit/release provenance, SHA-256 digests, and current qualification gates for the `rcc` plugin's bundled Actions & Robot Bootstrapper (`plugins/rcc/bootstrapper/`). The default Runtime version and artifact digests are authored once in [`runtime-manifest.json`](../bootstrapper/src/rcc_bootstrapper/runtime-manifest.json) and consumed by installer, discovery, doctor, service resolution, and scaffolding.

> [!IMPORTANT]
> **Reporting Integrity Rule**: Upstream release qualification (in `joshyorko/actions` and `joshyorko/rcc`) is strictly separated from `joshyorko/plugins` verification evidence. Any capability or platform that has not yet been executed and backed by a retained receipt in this branch is marked **`PENDING`** or **`NOT QUALIFIED`**.

---

## 1. Source & Version Pin Matrix

### 1.1 Upstream Repositories & Commits

| Component | Upstream Repository | Tag / Release | Exact Commit SHA | Upstream CI / Release Run ID | Role in `plugins/rcc` |
| --- | --- | --- | --- | --- | --- |
| **Bootstrapper Legacy Provenance** | `joshyorko/actions-robot-boostrapper` | `main` (retired upstream) | `2769fb7a939af7db6111428dd27153a1a15e4c53` | N/A | Audited 36-action legacy baseline migrated into `plugins/rcc/bootstrapper/` (Apache-2.0). |
| **Actions Runtime (Target Pin)** | `joshyorko/actions` | `actions-runtime-1.4.0` | `94e9831c63b12464c6cf1443a0f81a1f487f1663` | `50507919645` | Default runtime hosting `/mcp`, OpenAPI `/api/actions`, and supported native Runtime APIs. |
| **Actions Runtime (Baseline Comparison)** | `joshyorko/actions` | `actions-runtime-1.1.0` | `ced70e0879f93054f8a56a067b584c4c31fc3cb3` | `43292401637` | Baseline release for `1.1.0` → `1.1.1` comparison (`#107` / `#108` / `#109`). |
| **Actions Core Library** | `joshyorko/actions` (`actions-core` PyPI) | `1.1.2` | `23fd69ae49c8aa5cc40988d333de663acf434e2f` | `actions-core-1.1.2` | Decorators (`@action`, `@tool`, `@resource`, `@prompt`), `Response`, `ActionError`, `Secret`. |
| **Actions Work Items Library** | `joshyorko/actions` (`actions-work-items` PyPI) | `0.6.1` | `94e9831c63b12464c6cf1443a0f81a1f487f1663` | `50507858953` | Producer/consumer work-item queues (`inputs`, `outputs`, `seed_input`, SQLite/File adapters, native recovery, `#391` DocumentDB orphan recovery fix, public `ClaimRejected`). |
| **Actions Robot Utils (Optional)** | `joshyorko/actions` (`actions-robot-utils` PyPI) | `0.1.0` | `5a5d28817e449421949dc4bf855a994693c860af` | `50515357442` | Optional robot helpers (`RobotLog`, `Redactor`, `ProgressTracker`, `runtime_logging`, optional `[work-items]` extra requiring `actions-work-items>=0.6.0,<0.7.0`). Not required by the bootstrapper or Runtime. |
| **RCC Embedded in Actions Runtime 1.2.x–1.4.x** | `joshyorko/rcc` | `v18.20.0` | `734a6ed24b603ab1c32ee9246e17f04686216f31` | Official release `v18.20.0` | Pinned inside `actions/server/_download_rcc.py` (`RCC_VERSION = "18.20.0"`) for Action package holotree builds (`ACTIONS_HOME` / `ROBOTS_HOME`). |
| **RCC Standalone CLI (Host Installed)** | `joshyorko/rcc` | `v18.19.11` | `f8ef6ff4f73a90ca303a4bb113bc406d3c74a448` | Official release `v18.19.11` | Standalone `rcc` CLI used for direct robot holotree & task execution (`ROBOCORP_HOME`). |

### 1.2 Standalone Binary & Release Asset SHA-256 Digests (Fail-Closed Allowlist)

These bundled checksums support offline verification. [Native tool upgrades](dogfood-and-upgrade-guide.md#native-tool-upgrades) explains how external releases are verified. Only the listed test results establish qualification.

| Artifact | Version | Platform | Size (Bytes) | SHA-256 Digest | Upstream Status vs Plugin Evidence |
| --- | --- | --- | ---: | --- | --- |
| `actions-runtime-1.4.0-linux64` | `1.4.0` | Linux x86-64 | `133,558,106` | `ef3fb67ba13403143860137e3af8ae14bb85d32f0f07bc6d7b5a9e0b9ee8eea2` | Upstream release verified; downloaded and verified locally on Linux x86-64 |
| `actions-runtime-1.4.0-linuxarm64` | `1.4.0` | Linux ARM64 | `149,715,030` | `1ac9a0c4675ad594f82836b5c3da60e7562c2d445112fa392778c6a0da9af875` | Upstream release verified; **`NOT QUALIFIED`** in `plugins/rcc` installer (no RCC `v18.19.11` ARM64 asset) |
| `actions-runtime-1.4.0-windows64.exe` | `1.4.0` | Windows AMD64 | `102,827,520` | `c59b81349e0acaa16e8f9acbcf51f65c9b7789cbf2bcf71cee63bebde84aaba6` | Upstream release verified; Windows plugin CI qualification pending |
| `actions-runtime-1.4.0-sha256.txt` | `1.4.0` | Manifest | `297` | `0a8b1a84f231f298698ee6ab2b21702247cfe2e93d5eed238079cc6fb59885b1` | Upstream manifest digest verified |
| `actions-runtime-1.3.0-linux64` | `1.3.0` | Linux x86-64 | `136,986,458` | `30068aa0f04614066f57b523a1fe34ad78cb3c41be73e2461ae47a8a6044d0d3` | Prior release allowlisted |
| `actions-runtime-1.3.0-windows64.exe` | `1.3.0` | Windows AMD64 | `102,663,168` | `523f44bd5019f6cb7f3559babaa269d2a6165f7d19022b467a9cc6160de46542` | Prior release allowlisted |
| `actions-runtime-1.1.1-linux64` | `1.1.1` | Linux x86-64 | `104,464,218` | `8c27fbed198aef16c98cdc7a45230fbc4708b06dff1c3523aeddfcdf7840efd0` | Verified on local Linux host (`/home/linuxbrew/.linuxbrew/bin/action-server`) |
| `actions-runtime-1.1.1-windows64.exe` | `1.1.1` | Windows AMD64 | `71,853,568` | `0388d7f2e4080ba5c3a800bb556f8f01a65aa4834f3698eceb240888288fd8d2` | Published upstream; Windows plugin CI execution `PENDING` |
| `actions-runtime-1.1.1-macos-arm64` | `1.1.1` | macOS arm64 | `77,582,306` | `6710985b3abf1b87b8719af8dad66d5b63f434a41de0f3eb355cd576fc570e91` | Published upstream; **`NOT QUALIFIED`** in `plugins/rcc` |
| `actions-runtime-1.1.1-sha256.txt` | `1.1.1` | Manifest | `289` | `3683f654217b4a9868c1581d13025af2a93093ccbcc87ca6b97c35a55dfef48b` | Upstream manifest digest verified |
| `actions-runtime-1.1.0-linux64` | `1.1.0` | Linux x86-64 | `104,209,586` | `e163684dc296f632a177e95d4f355ac6d4f2299c62aab53789f43a642f41c0f1` | Upstream digest recorded; baseline comparison `PENDING` |
| `actions-runtime-1.1.0-windows64.exe` | `1.1.0` | Windows AMD64 | `71,695,872` | `44507e8dcd82fb367c616c699957611096bc05ff2ae5e0f41a11b98a98332098` | Upstream digest recorded; **`NOT QUALIFIED`** in `plugins/rcc` |
| `rcc-linux64` (`v18.19.8`) | `18.19.8` | Linux x86-64 | `26,337,280` | `ea8dc96e66d7a81536b03a344b4eaf44bbd94122585954e70290bd466f5de4b6` | Embedded by `action-server` `1.1.x` |
| `rcc-windows64.exe` (`v18.19.8`) | `18.19.8` | Windows AMD64 | `27,481,088` | `f5e868af05382731f6675d98ed6ead7c7e95b250466bc5fee054b41817280a89` | Embedded by `action-server` `1.1.x`; Windows CI `PENDING` |
| `rcc-macosarm64` (`v18.19.8`) | `18.19.8` | macOS arm64 | `26,331,890` | `bf11dcee5a1e009a3f5b456bc8a24eb8f3f5d064eb7962c5e90956f13d4dfcba` | Published upstream; **`NOT QUALIFIED`** in `plugins/rcc` |
| `rcc-linux64` (`v18.19.11`) | `18.19.11` | Linux x86-64 | `26,349,568` | `4d68609044d3a39a1728d571d54c77a6174215adb40eb9acd69ce5ad34a6db1f` | Verified on local Linux host (`/home/linuxbrew/.linuxbrew/bin/rcc`) |
| `rcc-windows64.exe` (`v18.19.11`) | `18.19.11` | Windows AMD64 | `27,492,352` | `58f43a3b3c54032740f224cb4a8bbf68c47c865cf2652084fb139b8ecc01cfd0` | Published upstream; Windows plugin CI execution `PENDING` |

### 1.3 RCC Bootstrapper Release Package

| Release Asset | Version | Source | SHA-256 Digest | Status |
| --- | --- | --- | --- | --- |
| `rcc-actions-bootstrapper-0.6.3.zip` | `0.6.3` | Generated from `plugins/rcc/bootstrapper/` with Actions Runtime `1.4.0` | `f39451816781b8bdbdb3710a0bf855f8fa2e3dd348174ddacd98b662c501f23f` | Reproduced locally with standard zlib (Python 3.11 and 3.12 byte-identical); the `v0.6.3` release workflow verifies the published archive against this installer pin. Hosted publication pending. |

### 1.4 PyPI Package & Wheel SHA-256 Digests

| Package | Version | Distribution Filename | SHA-256 Digest |
| --- | --- | --- | --- |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0-cp312-cp312-manylinux_2_5_x86_64.manylinux1_x86_64.manylinux_2_17_x86_64.manylinux2014_x86_64.whl` | `c9322d5654978f1c8e0f4c87aa7877df4f5097e4e5d3da503d6c6f8aa1ccae13` |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0-cp313-cp313-manylinux_2_5_x86_64.manylinux1_x86_64.manylinux_2_17_x86_64.manylinux2014_x86_64.whl` | `31ee7562e92bd5e280cfc2ed60a2791304e2dc569abaf13970d759b68e030d02` |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0-cp312-cp312-manylinux_2_17_aarch64.manylinux2014_aarch64.whl` | `596c899efabc5192760fa33db2aa1dc01408feba728f6592db987b0f1f5cad67` |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0-cp313-cp313-manylinux_2_17_aarch64.manylinux2014_aarch64.whl` | `30f8333d8083fa9ed232e5dda9d2445919086400c14ecf849b78f7ae2c905bb4` |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0-cp312-cp312-win_amd64.whl` | `3652ce7ee3945859bba053bc1ce2602396696f0cfaa656ab6c7102262f38192b` |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0-cp313-cp313-win_amd64.whl` | `2069987556e391b29e278f146e5167ad660795b483d4d81e1f77e859468a8904` |
| `actions-runtime` | `1.4.0` | `actions_runtime-1.4.0.tar.gz` | `efb73abf36fa0ef1a37a660c25aa642ac2cac4f2bd3ea53134eb5f04d6091ab9` |
| `actions-core` | `1.1.2` | `actions_core-1.1.2-py3-none-any.whl` | `df358f853683006a78de33119d61225913cddea95ff5bfb426b7baed6e93bffa` |
| `actions-core` | `1.1.2` | `actions_core-1.1.2.tar.gz` | `79e0ba44a593b960e76bfb33fbecd4aede7062d21908a5db0c7a6661566fa84f` |
| `actions-work-items` | `0.6.1` | `actions_work_items-0.6.1-py3-none-any.whl` | `8cf1bfa0358ec370aad2041077aa7ef9b009925f9d5e99a5866329782ad313a9` |
| `actions-work-items` | `0.6.1` | `actions_work_items-0.6.1.tar.gz` | `d03552f47c528d4a129fe814f7c1b18a740ef48627fe60c690dc2c3ddbeeb480` |
| `actions-robot-utils` | `0.1.0` | `actions_robot_utils-0.1.0-py3-none-any.whl` | `69d4312f06583e33d66563ed27bc2c9997a86519e6e2918a71d155b79bbd8447` |
| `actions-robot-utils` | `0.1.0` | `actions_robot_utils-0.1.0.tar.gz` | `3b1a07e496eae71f036425a41f4822d17b804ddddf035cb4c53933b6fbf8233f` |
| `actions-runtime` | `1.1.1` | `actions_runtime-1.1.1-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl` | `9e6dbe3508437de8eb6c0996523af3fc3e86b832833b55735c1eb0601d2bec16` |
| `actions-runtime` | `1.1.1` | `actions_runtime-1.1.1-cp313-cp313-manylinux_2_17_x86_64.manylinux2014_x86_64.whl` | `b1561427be68b1bade7646c0a0aa952807b21061b4d831a0819e3e8671a3db6b` |
| `actions-runtime` | `1.1.1` | `actions_runtime-1.1.1-cp312-cp312-win_amd64.whl` | `42f0c3392241d3beb7e1b2db680d11fe3a998624d2d493f3ee6f38c67305ea12` |
| `actions-runtime` | `1.1.1` | `actions_runtime-1.1.1-cp313-cp313-win_amd64.whl` | `f1bf66b6174461d853ede307367b91c182484d88de9cb92e44f028cba7c955b9` |
| `actions-runtime` | `1.1.1` | `actions_runtime-1.1.1.tar.gz` | `b73e3bebba1d446754acc41e6c1e716fdcaff6246a12412eaced661f579dc7ec` |
| `actions-core` | `1.1.0` | `actions_core-1.1.0-py3-none-any.whl` | `38bd11c756cc60d0c028094d6e7f5f3859d724114e2abd48e54f0951e2a3dac6` |
| `actions-core` | `1.1.0` | `actions_core-1.1.0.tar.gz` | `135bef2b94a45e25b1adff9358dc2082364afc12617e35efc33e78f32d461554` |
| `actions-work-items` | `0.5.0` | `actions_work_items-0.5.0-py3-none-any.whl` | `0aaea32c8e3b9f25a1de40083909d684418e8b4288fd504383233f53b95dcbb4` |
| `actions-work-items` | `0.5.0` | `actions_work_items-0.5.0.tar.gz` | `957366932bfc9adef1808b95a84d3cf0c3a1ba68e1db3ba5c77f9d34ceb983f9` |

Note: [`actions-robot-utils==0.1.0`](https://pypi.org/project/actions-robot-utils/0.1.0/) (tag [`actions-robot-utils-0.1.0`](https://github.com/joshyorko/actions/tree/actions-robot-utils-0.1.0), run [`50515357442`](https://github.com/joshyorko/actions/actions/runs/50515357442)) is published on PyPI as an optional package (`robocorp-log>=3.1.7,<4`, optional `[work-items]` extra requiring `actions-work-items>=0.6.0,<0.7.0`, verified locally with `actions-work-items==0.6.1`). It is not required by the bootstrapper or Actions Runtime.

### 1.5 Work Items recovery release

Use these published versions when qualifying the opt-in recovery flow described by [$rcc-workitems](../skills/rcc-workitems/SKILL.md). The tables above record the bootstrapper's own release qualification.

| Component | Published package and tag | Source and release evidence |
| --- | --- | --- |
| Standalone SDK | [`actions-work-items==0.6.1`](https://pypi.org/pypi/actions-work-items/0.6.1/), tag [`actions-work-items-0.6.1`](https://github.com/joshyorko/actions/tree/actions-work-items-0.6.1) | Commit `94e9831c63b12464c6cf1443a0f81a1f487f1663` (PR `#395`, fixing `#391` ordinary DocumentDB orphan recovery IDs, hardening explicit SQLite reconciliation, and exporting public `ClaimRejected`). [Tagged verify and publish jobs](https://github.com/joshyorko/actions/actions/runs/50507858953) passed. PyPI wheel `actions_work_items-0.6.1-py3-none-any.whl` SHA-256 `8cf1bfa0358ec370aad2041077aa7ef9b009925f9d5e99a5866329782ad313a9`. |
| Managed Runtime | [`actions-runtime==1.4.0`](https://pypi.org/pypi/actions-runtime/1.4.0/), tag [`actions-runtime-1.4.0`](https://github.com/joshyorko/actions/releases/tag/actions-runtime-1.4.0) | Same source commit (`94e9831c63b12464c6cf1443a0f81a1f487f1663`, preparation run `50507919645`). Published dependency range is `actions-work-items>=0.6.1,<0.7.0` and `actions-core>=1.1.2,<2.0.0`. See the [managed compatibility checks](../skills/action-server/references/native-capabilities.md#work-items-recovery-compatibility). |

Verify the installed wheel and exercise recovery with the [synthetic validation recipe](../skills/rcc-workitems/references/recovery-validation.md). The tagged service and Floci receipts match the PyPI wheel digest. Service CI passed 33 checks across SQLite, PostgreSQL, MongoDB replica set, and Redis. Floci provisioned standalone MongoDB and recorded `PROVISIONED_RECOVERY_UNSUPPORTED`. Qualify native AWS DocumentDB and any deployed managed Runtime independently.

---

## 2. Scoped Capability & Qualification Matrix (Updated Only After Actual Receipts)

We distinguish four evidence levels and never conflate them:

1. **`ACTUAL-NATIVE-RUNTIME`**: Driven through the real `action-server` (`1.1.1`) binary over `/mcp` (`initialize` → `notifications/initialized` → `tools/list` → `resources/list` → `prompts/list` → `tools/call`) with retained output receipt.
2. **`ACTUAL-SOURCE-UNIT`**: Executed in local pytest against `plugins/rcc/bootstrapper` source with real filesystem/process isolation.
3. **`ACTUAL-INSTALLED-CLIENT`**: Executed through the installed Codex CLI MCP client using an environment-backed Bearer token.
4. **`ACTUAL-INSTALLED-PACKAGE`**: Installed through `install_bootstrapper.py` from checksum-verified package and native artifacts, then launched from the extracted package without site packages or the source tree.
5. **`PENDING`**: Implementation in progress or awaiting CI / independent reviewer run; **not yet qualified**.
6. **`NOT QUALIFIED`**: Unsupported or unexecuted in this environment (e.g., zero-touch plugin auth, Windows native Canvas storage, macOS plugin runtime, ChatGPT Mode E1 public tunnel, `celld`).

| Capability / Surface | Linux x86-64 (This Branch) | Windows AMD64 | macOS arm64 | Evidence Level & Notes |
| --- | --- | --- | --- | --- |
| **Plugin Manifests (opt-in MCP; no always-on `mcp.json`/`.mcp.json`)** | `ACTUAL-SOURCE-UNIT` (`bin/check` + `test_rcc_distribution.py` passed) | `PENDING` (Windows CI) | `NOT QUALIFIED` | Verified locally on Linux via `bin/check` and `tests/test_rcc_distribution.py`; plugin install does not auto-register an unauthenticated loopback MCP URL. |
| **Bootstrapper Core Unit & Security Regression Suite (`test_bootstrapper_unit.py`)** | `ACTUAL-SOURCE-UNIT` | `PENDING` (Windows CI) | `NOT QUALIFIED` | Covers approved/trusted roots, traversal/symlink, overwrite, secret redaction, fail-closed generator/binary checks, timeout, active cancellation, stale run/runtime metadata, occupied ports, caller HOME preservation, foreground `serve`, and Linux `systemd --user` service generation/install/uninstall. |
| **Packaging/Installer Security Regression Suite (`test_bootstrapper_packaging.py`)** | `ACTUAL-SOURCE-UNIT` (13/13 passed) | `PENDING` (Windows CI) | `NOT QUALIFIED` | Covers stdlib-only setup, checksum/download retry and Windows-style rename semantics, ZIP path/content validation, symlink rejection, idempotency, and pinned binary priority. |
| **Runtime Launcher Lifecycle (`bootstrapper_runtime.py`: fail-closed SHA-256, occupied-port, stale-PID, SQLite backup)** | `ACTUAL-NATIVE-RUNTIME` (pinned authenticated and keyless startup, owned stop and SQLite backup) + `ACTUAL-SOURCE-UNIT` (stale metadata, occupied-port and bind-policy fixtures) | `PENDING` (Windows CI) | `NOT QUALIFIED` | Binary digests are checked before Runtime spawn; unauthenticated non-loopback binds and unrelated listeners fail closed before launch. |
| **Packaged installer, extracted tree verification, and source-free launcher** | `ACTUAL-INSTALLED-PACKAGE` (0.6.3 local Linux dogfood with Runtime `1.4.0` passed; release CI rechecks published asset) | `PENDING` (native Windows CI) | `NOT QUALIFIED` | Linux installed the generated `0.6.3` ZIP plus pinned Runtime `1.4.0` and RCC `18.19.11` assets in a fresh home, verified the extracted tree and `python -S` launcher, then exercised keyed and keyless `/mcp` discovery, Action/Work Items, Robot, and failure/retry paths. The published `v0.6.3` archive check runs immediately after release upload; Windows runs in PR CI. |
| **Actions Runtime `1.1.1` `/mcp` Discovery & Tool Invocation (`dogfood_bootstrapper.py`)** | `ACTUAL-NATIVE-RUNTIME` ([keyed receipt](file:///home/kdlocpanda/plugins/plugins/rcc/docs/dogfood-receipt-linux-1.1.1.json), [keyless receipt](file:///home/kdlocpanda/plugins/plugins/rcc/docs/dogfood-receipt-linux-1.1.1-keyless.json)) | `PENDING` (Windows CI) | `NOT QUALIFIED` | Keyed Runtime rejects missing Bearer auth and exposes 15 tools; keyless loopback completes handshake and discovers 8 bootstrapper tools without an Authorization header. Both packaged runs use the pinned Runtime 1.1.1 and RCC 18.19.11 binaries. |
| **Golden Path: Action (`workflow-producer-consumer`) + Robot (`01-python`) Preview → Scaffold → Validate → Run → Failure/Retry** | `ACTUAL-NATIVE-RUNTIME` ([keyed receipt](file:///home/kdlocpanda/plugins/plugins/rcc/docs/dogfood-receipt-linux-1.1.1.json), [keyless receipt](file:///home/kdlocpanda/plugins/plugins/rcc/docs/dogfood-receipt-linux-1.1.1-keyless.json)) | `PENDING` (Windows CI) | `NOT QUALIFIED` | Keyed mode proves Action and Robot golden paths, work-item producer/consumer SQLite queue (`seeded=2`, `done=2`), overwrite refusal, secret redaction and failure/retry. Keyless mode separately proves Action plan/scaffold/validate/run on loopback. |
| **Runtime authentication and executable trust boundaries** | `ACTUAL-NATIVE-RUNTIME` (unauthenticated startup refused; keyed `/mcp` rejects missing Bearer; execution requires configured trusted root and explicit run confirmation) | `PENDING` | `NOT QUALIFIED` | Workspace write approval does not imply executable trust; caller-provided `trust_project=true` cannot add server-owned trusted roots. |
| **Installed Codex CLI client with Bearer token environment** | `ACTUAL-INSTALLED-CLIENT` (Codex CLI 0.169.0; temporary config override; `bootstrapper_plan` returned 3 files, no writes) | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | The client performed its MCP handshake and harmless tool call using `bearer_token_env_var`; this does not qualify automatic plugin attachment. |
| **Zero-touch MCP authentication from portable/Codex plugin manifests** | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Requires host-specific secret injection; manifests do not embed credentials. |
| **Native Action Canvas resource and tool discovery** | `ACTUAL-NATIVE-RUNTIME` (keyed mode discovers Canvas tools and reads `ui://action-canvas/v1/canvas.html`; keyless mode does not expose Canvas) | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Canvas interactive workflows (`canvas_open`/create/apply) remain **NOT QUALIFIED**. Keyless bootstrapper qualification does not include the optional Canvas surface. |
| **Managed Work Items HTTP API** | `ACTUAL-NATIVE-RUNTIME` (keyed mode: unauthenticated schema route 401, authorized schema route 200; keyless route behavior untested); functional operations **`NOT QUALIFIED`** (`/capabilities` returned 422, zero operations) | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Receipt records keyed route reachability only, not successful managed Work Item operations; no keyless parity claim is made. |
| **Runtime `1.1.0` vs `1.1.1` Baseline/Candidate Comparison** | `PENDING` (only `1.1.1` binary installed on host; `1.1.0` digest pinned) | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Harness supports `--baseline-receipt`; live `1.1.0` binary execution not run on this host. |
| **Independent Reviewer Re-Verification** | `PENDING` (awaiting independent reviewer) | `PENDING` (awaiting CI / reviewer) | **`NOT QUALIFIED`** | This branch is published as a **Draft PR checkpoint** prior to independent review. |
| **Live Desktop GUI MCP Client Session (Codex / Claude Desktop UI)** | **`NOT QUALIFIED`** (headless CLI/protocol only) | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Headless `/mcp` streamable HTTP protocol is verified; interactive GUI client attachment is not run in headless automation. |
| **ChatGPT Developer Mode / Public Tunnel (Mode E1)** | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Public tunnels are prohibited in repo automation. |
| **`celld` / Cloud Control Plane Integration** | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | **`NOT QUALIFIED`** | Out of scope for local `plugins/rcc` bootstrapper. |
