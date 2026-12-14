---
name: rcc-robots
description: Use for RCC automation projects, robot.yaml, conda.yaml, Holotree, Environment Artifact use, freezes, bundles, templates, envs, and tasks.
---

# RCC Robots

Use this skill for RCC-backed automation projects and runtime/environment work once the task is clearly about a `robot.yaml` project. Here, `robot` is the RCC packaging/runtime convention, not a claim that Robocorp owns the architecture or current product direction. Keep literal package/API names such as `robocorp.tasks`, `robocorp.workitems`, `robocorp-browser`, and `ROBOCORP_HOME` when the project uses them. Use `$rcc-core` for RCC source, installation, endpoint, Holotree/cache, Environment Artifact lifecycle/provider/trust/coordination, or template catalog work before a task starts.

Retain ownership of `robot.yaml`, `conda.yaml`, holotree, freeze files, task runtime, and artifacts. Route `.robot` suite mechanics to `$rcc-robot-framework` and `RPA.*` library selection to `$rcc-rpaframework`.

## Choose package providers

Keep working environments by default. Python/PyPI-only uses `uv-runtime` + `uv`; Conda-managed Python/native packages can compose `rattler` + `uv`. PyPI packages do not require switching to pip. Read the [provider decision tree, guarded examples and tool/task pin rules](../rcc-core/references/package-providers.md) before migrating; preserve application pins and hooks, but audit redundant installer packages.

## Pin uv for a Python-only robot

With RCC v18.20.1+, use this `conda.yaml` to select one verified uv release for both providers. Omit `uv-version` for embedded `0.9.26`. RCC downloads, verifies and caches the tool for the target platform. No task uv installation is required.

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  package-managers: {conda: uv-runtime, pypi: uv}
  uv-version: "0.13.13"
  dependencies:
    - python=3.12.11
    - pip:
        - requests==2.32.5
```

The equivalent explicit plan pins the owner. The following `uv` layer inherits its version and any tool lock.

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  layers:
    - provider: uv-runtime
      version: "0.13.13"
      packages: [python=3.12.11]
    - provider: uv
      packages: [requests==2.32.5]
```

Check either form with `rcc ht hash conda.yaml --show-blueprint`. Both layers should show `0.13.13`. Run the robot to verify provisioning and task behavior.

## Rattler quickstart (RCC v18.20.0+)

