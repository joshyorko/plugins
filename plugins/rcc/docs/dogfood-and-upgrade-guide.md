# Actions & Robot Bootstrapper: Operator Lifecycle, Dogfood & Upgrade Guide

This guide covers starting, inspecting, dogfooding, backing up, upgrading, and rolling back the `rcc` plugin's bundled Actions & Robot Bootstrapper MCP server (`plugins/rcc/bootstrapper/`).

For robot package-provider migrations, use the [provider decision tree](../skills/rcc-core/references/package-providers.md). This bootstrapper lifecycle guide does not establish Actions compiler/runtime admission for guarded plans or qualify new provider combinations. Preserve its existing application/tool pins independently; audit redundant installer dependencies only when intentionally changing the package provider, retaining actual runtime uses.

## 0. Install from the Plugin Release (stdlib Python only)

The release workflow builds a compressed Action package generated from `plugins/rcc/bootstrapper/` and attaches it as `rcc-actions-bootstrapper-0.6.4.zip` when `v0.6.4` is published. That release has not been published from this branch, so its live package URL is not available yet. After publication, install the package and pinned native tools on Linux x86-64 or Windows AMD64 with Python's standard library only:

```bash
python3 plugins/rcc/scripts/install_bootstrapper.py
```

On Windows PowerShell, run `py -3 plugins/rcc/scripts/install_bootstrapper.py`. Setup verifies SHA-256 pins before atomically publishing the package and binaries under the user's RCC Bootstrapper home. The extracted Action package is self-contained; setup does not import the repository source or require Pydantic. Runtime databases, the private Action Server caches, UV cache, and `ROBOCORP_HOME` live under the separate `state/` directory. Existing versioned installs are verified and reused on retry. Setup preserves the caller's `HOME` and `USERPROFILE`.

Before the release asset exists, build the package ZIP from canonical source with standard zlib (the CI Python 3.11 toolchain), then qualify the actual installer with pinned artifacts. zlib-ng generates different compressed bytes and is rejected by the builder; the installer never relaxes the ZIP checksum. Earlier retained receipts identify the previous zlib-ng transport digest.

```bash
uv run --no-project --python 3.11 python plugins/rcc/scripts/build_bootstrapper_package.py \
  --action-server /path/to/actions-runtime-1.4.0-linux64 \
  --output /tmp/rcc-actions-bootstrapper-0.6.4.zip
python3 plugins/rcc/scripts/dogfood_bootstrapper.py \
  --package-archive /tmp/rcc-actions-bootstrapper-0.6.4.zip \
  --output-receipt /tmp/rcc-bootstrapper-dogfood.json
```

`--package-archive` verifies the generated ZIP and downloads the pinned Runtime and RCC binaries over HTTPS. For a fully offline installer run, pass `--offline-artifact-dir` containing the ZIP plus exact platform-pinned binary filenames.

The default `start` and `serve` mode is keyless on literal loopback (`127.0.0.1` or `::1`). Add `--api-key <value>` or set `RCC_BOOTSTRAPPER_API_KEY` for authenticated mode. Without a key, hostnames, wildcard, LAN, and public binds are rejected before launch or service writes.

```bash
python3 plugins/rcc/scripts/bootstrapper_runtime.py start \
  --approved-root "$PWD/workspace"
```

Use `py -3 ...` in PowerShell. Add `--trusted-root` only for a directory whose code the operator has reviewed. The package and setup support Linux x86-64 and Windows AMD64; other platforms fail before setup writes or downloads anything. Windows execution remains **NOT QUALIFIED** until its native Action Server MCP path passes CI/live dogfood.

### Native tool upgrades

Setup always installs the exact managed pair for offline use. Selection is independent for each tool. Command-line overrides take precedence over environment variables, then the managed installation, PATH and common install locations. To track Homebrew upgrades even with managed tools installed, use stable links.

```sh
export RCC_BOOTSTRAPPER_RCC_BIN="$(command -v rcc)"
export RCC_BOOTSTRAPPER_ACTION_SERVER_BIN="$(command -v action-server)"
python3 plugins/rcc/scripts/bootstrapper_runtime.py doctor
```

Setup, Doctor, start, serve and service installation accept `--rcc-binary` and `--runtime-binary`. Setup reports the selections for that invocation. Keep the exports for later commands. Newly generated user units preserve explicit symlinks and verify their targets on every start. If an older unit hardcoded a removed Caskroom version, regenerate the unit with the stable links and reload the user manager once.

For an external binary outside the bundled pins, the bootstrapper checks GitHub release asset SHA-256 metadata over HTTPS for `joshyorko/rcc` or `joshyorko/actions`. The platform asset and stable release tag must match. Supported ranges are RCC 18.19.8 through 18.x and Actions Runtime 1.1.0 through 1.x. A version directory selects an exact tag lookup. Other paths use the latest 100 repository releases. Doctor reports the verified version and source without executing the binary.

