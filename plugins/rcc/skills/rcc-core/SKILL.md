---
name: rcc-core
description: "Use for RCC itself: commands, install, source, Holotree/cache, Environment Artifacts, providers, trust, coordination, endpoints, templates, and bundles."
---

# RCC Core

Use this skill when the task is about RCC itself rather than a specific RCC-backed automation project, work item adapter, Action Server package, or CI wrapper.

## First Inspection

1. Identify the active context: installed `rcc` binary, Josh's fork at `github.com/joshyorko/rcc`, upstream `github.com/robocorp/rcc` as historical/reference context, or an automation project merely using RCC.
2. Run read-only CLI checks first when a binary is available: `rcc version`, `rcc diagnostics --quick --json`, `rcc docs recipes`, and `rcc docs changelog`. For artifact work, also inspect `rcc env --help`, `rcc provider list --json`, and the exact subcommand help before acting.
3. For source work, inspect `README.md`, `developer/toolkit.yaml`, `docs/`, `cmd/`, `operations/`, `robot/`, `conda/`, `htfs/`, `remotree/`, `settings/`, and `templates/`. For Environment Artifacts also inspect `environmentartifact/`, `environmentlifecycle/`, `artifactprovider/`, `artifactpolicy/`, `artifacttrust/`, and `buildcoord/`.
4. If a failure reaches Python task code, switch to `$rcc-robots`; route `robot_tests/` authoring and execution to `$rcc-robot-framework` while keeping the RCC behavior under test and Go implementation here; if it reaches queue behavior, DocDB helpers, retry/outbox, or adapter reservation, switch to `$rcc-workitems`.

## Choose package providers

Keep working environments by default. Python/PyPI-only uses `uv-runtime` + `uv`; Conda-managed Python/native packages can compose `rattler` + `uv`. PyPI packages do not require switching to pip. Read the [provider decision tree, guarded examples and tool/task pin rules](references/package-providers.md) before migrating; preserve application pins and hooks, but audit redundant installer packages.

RCC v18.20.1+ accepts an exact `rcc.uv-version` in shorthand for all uv providers. In explicit layers an unpinned `uv` inherits its `uv-runtime` owner's version and lock. RCC verifies and caches the platform tool automatically. The default is `0.9.26`. Keep task dependencies independent. See [both robot forms](../rcc-robots/SKILL.md#pin-uv-for-a-python-only-robot).

## Experimental Rattler package plans (RCC v18.20.0+)

Rattler is opt-in for new Conda plans. The scalar guard `dependencies: rcc-provider-plan-v1` enables the `rcc.schema-version: 1` plan; prefer `rcc.package-managers` shorthand for ordinary manifests and explicit `rcc.layers` for advanced tool pins/locks; without it, existing manifests retain their default provider and legacy decoding. For a robot, follow the [Rattler quickstart](../rcc-robots/SKILL.md#rattler-quickstart-rcc-v18200). For direct RCC use with `package.yaml`, the equivalent dependency section is:

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  package-managers: {conda: rattler, pypi: uv}
  channels: [conda-forge]
  dependencies:
    conda-forge: [python=3.12.15, zlib=1.3.2]
    pypi: [requests==2.32.5]
```

RCC v18.20.0 accepts this Actions-shaped mapping directly; robot `conda.yaml` uses a list with nested `pip:` groups, which do not select the installer. Using it through Actions requires support in both its package compiler and its executable admission checks.

When the first Rattler layer runs, released RCC extracts its embedded helper and verifies the private executable copy. Keep `ROBOCORP_HOME/rattler-cache` writable only by the builder and trusted administrators. Choose micromamba for packages that require Conda link scripts, which Rattler disables. For an operator-supplied helper, follow the [verified native tool override instructions](https://github.com/joshyorko/rcc/blob/v18.20.0/docs/package-providers.md#operator-selected-native-tools).

For remote channels, put the channel name in the manifest and configure an HTTPS alias in the RCC profile. RCC applies the profile's proxy and no-proxy rules and passes its configured CA bundle to the helper. If RCC reports `requested Rattler transport policy is unsupported`, check that the plan names a channel, certificate verification is enabled, `ssl-no-revoke` and `legacy-renegotiation-allowed` are disabled, and the profile supplies no `micromambarc`.

## Operating Rules

- On Josh's Bluefin host, prefer repo-native/devcontainer paths or Homebrew for host `rcc`; do not suggest host package layering unless there is a clear reason.
- Treat `ROBOCORP_HOME` as the primary RCC home/cache boundary. Older notes may mention `RCC_HOME`; verify current source/config behavior before relying on it.
- Keep the legacy v12 Holotree, Environment Artifact local content/materializations, provider storage, and coordinator state conceptually separate. Do not delete or migrate one while troubleshooting another.
- Treat Environment Artifact identity, legacy BlueprintHash/catalog identity, provider location, trust attachments, local materialization, and execution lease as distinct values.
- Strict remote artifact trust is the default. Use `--permissive-local` only for an explicitly local unsigned boundary; validate canonical lowercase `sha256:<64 hex>` identities before standalone `env trust verify` until RCC rejects malformed values itself.
- `rcc cache serve` is loopback-only and has no built-in server authorization flag. Never present it as an authenticated remote service or expose it by changing the listen boundary.
- Coordination is optional optimization, not authority for bytes or trust. A verified committed Artifact wins over claims, notifications, or staging output.
- Use `rcc ht vars` and `rcc task script` to prove environment resolution before debugging task imports.
- When CI runs helper scripts through `rcc task script` or a declared `robot.yaml` task, prove the RCC environment boundary first; do not replace it with host Python unless the project explicitly owns a host-Python path.
- Delete holotree spaces surgically. Avoid broad cache cleanup on a shared workstation.
- For Josh's fork, remember telemetry is intentionally disabled and endpoint overrides are first-class.
- Treat Josh's fork as the authoritative source for current RCC behavior in this stack. Use upstream Robocorp/Sema4.ai repositories for dependency/API history or explicit compatibility checks, not for feature-direction assumptions.

## References

- `references/tldr/README.md`: RCC quick reference and opt-in Tealdeer setup, synchronization, adoption, and uninstall with `scripts/tealdeer.py`.
- `references/rcc-source-recipes.md`: RCC command map, source tree orientation, holotree/cache, endpoints, remote cache, and fork development recipes.
- `references/environment-artifacts.md`: v18.19.7 identity, compatibility, publish/acquire/export/exec, archives, leases, lifecycle inspection/repair, GC, and warm reuse.
- Quick recipes: [RCC health](references/rcc-source-recipes.md#recipe-rcc-health) and [Inspect Environment Artifact](references/environment-artifacts.md#recipe-inspect-environment-artifact).
- `references/providers-and-trust.md`: named providers, loopback cache server, transport/security rules, detached trust, receipts, and `rccremote` compatibility.
- `references/build-coordination.md`: actual v18.19.7 coordinate/prewarm CLI and JSON behavior, Linux execution boundary, failure model, and acceptance limitations.
- `../rcc-robots/references/rcc-command-recipes.md`: robot-facing commands and environment recipes.
- `../rcc-robots/references/troubleshooting-validation.md`: failure-splitting playbook.
- `../rcc-workitems/references/docdb-rpa-patterns.md`: why some helper scripts intentionally stay behind an RCC task boundary in DocDB-backed robots.
- `../rcc/references/source-map.md`: evidence map for current RCC-owned sources plus upstream dependency/interface-history sources.