For a new Conda/PyPI robot, prefer Rattler+uv schema-v1 shorthand. The `pip:` group below lists PyPI packages; `pypi: uv` selects the installer. Rattler supplies Python/native packages, so this is not uv-native (`uv-runtime`+`uv`). No task uv or pip package is needed for this example. Existing manifests keep their default provider; add the guard only when deliberately adopting the experimental provider plan. The RCC v18.20.0 schema and qualification notes are in [upstream provider guidance](https://github.com/joshyorko/rcc/blob/v18.20.0/docs/package-providers.md#experimental-package-providers).

`robot.yaml`:

```yaml
tasks:
  Check:
    shell: python tasks.py
condaConfigFile: conda.yaml
artifactsDir: output
```

`conda.yaml`:

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  package-managers: {conda: rattler, pypi: uv}
  channels: [conda-forge]
  dependencies:
    - python=3.12.15
    - zlib=1.3.2
    - pip:
        - requests==2.32.5
```

`tasks.py`:

```python
import requests
import zlib

assert zlib.ZLIB_RUNTIME_VERSION == "1.3.2", zlib.ZLIB_RUNTIME_VERSION
assert requests.__version__ == "2.32.5", requests.__version__
print(f"requests={requests.__version__} zlib={zlib.ZLIB_RUNTIME_VERSION}")
```

From the project directory, build and run the task with `rcc run -r robot.yaml -t Check`. Successful output includes `requests=2.32.5` and `zlib=1.3.2`. RCC normalizes shorthand into ordered layers, and uv targets the Python staged by Rattler. `conda-forge` resolves through RCC's configured HTTPS channel alias; see `$rcc-core` for proxy, CA, cache ownership, helper acquisition, and failure diagnostics.

See the [provider reference](../rcc-core/references/package-providers.md#sources-and-evaluation) for qualification limits.

### Historical Rattler+pip qualification

The earlier explicit-layer quickstart used a Rattler owner with `channels: [conda-forge]` and `packages: [python=3.12.15, pip=25.0.1, zlib=1.3.2]`, followed by a `pip` layer with `packages: [requests==2.32.5]`. It ran the same robot/task above on Linux amd64 with released RCC v18.20.0 and a fresh private `ROBOCORP_HOME`; `rcc run -r robot.yaml -t Check` printed `requests=2.32.5 zlib=1.3.2` and exited 0. This receipt belongs to that pip plan, not the modern uv shorthand. Pip must be staged by the owner at `25.0.1`, the only pip provider version admitted in RCC v18.20.0; choosing pip does not install it automatically.

## First Inspection

For an empty-directory request, start with the [new robot recipe](references/rcc-command-recipes.md#recipe-new-robot): inspect hidden files and Git context, list the installed templates, and scaffold into a new or empty destination without `--force`. Preserve template pins, then run the exact generated task through RCC and verify its PASS and artifacts. Use Python `robocorp.tasks` unless the request or existing project calls for `.robot`; route Actions Core `@action` / `package.yaml` work to `$action-server`.

1. Locate the robot root by finding `robot.yaml`; inspect nearby `conda.yaml`, `devdata/*.json`, `.gitignore`, freeze files, and output/artifacts policy.
2. Read `robot.yaml` before task code: tasks, `devTasks`, `environmentConfigs`, `artifactsDir`, `PATH`, `PYTHONPATH`, and ignored files decide how RCC runs the project.
3. Read `conda.yaml` next: channels, Python version, `uv`, pip packages, `rccPostInstall`, and environment variables.
4. For work-item robots, compare task names with role-specific env files and helper tasks such as `SeedDocDB`, `RunDocDBHelper`, queue/index diagnostics, and artifact export.
5. Inspect task entry points only after config: `tasks.py`, `src/**`, tests, scripts, and any templates copied into the project.

## Operating Rules

- Run or request `rcc ht vars -r robot.yaml` first when startup fails; it separates RCC/holotree resolution from Python/task failures.
- For host/RCC health before a `robot.yaml` project exists, prefer `rcc diagnostics --quick --json` and `$rcc-core`.
- Prefer `environmentConfigs` with platform freeze fallbacks for reproducible contained automation. Use single `condaConfigFile` only for simple local work.
- For uv-native environments, preserve the exact declared Python and provider tool pins; audit a separate task uv package only when migrating providers, as described above. RCC v18.18+ isolates inherited `UV_*` settings, uses `UV_NO_CONFIG=1`, disables implicit Python downloads after staging, and requires dependency inventory plus strict checks before recording layers.
- Environment Artifact publication remains opt-in. Keep the source environment, immutable Artifact, provider, consumer-local materialization, and execution receipt separate; do not add remote publication to a baseline robot template.
- Use RCC environment commands for Python checks, not host Python.
- Keep helper scripts that need robot dependencies behind `rcc task script` or a declared `robot.yaml` task, especially in CI.
- Use `ROBOT_ROOT` and `ROBOT_ARTIFACTS` for raw path resolution; in `robocorp.tasks`, prefer `get_output_dir()` and `get_current_task()`.
- If changing package pins, verify PyPI or source metadata in the current run. Keep shared template pins consistent.
- Use bounded timeouts for network operations and subprocesses; report exit status, final task status, and expected artifacts separately. A completion log line is not PASS.
- Do not steer users toward upstream Robocorp/Sema4.ai platform paths unless the task explicitly targets those interfaces; this skill assumes RCC-first local/CI automation by default.

## References

- `references/rcc-command-recipes.md`: command selection, `robot.yaml`, `conda.yaml`, holotree, bundles, and cache hygiene.
- `references/robot-project-recipes.md`: Josh automation-project templates, Python/browser/work item/UV-native patterns, and template release behavior.
- `references/troubleshooting-validation.md`: environment, dependency, runtime, work item, Action Server, and repo validation playbooks.
- Quick recipes: [New robot](references/rcc-command-recipes.md#recipe-new-robot), [Run robot](references/rcc-command-recipes.md#recipe-run-robot), and [Debug environment](references/troubleshooting-validation.md#recipe-debug-environment).
- `references/hooks.md`: optional Claude Code hook assets and command guardrails for RCC projects.
- `../rcc-workitems/references/docdb-rpa-patterns.md`: DocDB-backed production robot task surface, helper task boundary, local smoke ladder, and CI queue semantics.
- `../rcc/references/python-library-audit.md`: cross-source Python library map, examples, and source refresh workflow.
- `../rcc/references/source-map.md`: source evidence for current recipes.
- `../rcc-core/references/rcc-source-recipes.md`: RCC CLI/source, holotree/cache, endpoint, template, and remote-cache orientation.
- `../rcc-core/references/environment-artifacts.md`: robot/package publication, private-home acquisition, offline archives/bundles, consumer rebasing, execution receipts, and warm reuse.
- `../rcc-core/references/providers-and-trust.md`: provider profiles, cache server, credentials, and artifact trust.

## Assets And Scripts

- Robot templates live in `assets/templates/`.
- HITL Assistant + work item starter lives in `assets/templates/hitl-assistant/`.
- Optional Claude hook assets live in `assets/claude-hooks/`; use only when mirroring Claude Code hook behavior.
- Run `python3 plugins/rcc/skills/rcc-robots/scripts/validate_robot.py path/to/robot.yaml` for static robot config validation when PyYAML is available.
- Run `python3 plugins/rcc/skills/rcc-robots/scripts/env_check.py --skip-network` for quick local RCC/project health checks.