A new process refreshes external metadata. If GitHub is unavailable, rate limited or lacks the digest, verification stops. Remove the overrides to use an installed managed pair offline, or select the exact bundled assets explicitly. A caller-supplied checksum only adds a constraint.

---

## 1. Quick Start (`http://127.0.0.1:8765/mcp`, Opt-In)

The `rcc` plugin intentionally does **not** auto-register `http://127.0.0.1:8765/mcp` in `mcp.json` or `.mcp.json` on plugin install: HTTP MCP endpoints never auto-start a local daemon and cannot safely embed a per-user API key in plugin manifests, so always-on registration would fail on unrelated sessions whenever the runtime is stopped.

Start the local Actions Runtime hosting the bootstrapper package on demand, then attach your MCP client explicitly:

```bash
# 1. Inspect local action-server + rcc binaries and SHA-256 digests
python3 plugins/rcc/scripts/bootstrapper_runtime.py doctor

# 2. Start the owned keyless loopback runtime with an approved workspace root
mkdir -p "$PWD/workspace/trusted"
python3 plugins/rcc/scripts/bootstrapper_runtime.py start \
  --approved-root "$PWD/workspace" \
  --trusted-root "$PWD/workspace/trusted"

# 3. Check live runtime & /mcp health
python3 plugins/rcc/scripts/bootstrapper_runtime.py status

# 4. Run a fast /mcp protocol smoke check (initialize, tools/list, resources/list, prompts/list)
python3 plugins/rcc/scripts/bootstrapper_runtime.py mcp-smoke

# 5. Stop the owned runtime cleanly
python3 plugins/rcc/scripts/bootstrapper_runtime.py stop
```

### Optional Linux `systemd --user` Service Helper

If you want the bootstrapper to start automatically in your Linux user session, install a `systemd --user` unit that runs `bootstrapper_runtime.py serve` in the foreground. The default install is keyless, writes no key-only environment file, and registers Codex without a bearer option:

```bash
# Preview the generated unit without writing files
python3 plugins/rcc/scripts/bootstrapper_runtime.py systemd-install \
  --approved-root "$PWD/workspace" \
  --print-only

# Install and optionally start the keyless loopback unit
python3 plugins/rcc/scripts/bootstrapper_runtime.py systemd-install \
  --approved-root "$PWD/workspace" \
  --enable

# Register the local endpoint in Codex
codex mcp add rcc-bootstrapper --url http://127.0.0.1:8765/mcp

# Keyed mode remains available; generate/rotate retains a private mode-0600 file
python3 plugins/rcc/scripts/bootstrapper_runtime.py systemd-install \
  --approved-root "$PWD/workspace" --generate-api-key --enable
codex mcp add rcc-bootstrapper --url http://127.0.0.1:8765/mcp \
  --bearer-token-env-var RCC_BOOTSTRAPPER_API_KEY

# Existing keyed services stay keyed on reinstall. Switch deliberately with --no-api-key;
# the old env file and secret are retained, and the unit masks the inherited key.
python3 plugins/rcc/scripts/bootstrapper_runtime.py systemd-install \
  --approved-root "$PWD/workspace" --no-api-key --enable
codex mcp add rcc-bootstrapper --url http://127.0.0.1:8765/mcp

# Remove the unit later without touching datadir SQLite state (add --remove-env-file to delete the key file too)
python3 plugins/rcc/scripts/bootstrapper_runtime.py systemd-uninstall
```

### Authenticated Runtime and Native Runtime Features

Keyless loopback MCP is available for local development. Loopback is not per-user isolation: any local process can connect, and tunneling or proxying the endpoint can expose it. Use keyed mode for remote exposure or shared/untrusted hosts. The native Runtime’s authorization middleware remains unchanged; the launcher only omits its optional API-key flag when keyless mode is selected.

For Codex CLI, register keyless mode with `codex mcp add rcc-bootstrapper --url http://127.0.0.1:8765/mcp`. Keyed mode uses `codex mcp add rcc-bootstrapper --url http://127.0.0.1:8765/mcp --bearer-token-env-var RCC_BOOTSTRAPPER_API_KEY` and requires the key in Codex's environment.

Executable trust is separate from workspace write approval. Add `--trusted-root <path>` only for code whose operator has reviewed it; a tool call's `trust_project` flag cannot add roots. Running requires both an explicit per-call `trust_project=true` and containment within a server-configured trusted root. Without that configuration, scaffold and inspection remain available but execution is refused.

Actions Runtime `1.1.1` may expose native Action Canvas MCP tools and `/api/managed-work-items/v1` routes in addition to bootstrapper tools. Their behavior is runtime-version and authentication-mode specific; verify each independently and do not infer feature parity from basic bootstrapper success:

