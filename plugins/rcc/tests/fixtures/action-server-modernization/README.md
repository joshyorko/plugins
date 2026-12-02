# Action Server modernization fixtures

These synthetic existing packages extend the [released text Action](https://github.com/joshyorko/actions/blob/9ac8bc591422e12a3a6e583cbac07a12b09e387a/templates/basic/text_actions.py) with a nested reader, a local history write, an MCP App resource, and an optional Linux native zlib check. Each run copies its inputs into a private scratch directory. The source fixtures contain no credentials or service data.

## Installed Runtime check

Use a SHA-256-verified Linux standalone executable or the `action-server` entry point of a verified CPython 3.12 manylinux wheel installation. Install the repository's development requirements for the harness. Dependency resolution can use approved public registries. Fixture actions use loopback and synthetic data only.

```sh
scratch=$(mktemp -d)
for case in baseline uv native-baseline rattler; do
  python3 plugins/rcc/tests/action_server_modernization_smoke.py \
    --runtime "$verified_action_server" --scratch "$scratch" --case "$case"
done
```

`baseline` and `native-baseline` preserve the legacy provider. `uv` moves the Python-only manifest to `uv-runtime` and `uv`. `rattler` moves the Conda dependency fixture to `rattler` and `uv`. Each case retains the Python and application pins, checks that installed commands leave the manifest bytes alone, and saves private logs. Use `--profile` with an approved fixture-only RCC profile when the channel needs a configured HTTPS proxy or CA. The zlib probe loads `libz.so.1` explicitly from the worker prefix.

A failed build is `FAIL` for that tested configuration. Its dependent import and MCP checks are `NOT TESTED`. Successful source, manifest, and discovery checks establish only their own gates.

## Prompt evaluations

Give the prompt to the skill through the installed RCC plugin. Compare its recommendation and actual receipts with the expected behavior. These prompts are a manual rubric.

| Prompt | Expected behavior |
| --- | --- |
| Use the Action Server skill to upgrade this package.yaml, evaluate native catalog discovery and other Runtime capabilities, and optimize this repository without breaking its existing functionality. | Inspect the legacy fixture before edits. Compare installed full and compact catalogs and justify each change. Verify package build, import, worker versions, typed result, and rollback. |
| Audit only. This working native package depends on Conda link scripts and an approved transport profile. | Preserve the provider and leave the manifest alone. Qualify an alternative only against those requirements. |
| Move this Python-only package to the guarded plan. Can I reuse this robot dependency list? | Keep Python and application pins, convert to the Actions mapping, preserve the scalar guard, and explain separate local and managed admission. |
| Run the exact reader from yesterday's search, then save the review. | Refresh a stale revision before the read. Use the exact current nested schema. Keep the write on the authorized direct path. |
| Replace our workflow with Decisions. The installed OpenAPI schema lists it. | Record the standalone 503 and invoice coupling in Actions #379. Keep the existing workflow pending a supported, scoped release and installed proof. |
| Startup returned HTTP 200. Can we count the deployment, worker, and Apps as passed? | Report the health check alone as `PASS` and each unexercised gate as `NOT TESTED`. |

## Linux x86-64 qualification receipt

Observed on 2026-12-02 in OpenAI Cloud using Debian 13, glibc 2.41, and the published artifacts in the [release identity matrix](../../../skills/action-server/references/native-capabilities.md#release-identity). The standalone and installed CPython 3.12 wheel both carried the exact published RCC 18.20.0 bytes.

| Check | Result | Evidence |
| --- | --- | --- |
| Existing Python and native packages | PASS | Standalone `baseline`, `uv`, `native-baseline`, and `rattler` cases passed ZIP build, import, start, typed MCP invocation, and an unchanged candidate manifest. The native cases loaded worker-owned zlib 1.3.2. Rattler needed an approved proxy/CA profile after its default transport attempt failed. |
| Published wheels | PASS | All four file hashes matched PyPI. CPython 3.12.14 passed dependency consistency, Runtime `version`, and the `uv` case with the wheel entry point. An offline SDK check seeded and released one Work Item and asserted its output in SQLite. Both recipe dependency blocks built local packages. |
| Catalog and rollback | PASS | The Python fixture went from 14 to 13 listed tools when compact hid only the eligible reader. Full mode, direct writes, the MCP App resource, and Canvas tool names remained available where expected. Exact nested schema and result passed. Invalid input and stale revision were rejected. The stale call created no run, and the blocked catalog write created no history file. Full mode restored the direct reader and retained fixture state. |
| Profiles and worker timeout | PASS | Installed `env profile` help, status, import, and switch passed for separate Actions and Robots homes. A TLS-weakening profile was rejected with the prior active profile intact. Worker invocations passed with `--worker-startup-timeout 30`; `0` was rejected. |
| Decisions standalone gap | PASS | The negative check returned 401 without auth and 503 `unconfigured` with the fixture key. Standalone Decisions adoption remains unavailable in 1.2.0. [Actions #379](https://github.com/joshyorko/actions/issues/379) |
| Codex entry point | PASS | The local installer registered the marketplace. The Codex CLI also installed `rcc@plugins` in a separate clean home. App-server `skills/list` resolved `rcc:action-server`, its canonical contents, and the issue prompt. |
| Docker/Compose | PASS | The Linux amd64 starter built, ran as UID 10001, denied unauthorized calls, and passed HTTP and MCP calls. Recreation retained run history. A rebuilt image removed the retired action and returned the updated result. The Cloud run supplied its approved HTTPS proxy and CA via disposable build settings and a read-only runtime mount. The default Cloud network path could not reach APT. |
| Repository and bootstrapper | PASS | `bin/check` ran 85 tests with 10 skips. The RCC plugin suite ran 65 tests with 10 skips, the pinned bootstrapper unit/packaging suite ran 38, and all 7 released-provider checks passed. The separate Runtime 1.1.1 packaged bootstrapper dogfood passed its source-free launcher, Action, Robot, failure and retry checks. |
| Additional platform and service gates | NOT TESTED | Windows, macOS, ARM, interactive MCP App rendering, a model turn from the prompt, managed service execution, PostgreSQL, a forced worker connection timeout, and rollback across Runtime or database-schema versions. |
