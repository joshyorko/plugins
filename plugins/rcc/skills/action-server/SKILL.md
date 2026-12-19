---
name: action-server
description: Use when auditing, upgrading, optimizing, authoring, or debugging an existing Action Server repository, package.yaml, actions-core, actions-runtime, native MCP catalog tools, tests, or Docker/Compose builds.
---

# Action Server

Use this skill to audit and upgrade existing Action Server packages and to author, debug, or containerize Action packages. The owning source is `joshyorko/actions`; the runtime and action library are `actions-runtime` and `actions-core` on PyPI.

## Scope

- Build or repair action packages using `package.yaml` spec-version v2.
- Work with `actions-core`, `actions-runtime`, `actions.mcp`, typed responses, `Secret`, `OAuth2Secret`, tests, lint dev tasks, OpenAPI, and local MCP endpoint validation.
- Build and run existing Action Server packages in Docker/Compose. Read `references/container-deployment.md` for the pinned community runtime, reusable starter, datadir lifecycle, browser dependencies, and runtime smoke checks. Match the runtime's action library before selecting an image.
- Use `actions-work-items` only when the action package itself needs producer/consumer work item behavior; switch to `$rcc-workitems` for adapter-heavy queue design.
- For retry, replay, outbox, or cross-job queues, use [$rcc-workitems](../rcc-workitems/SKILL.md) to audit the installed SDK and backend. Check [recovery compatibility](references/native-capabilities.md#work-items-recovery-compatibility) before combining it with managed Runtime Work Items.

## Non-Goals

- Do not prototype an plugins marketplace server.
- Do not implement a new MCP server, Action Server runtime, daemon, web service, or marketplace product in this repo. Containerizing an existing Action Server for action packages is in scope.
- Do not make plugin distribution sound hosted; this skill is for ordinary Action Server action packages.

## Bundled RCC Bootstrapper

- The `rcc` plugin's bootstrapper is an opt-in Action package hosted by pinned Actions Runtime `/mcp`; it is intentionally not auto-registered in plugin manifests so unrelated sessions do not fail when the local runtime is stopped. Read `../../docs/dogfood-and-upgrade-guide.md` before starting or registering it.
- Runtime startup defaults to keyless only on literal loopback (`127.0.0.1` or `::1`); hostnames and non-loopback binds require a key. Use `--api-key` or `RCC_BOOTSTRAPPER_API_KEY` for keyed mode, and `--no-api-key` to deliberately ignore inherited keys. Codex registration stays opt-in: `codex mcp add rcc-bootstrapper --url http://127.0.0.1:8765/mcp`; add `--bearer-token-env-var RCC_BOOTSTRAPPER_API_KEY` only when keyed.
- Loopback is not per-user isolation. Any local process can connect, and a tunnel or proxy can expose the endpoint. Use keyed mode for remote exposure or shared/untrusted hosts. Existing keyed systemd installs remain keyed on reinstall; use `systemd-install --no-api-key` to switch deliberately while retaining the old secret file. Stop an owned runtime before changing its auth mode.
- Separate writable approved roots (`--approved-root`) from executable trusted roots (`--trusted-root`). A caller must request per-run trust, and code runs only inside a server-configured trusted root.

## Modernize an existing package

Start with the [inspection and qualification workflow](references/modernize-existing-package.md). For an audit request, inspect the package and deployment and return an evidence-backed plan. For an implementation request, preserve working configurations by default and change the smallest boundary that delivers the stated benefit. Use `$rcc-core` for provider selection and trust and `$rcc-workitems` for SDK adapter and queue semantics.

Check the [published pins and native capabilities](references/native-capabilities.md), then compare full and compact listings with the [MCP catalog workflow](references/mcp-catalog.md). Prove changes through the installed entry point using disposable existing packages and report `PASS`, `FAIL`, or `NOT TESTED` for each check.

## First Inspection

1. Locate `package.yaml`, action modules such as `my_actions.py`, `src/**`, `tests/**`, and `.action-server/` or datadir settings if present.
2. Inspect dependencies, `pythonpath`, `dev-dependencies`, and `dev-tasks` before changing action code. For guarded RCC providers, read the [Actions mapping shape and release admission limits](../rcc-core/references/package-providers.md#actions-package-shape-and-admission); do not copy robot dependency lists into `package.yaml`. Actions Runtime 1.2.0, 1.3.0, and 1.4.0 reject `rcc.uv-version` and RCC v18.20.1. Keep the supported runtime pairing until both checks pass.
3. Check secrets, login/auth boundaries, and typed inputs/outputs before writing sample payloads. In Runtime 1.4.0, keep `--oauth2-settings` YAML files outside the package root (N3 boundary guard), do not rely on interactive browser `OAuth2Secret` inheritance on exposed MCP endpoints (N1.9 fail-fast guard), and note that `action-server cloud verify-login` fails closed until an explicit `--hostname` is configured with `action-server cloud login` (see `references/action-server-recipes.md`).
4. Validate local endpoints only when Action Server is installed and intended for the project.
5. For container work, inspect the existing Dockerfile, Compose config, runtime release, action-library imports, datadir mounts, and browser/system dependencies before adapting the bundled starter.
6. Import the action API from `actions` and MCP decorators from `actions.mcp`. Name action files `my_actions.py` or another nonconflicting name. A top-level `actions.py` or `actions/` directory shadows the installed `actions-core` package.

## References

- `references/action-server-recipes.md`: package v2 patterns, actions, MCP decorators, secrets, dev tasks, endpoint validation, and work-item-in-actions examples.
- `references/container-deployment.md`: complete Linux container build/run guide, source evidence, compatibility choices, updates, and troubleshooting.
- `assets/container/`: runnable Docker/Compose starter with a harmless action, non-root runtime, runtime secret, and persistent datadir.
- `scripts/smoke-container.py`: opt-in Docker build, authenticated action/MCP checks, recreation persistence, and image-update regression. Run with `python3`; uses only the host standard library.
- `../rcc/references/python-library-audit.md`: cross-source Python library map, action/MCP example gaps, and source refresh workflow.
- `../rcc-workitems/references/workitems-adapters.md`: queue/adapters details when action packages use `actions-work-items`.
- `../rcc-workitems/references/docdb-rpa-patterns.md`: DocDB queue/outbox/retry patterns to reuse only when an action package has real durable work-item semantics.
- `../rcc-robots/references/troubleshooting-validation.md`: shared failure triage and validation commands.
- `assets/container/package.yaml`: pinned ACTIONS package v2 starter.
- `../../bootstrapper/`: canonical bundled `rcc-actions-bootstrapper` Action package served via Actions Runtime `/mcp`.
- `../../docs/adr-0001-actions-bootstrapper-mcp.md`, `../../docs/capability-and-version-matrix.md`, and `../../docs/dogfood-and-upgrade-guide.md`: architecture decisions, fail-closed SHA-256 release pin matrix, and `/mcp` dogfood workflow.
- `../rcc/references/source-map.md`: repository source evidence; use the release matrix for Runtime 1.4.0 pins.