The retained keyed proof covers Canvas tool discovery/resource read and the managed Work Items schema route only; Canvas create/apply and managed Work Items operations are **NOT QUALIFIED**. The dogfood receipt records keyless native tool discovery separately.

```bash
RCC_BOOTSTRAPPER_API_KEY="local-dev-secret-token" \
  python3 plugins/rcc/scripts/bootstrapper_runtime.py start \
  --approved-root "$PWD/workspace" \
  --trusted-root "$PWD/workspace/trusted"
```

---

## 2. End-to-End Dogfood Workflow (`dogfood_bootstrapper.py`)

[`plugins/rcc/scripts/dogfood_bootstrapper.py`](file:///home/kdlocpanda/plugins/plugins/rcc/scripts/dogfood_bootstrapper.py) runs a complete, self-contained release qualification workflow in isolated temporary directories (`DATADIR`, `ACTIONS_HOME`, `ROBOTS_HOME`, `ROBOCORP_HOME`) without polluting your user home:

1. **Runtime & `/mcp` Handshake**: Starts `action-server` (`1.1.1`) against `plugins/rcc/bootstrapper`, verifies `initialize` → `notifications/initialized`, `tools/list`, `resources/list`, and `prompts/list`.
2. **Template Discovery & Dry-Run Plan**: Calls `bootstrapper_discover` and `bootstrapper_plan` for both an Action package (`workitems-action`) and an RCC Robot (`03-python-work-items`), confirming zero disk mutations during planning.
3. **Atomic Scaffolding & Validation**: Calls `bootstrapper_scaffold` and `bootstrapper_validate` for both projects, confirming non-empty files, valid `package.yaml` v2 / `robot.yaml`, and no `actions.py` shadowing.
4. **Work-Items Producer → Consumer Execution**: Calls `bootstrapper_run` to seed input work items, process them into output work items, and produce structured artifacts (`work_items_report.json`).
5. **Controlled Failure Diagnosis & Retry**: Exercises a controlled non-zero failure run (`simulate_failure=True`), inspects `bootstrapper_results(query="failure_diagnosis")` to verify non-zero exit codes are never swallowed and secrets are redacted, and retries cleanly to `succeeded`.
6. **Runtime 1.1.1 Native Surfaces (Linux `--api-key`)**: Verifies `capability_discover` / `canvas_open` over `/mcp` and `GET /api/managed-work-items/v1/schema`, `GET /api/managed-work-items/v1/capabilities`, and scope-enforced `POST /api/managed-work-items/v1/operations`.

Run the dogfood suite:

```bash
python3 plugins/rcc/scripts/dogfood_bootstrapper.py \
  --package-archive dist/rcc-actions-bootstrapper-0.6.4.zip \
  --output-receipt /tmp/rcc-bootstrapper-dogfood-1.4.0.json
```

### Comparing Baseline (`1.1.0`) vs Candidate (`1.1.1`) Releases

To compare two runtime releases using the same harness:

```bash
# 1. Capture baseline receipt (e.g., against actions-runtime 1.1.0)
python3 plugins/rcc/scripts/dogfood_bootstrapper.py \
  --runtime-binary /path/to/actions-runtime-1.1.0-linux64 \
  --expected-runtime-version 1.1.0 \
  --output-receipt /tmp/dogfood-1.1.0.json

# 2. Run candidate (1.1.1) and emit a structured diff against the baseline receipt
python3 plugins/rcc/scripts/dogfood_bootstrapper.py \
  --runtime-binary /home/linuxbrew/.linuxbrew/bin/action-server \
  --expected-runtime-version 1.1.1 \
  --baseline-receipt /tmp/dogfood-1.1.0.json \
  --output-receipt /tmp/dogfood-1.1.1.json
```

---

## 3. Coordinated SQLite Backup, Upgrade & Rollback

Actions Runtime stores metadata and run history in SQLite databases inside the external datadir (`server.db` and `runs.db`, plus `runs/` artifacts and `bootstrapper_state.db`).

### Before Upgrading `action-server` or `plugins/rcc`

```bash
# Stops the owned runtime if running, acquires the datadir lock, and performs
# a coordinated SQLite online backup of server.db, runs.db, and bootstrapper_state.db
python3 plugins/rcc/scripts/bootstrapper_runtime.py backup \
  --label pre-upgrade-1.1.1
```

Furthermore, whenever `bootstrapper_runtime.py start` detects that `server-info.json` in an existing datadir recorded a different `runtime_version` than the binary being started, it automatically performs a coordinated backup into `<datadir>/backups/` before launching the new binary.

### Rolling Back to a Backup Snapshot

```bash
# 1. Stop the owned runtime
python3 plugins/rcc/scripts/bootstrapper_runtime.py stop

# 2. Restore a specific backup snapshot directory
python3 plugins/rcc/scripts/bootstrapper_runtime.py restore \
  --backup-dir ~/.local/share/rcc-bootstrapper/runtime/backups/<snapshot-name>
```
