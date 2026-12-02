# Modernize an existing Action Server package

## Establish the baseline

1. Read the actual `package.yaml`, `pythonpath`, imported action APIs, side effects, tests, install hooks, dev tasks, package exclusions, lock/freeze selection, and OS/architecture constraints. Identify native libraries, link scripts, or task commands that require an installer on `PATH`.
2. Find the real launch path (binary, wheel, Docker/Compose, or managed compiler). Record the installed runtime, bundled RCC, worker Python and dependencies, image digest if applicable, arguments, auth and TLS boundaries, datadir or database, and backup method. Check deployed versions through authorized metadata. Redact secrets and avoid reading live payloads or running live actions.
3. Inventory authenticated `/mcp` tools and resources, their exact names and schemas, HTTP routes, queue and scheduler semantics, and run/artifact access. Record callers that depend on full `tools/list`, direct writes, or MCP App metadata. Use a disposable copy, synthetic inputs, a private data directory, and the prior release when available to reproduce a known safe result.
4. Return a recommendation for each opportunity with the baseline, expected benefit, cost/risk, required release and capabilities, smallest proposed change, verification, and rollback. Use the [native capabilities matrix](native-capabilities.md) to decide where replacement is justified. Mark each check `PASS`, `FAIL`, or `NOT TESTED`, with command, observed result, artifact identity, and platform. A source import, health check, or parser success cannot stand in for installed execution.

In audit mode, inspect and recommend. Change the repository only when the user requests implementation. In implementation mode, keep a working baseline by default, change one boundary at a time, and rerun the audit after the change. A second pass on a working package should produce no manifest edits.

## Qualify a provider change

Use the [$rcc-core provider decision tree](../../rcc-core/references/package-providers.md#decision-tree) and its [Actions admission rules](../../rcc-core/references/package-providers.md#actions-package-shape-and-admission). Keep legacy dependencies when they work, especially with older Runtime releases, required Conda link scripts, or a transport policy the candidate cannot support.

- For a justified Python/PyPI-only migration, choose `uv-runtime` + `uv`, pin exactly one Python version, and omit Conda channels and native packages. For an evidenced Conda dependency, choose `rattler` + `uv` if the package works without link scripts and with the existing trust policy. For native libraries, verify the actual library loaded from the worker environment.
- Both shorthand and explicit layers use `spec-version: v2`, the scalar `dependencies: rcc-provider-plan-v1`, and `rcc.schema-version: 1`. Actions shorthand uses `rcc.dependencies` with `conda-forge` and `pypi` mapping keys. Robot `conda.yaml` uses a list with `pip:` groups. Explicit layers name the owning provider first and the PyPI installer second. Refer to the provider guide for [advanced explicit layers](../../rcc-core/references/package-providers.md). The local build requires `version`. The managed compiler enforces its own limited metadata and rejects that field. Treat each entry point as a separate qualification gate.
- Preserve exact Python and application pins, hooks, channels and trust. Audit a task's use of `uv` or `pip` before removing installer-only pins. The RCC-embedded provider `uv` is separate from task `uv`. Use the selected RCC provider, keep a deliberate staged pip pin when needed, and rebuild selected platform freezes via RCC. Preserve the prior manifests and freezes for rollback.
- Check the [version matrix](native-capabilities.md#release-identity) before changing Runtime or library pins. A server wheel pin never updates the RCC worker's Core. Rebuild the package environment and assert the worker's installed Python, Core, and applicable dependency versions. Validate nested input discovery and invocation if the package uses Pydantic models.

## Verify the installed change

Use the digest-checked published entry point that the repository actually runs. Run installed `version`, `package build --help`, `import --help`, and `start --help` before applying release-specific flags. Set scratch `ACTIONS_HOME` and `ROBOTS_HOME` and a private process home and temporary directory. Use a randomly generated fixture-only key, a free loopback port, and an explicit scratch datadir. Keep test keys and private configuration out of receipts.

```sh
action-server package build --input-dir "$fixture" --output-dir "$output" --datadir "$build_data" --json
action-server import --dir "$fixture" --datadir "$test_data"
action-server start --dir "$fixture" --datadir "$test_data" --address 127.0.0.1 \
  --port "$test_port" --api-key "$fixture_key" --actions-sync=true \
  --min-processes 0 --max-processes 1 --worker-startup-timeout 30
```

Confirm the ZIP, import, actual worker invocation, expected outputs, and retained behavior on a second run. Verify authentication, full inventory, exact paths, and any changed API contracts with synthetic data. If evaluating compact mode, run the [catalog comparison](mcp-catalog.md) on the same fixture. Use separate scratch state for backend changes. Run the project's usual tests in its own environment. Start with the [existing-package fixtures](../../../tests/fixtures/action-server-modernization/README.md) when you need a disposable check.

`--worker-startup-timeout` accepts 1–300 seconds with a default of 30. It bounds the Action worker's connection to Runtime. Investigate import, RCC and worker logs first. Measure a cold and warm worker start before selecting a different value. Keep separate limits for dependency resolution, HTTP requests, and action execution. Reject invalid values during the disposable check.

## Inspect or switch RCC settings profiles

Use the installed Runtime's `env profile --help`. Select `--target actions` for `ACTIONS_HOME` or `--target robots` for `ROBOTS_HOME`. These are separate RCC settings homes. RCC `config` profile commands and RCC Environment Artifact provider profiles serve different purposes.

```sh
action-server env profile status --target actions --json
action-server env profile status --target robots --json
action-server env profile import --target actions --filename "$approved_profile"
action-server env profile switch --target actions --name "$approved_name"
action-server env profile status --target actions --json
```

In a scratch rehearsal, substitute `--target robots` to verify its independent settings. `import --switch` combines import and activation when intended. Use an approved RCC exported profile. Preserve certificate verification and check the configured proxy, no-proxy rules and CA trust. Capture sanitized status and keep a permission-restricted backup of the target profile files before authorized changes. Confirm the other target stays untouched. The Runtime restores prior profile files if a mutation fails. Recheck status after failure and switch back to the known prior named profile or restore the consistent target-home backup if required. Repeat a safe import and worker call under the intended transport before considering the change qualified.

## Roll back

Retain the prior executable or image digest, package and environment lock/freeze, launch flags, and private data backup. Rehearse rollback against an isolated copy. For Docker/Compose, follow the [private-volume cutover and rollback steps](container-deployment.md#rehearse-an-existing-deployment-upgrade). If a candidate migrates the database, stop the candidate and restore the matching pre-upgrade data snapshot with the previous runtime. Verify a prior run, the old inventory, and the same harmless result before returning traffic. Preserve the candidate data for investigation.
