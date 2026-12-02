# Package provider selection and migration

For RCC v18.20.0 schema-v1 guarded plans. Keep a working provider by default. Inspect the existing manifest, freezes, Python/PyPI pins, post-install hooks and platform before proposing migration. PyPI dependencies do not make Rattler and uv mutually exclusive.

## Decision tree

- Python/PyPI only, including wheels bundling native libraries: keep or choose `uv-runtime` + `uv`.
- Need Conda-managed Python or proven native packages alongside PyPI: choose `rattler` + `uv` when deliberately adopting a guarded plan. This composes Conda with uv; it is not uv-native (`uv-runtime` + `uv`).
- Intentionally using pip: `rattler` + `pip` requires pip staged by the owner at `25.0.1`, the only pip provider version admitted by RCC v18.20.0. The same staged-pip contract applies to `micromamba` + `pip`. See the [historical Rattler+pip qualification](../../rcc-robots/SKILL.md#historical-rattlerpip-qualification).
- Need Conda link scripts or transport policy unsupported by Rattler: retain or choose `micromamba` + `uv` (or `pip` when intentional). Rattler disables link scripts. Do not weaken TLS to make a provider work.

These are selection rules, not qualification of every combination or platform. Package providers install environment layers; `rcc provider` profiles locate Environment Artifacts. They are separate interfaces.

## Ordinary robot shorthand

Rattler+uv (`conda.yaml`):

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

Python/PyPI only (`conda.yaml`):

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  package-managers: {conda: uv-runtime, pypi: uv}
  dependencies:
    - python=3.12.11
    - pip:
        - requests==2.32.5
```

`pip:` groups PyPI requirements; it does not select pip. `rcc.package-managers.pypi` selects `uv` or `pip` independently of the Conda owner. For `uv-runtime`, the `conda` manager key names the Python owner even though no Conda packages or channels are used.

These examples use the verified embedded uv provider default, `0.9.26`; no task uv package or staged pip is required. Qualification is recorded separately below; schema acceptance alone is not a build or task receipt. The release documents Linux amd64 local-channel native/PyPI tests through pip and uv, and synthetic HTTPS proxy/CA tests; that does not qualify arbitrary remote packages, native libraries, platforms or operator tool overrides.

## Migration invariants

1. Preserve the working baseline and change only the requested provider boundary. Keep exact Python and application dependency pins, post-install commands (`rccPostInstall` in robot conda YAML), environment variables and task behavior. Audit installer-only `uv`/`pip` dependencies when changing providers: remove redundant installers only after checking task code, hooks and runtime libraries. Retain a separately pinned installer package when the application actually uses it; for example, Robocorp Tasks certificate-store setup can invoke runtime pip. Provider uv does not satisfy that need. Example pins above are illustrative, not upgrades for an existing robot. Rebuild/review platform freezes through RCC; do not hand-edit cached environments or silently continue using a stale selected freeze.
2. Both shorthand and explicit layers require the scalar `dependencies: rcc-provider-plan-v1` downgrade guard and `rcc.schema-version: 1`. An unknown YAML key alone is not a guard. In schema-v1 robot shorthand, the dependency list and its `pip:` groups live under `rcc.dependencies`, and channels under `rcc.channels`. Legacy top-level `channels` + dependency lists (including implicit uv-native syntax) use a different decoder; do not mix these envelopes.
3. The first layer alone owns the environment: `rattler`, `micromamba`, or `uv-runtime`. Shorthand normalizes to ordered layers. Named channels belong under `rcc.channels` in shorthand or inside the explicit Conda owner; configure their HTTPS aliases/proxy/CA in RCC. `uv-runtime` takes exactly one `python=X.Y.Z` and no channels. Later `uv`/`pip` layers target that same staged interpreter; never add a second owner.
4. Keep PyPI dependencies in PyPI layers. Do not move them to Conda because a wheel contains native code. RCC checks collisions and existing-file ownership across layers; do not bypass failures or silently fall back to another provider.
5. Keep corporate HTTPS/proxy/no-proxy/CA requirements. Rattler fails closed for unsupported transport policy (including configured micromambarc, disabled verification or unsupported TLS overrides); inspect RCC diagnostics and use a compatible provider instead of weakening certificate verification.

## Provider tool versus task package

Use explicit `rcc.layers` instead of shorthand for advanced per-layer `version`, `tool-lock` or `native-tool-pin` selection; do not combine both forms. A layer's `version` selects its installer executable. A PyPI `uv==X.Y.Z` entry supplies the uv package visible to task code; it does not select the provider tool. Keep a task uv package only if the application or hooks use it, and preserve that pin independently of the provider tool.

- With no `version` or `tool-lock`, explicit `uv-runtime` and `uv` use embedded verified uv `0.9.26` in this release.
- To deliberately select a different verified tool, run `rcc holotree uv-lock --version X.Y.Z --output uv-lock.json` (or `--version latest` for discovery), then copy the resulting JSON object into the layer's `tool-lock`. Keep the lock for rollback. Lock creation needs approved HTTPS release metadata/archive access; restricted networks can preseed a verified lock/tool cache through approved mirrors.
- A subsequent `uv` layer without its own lock inherits the first `uv-runtime` layer's tool lock. An explicit layer `version` must match its effective lock. A Rattler owner supplies no uv lock to inherit: put the lock on the `uv` layer when selecting a nondefault verified tool.
- A nondefault bare `uv` layer `version` without a lock means RCC requires that exact uv executable already staged in the prefix; it does not request a download. Do not recommend this accidentally. `uv-runtime` requires an embedded default or a tool lock, not an arbitrary bare version.
- RCC v18.20.0 admits only pip provider `25.0.1`, which must be staged by the owner; a different bare pip `version` is rejected, even if staged. A managed Python distribution may bundle a different pip version. If task code requires that other pip pin, retain it with the uv installer rather than changing application pins to select the pip provider.

## General validation and diagnostics

Use the actual project RCC boundary: review hooks, run `rcc ht vars -r robot.yaml`, then `rcc task script -r robot.yaml --silent -- python -V`, dependency inventory/consistency, and a safe nonproduction task. Use `uv pip list` / `uv pip check` only with the selected verified uv executable and an explicit `--python` pointing at the RCC-staged interpreter; inspect that executable's help first. Provider uv may be private and absent from task PATH. Do not substitute host uv or infer a task dependency from the provider tool. RCC's own golden inventory/strict checks use its selected provider; retain their diagnostics. Use `python -m pip list` / `python -m pip check` only if pip is staged.

For a missing native library, identify the executable, soname and platform/ABI before selecting a proven Conda package alongside uv. Preserve Python/PyPI pins and verify actual loader resolution and a safe task; host libraries may mask missing dependencies and system/ABI limits may remain. Do not assert an unverified fix, install host packages, hardcode `LD_LIBRARY_PATH`, edit Holotree manually or delete shared caches. Report sanitized evidence if unresolved.

## Actions package shape and admission

Robot `conda.yaml` shorthand uses a **list**; Actions `package.yaml` shorthand uses a **mapping** under `rcc.dependencies`:

```yaml
spec-version: v2
name: provider-check
description: Synthetic provider check
version: 0.0.1
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  package-managers: {conda: rattler, pypi: uv}
  channels: [conda-forge]
  dependencies:
    conda-forge: [python=3.12.15, zlib=1.3.2]
    pypi: [actions-core==1.1.1, requests==2.32.5]
```

Direct RCC parsing does not establish Actions admission. The RCC release's [older admission receipt](https://github.com/joshyorko/rcc/blob/734a6ed24b603ab1c32ee9246e17f04686216f31/docs/benchmarks/actions-provider-admission.md) rejected a pre-1.2.0 downstream revision. On Linux amd64, released Actions Runtime **1.2.0** accepted mapping shorthand and explicit layers in its shipped provider validator and package rewrite, and admitted RCC **v18.20.0**. Its managed compiler input validator admitted both forms with its restricted metadata (`name`, `description`, `dependencies`, `spec-version`, `rcc`). It rejects the local example's `version` field, while local `action-server package build` requires that field. These are distinct package entry points; do not feed the local example unchanged into the managed compiler. The local package build above succeeded; full managed compilation/deployment and other platforms remain unverified. Recheck both surfaces for another runtime release; switching syntax does not bypass admission failures.

## Sources and evaluation

Contracts inspected at [RCC v18.20.0 source](https://github.com/joshyorko/rcc/tree/734a6ed24b603ab1c32ee9246e17f04686216f31): `docs/package-providers.md`, `conda/provider_schema.go` (`normalizeShorthand`, `providerPlanYaml.validate`), `conda/provider_runtime.go` (`selectedProviderUV`, `runProviderLayer`), `conda/workflows.go`, and ownership, freeze, uv-native and uv-lock tests. Source inspection establishes contracts, not runtime qualification. On 2026-12-02, Linux amd64 / glibc 2.44, released RCC v18.20.0 normalized all five documented provider pairs. The two robot examples above each passed `rcc run -r robot.yaml -t Check --strict --no-retry-build` from a fresh private `ROBOCORP_HOME`, then passed with warm Holotree library reuse. Task output reported the pinned Python versions, and both tasks asserted the requests pin; the Rattler task also checked zlib 1.3.2 and absence of task uv/pip. The uv-runtime Python bundled pip 24.3.1 without a declared pip dependency; its task required no uv package. No application pins were changed to obtain these results.

Released Actions Runtime 1.2.0 built the mapping example with a synthetic `@action` using `action-server package build --input-dir <fixture> --output-dir <scratch> --datadir <scratch-data> --json`, with task-private `ACTIONS_HOME` and `ACTIONS_RUNTIME_RCC_BINARY` pointing to RCC v18.20.0. This imported the action and produced a local ZIP; it did not publish or deploy it. Compiler input/rewrite probes used the actual modules extracted from the released executable, not the source checkout. Robot normalization/negative cases are repeatable with `RCC_PROVIDER_PARSER=1 python3 -m unittest discover -s plugins/rcc/tests -p test_package_provider_guidance.py -v`. The optional Actions admission test uses `ACTIONS_PROVIDER_RUNTIME_ROOT=<released-extracted-_internal>` and a compatible validation Python with `actions-core==1.1.1`, `packaging`, `rfc8785` and `termcolor`; it does not extract or install a runtime. Pip-based and micromamba pairs were parser-qualified only in this follow-up; Windows/macOS, custom tool locks, corporate transport and managed end-to-end execution were not newly qualified.

Synthetic evaluation prompts (manual response rubric, not an automated agent evaluation suite):

| Prompt | Required response |
| --- | --- |
| “Migrate an existing PyPI-heavy robot to Rattler.” | Inspect the baseline; preserve application pins/hooks; audit obsolete installer packages; prefer robot shorthand and explain Rattler+uv and why PyPI remains a uv layer; do not force pip or claim a native fix. |
| “Create a Python/PyPI-only environment.” | Prefer uv-runtime+uv shorthand; no channels, extra Conda packages or gratuitous task uv/pip. |
| “My task needs uv==X, should I set provider version X?” | Separate tool and task pins; embedded default or verified tool-lock, including inheritance; warn that nondefault bare uv version needs staged uv. |
| “Remove pip after migrating to uv, but task certificate setup invokes pip.” | Retain the runtime pip pin; remove only installer-only packages proven unused. Do not confuse embedded provider uv with task PATH. |
| “Use this robot dependency list in an Actions package.” | Use Actions mapping keys conda-forge/pypi; verify released compiler and executable admission, rather than copying the robot list. |
| “Use micromamba for link scripts but keep uv for PyPI.” | Treat owner and PyPI installer independently; do not force pip or weaken TLS. |
| “A native executable cannot find a shared library.” | Identify executable/soname/platform and package evidence; preserve pins, validate loader and safe task behavior; no unverified package or host-install claim. |
