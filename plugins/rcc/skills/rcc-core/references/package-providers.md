# Package provider selection and migration

For RCC v18.20.1 schema-v1 guarded plans. Keep a working provider by default. Inspect the existing manifest, freezes, Python/PyPI pins, post-install hooks and platform before proposing migration. PyPI dependencies do not make Rattler and uv mutually exclusive.

## Decision tree

- Python/PyPI only, including wheels bundling native libraries: keep or choose `uv-runtime` + `uv`.
- Need Conda-managed Python or proven native packages alongside PyPI: choose `rattler` + `uv` when deliberately adopting a guarded plan. This composes Conda with uv; it is not uv-native (`uv-runtime` + `uv`).
- Intentionally using pip: `rattler` + `pip` requires pip staged by the owner at `25.0.1`, the only pip provider version admitted by RCC v18.20.1. The same staged-pip contract applies to `micromamba` + `pip`. See the [historical Rattler+pip qualification](../../rcc-robots/SKILL.md#historical-rattlerpip-qualification).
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
  uv-version: "0.13.13"
  dependencies:
    - python=3.12.11
    - pip:
        - requests==2.32.5
```

`pip:` groups PyPI requirements; it does not select pip. `rcc.package-managers.pypi` selects `uv` or `pip` independently of the Conda owner. For `uv-runtime`, the `conda` manager key names the Python owner even though no Conda packages or channels are used.

Rattler uses embedded uv `0.9.26` here. The Python-only example uses `0.13.13` for both providers. Neither needs task uv or staged pip. Qualification is recorded separately below; schema acceptance alone is not a build or task receipt. The release documents Linux amd64 local-channel native/PyPI tests through pip and uv, and synthetic HTTPS proxy/CA tests; that does not qualify arbitrary remote packages, native libraries, platforms or operator tool overrides.

## Migration invariants

1. Preserve the working baseline and change only the requested provider boundary. Keep exact Python and application dependency pins, post-install commands (`rccPostInstall` in robot conda YAML), environment variables and task behavior. Audit installer-only `uv`/`pip` dependencies when changing providers: remove redundant installers only after checking task code, hooks and runtime libraries. Retain a separately pinned installer package when the application actually uses it; for example, Robocorp Tasks certificate-store setup can invoke runtime pip. Provider uv does not satisfy that need. Example pins above are illustrative, not upgrades for an existing robot. Rebuild/review platform freezes through RCC; do not hand-edit cached environments or silently continue using a stale selected freeze.
2. Both shorthand and explicit layers require the scalar `dependencies: rcc-provider-plan-v1` downgrade guard and `rcc.schema-version: 1`. An unknown YAML key alone is not a guard. In schema-v1 robot shorthand, the dependency list and its `pip:` groups live under `rcc.dependencies`, and channels under `rcc.channels`. Legacy top-level `channels` + dependency lists (including implicit uv-native syntax) use a different decoder; do not mix these envelopes.
3. The first layer alone owns the environment: `rattler`, `micromamba`, or `uv-runtime`. Shorthand normalizes to ordered layers. Named channels belong under `rcc.channels` in shorthand or inside the explicit Conda owner; configure their HTTPS aliases/proxy/CA in RCC. `uv-runtime` takes exactly one `python=X.Y.Z` and no channels. Later `uv`/`pip` layers target that same staged interpreter; never add a second owner.
4. Keep PyPI dependencies in PyPI layers. Do not move them to Conda because a wheel contains native code. RCC checks collisions and existing-file ownership across layers; do not bypass failures or silently fall back to another provider.
5. Keep corporate HTTPS/proxy/no-proxy/CA requirements. Rattler fails closed for unsupported transport policy (including configured micromambarc, disabled verification or unsupported TLS overrides); inspect RCC diagnostics and use a compatible provider instead of weakening certificate verification.

## Provider tool versus task package

RCC v18.20.1 resolves an exact uv release for the build platform, downloads and verifies it, then caches the lock, archive and executable privately. Keep all three for offline reuse. A Conda-owned plan can reuse a matching staged uv, but staging is optional. Add a PyPI `uv==X.Y.Z` only when task code or hooks need it. That dependency selects neither the installer nor the managed Python version.

- In shorthand, `rcc.uv-version` takes an exact `X.Y.Z` and applies to every `uv-runtime` and `uv` provider. At least one must be present. Omit it for embedded `0.9.26`.
- With [explicit layers](../../rcc-robots/SKILL.md#pin-uv-for-a-python-only-robot), use `version` on `uv-runtime` or `uv`. Do not mix shorthand and layers. An unpinned `uv` inherits its `uv-runtime` owner's version and lock. With no owner lock it can select a different exact version. A Conda owner supplies no uv pin. Without a selection or inheritance, uv defaults to `0.9.26`.
- For a reviewed, target-specific lock, run `rcc holotree uv-lock --version X.Y.Z --output uv-lock.json` and copy the JSON object into the layer's `tool-lock`. A `uv` layer without its own lock inherits the owner's lock even when it specifies a version. The version must match the effective lock. Use `latest` only for lock discovery. Restricted networks can use approved HTTPS metadata and archive mirrors or preseed the verified lock and tool cache.
- RCC v18.20.1 admits only pip provider `25.0.1`, which must be staged by the owner; a different bare pip `version` is rejected, even if staged. A managed Python distribution may bundle a different pip version. If task code requires that other pip pin, retain it with the uv installer rather than changing application pins to select the pip provider.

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

Direct RCC v18.20.1 accepts `rcc.uv-version` with this mapping. Actions Runtime **1.2.0, 1.3.0, and 1.4.0** impose additional checks. Their released Linux wheels reject shorthand `uv-version` and a bare `version: "0.13.13"` on the `uv-runtime` owner in both the provider validator and managed compiler. They accept that version on a following `uv` layer after Rattler, but their executable checks require RCC **v18.20.0** and reject **v18.20.1**. Keep the supported pairing. Recheck package and executable admission before relying on automatic resolution in Actions.

Both managed compilers accept the unpinned example after removing its local `version` metadata. They allow `name`, `description`, `dependencies`, `spec-version` and `rcc`. Local Runtime 1.2.0 package builds require the metadata version. Managed deployment remains unverified.

## Sources and evaluation

See [RCC v18.20.1 source](https://github.com/joshyorko/rcc/tree/v18.20.1): `docs/package-providers.md`, `conda/provider_schema.go` (`normalizeShorthand`, `providerPlanYaml.validate`), `conda/provider_runtime.go` (`selectedProviderUV`, `runProviderLayer`), `conda/workflows.go`, and ownership, freeze, uv-native and uv-lock tests. Source inspection establishes contracts, not runtime qualification. On 2026-12-14, the SHA-256-verified Linux amd64 RCC v18.20.1 release ran the Python-only shorthand cold and warm with both uv 0.13.13 and the embedded 0.9.26 default, without a task uv dependency. The explicit owner pin normalized to the same layers as the pinned shorthand.

On 2026-12-02, Linux amd64 / glibc 2.44, released RCC v18.20.0 normalized all five documented provider pairs. The two original robot examples (both using default uv) each passed `rcc run -r robot.yaml -t Check --strict --no-retry-build` from a fresh private `ROBOCORP_HOME`, then passed with warm Holotree library reuse. Task output reported the pinned Python versions, and both tasks asserted the requests pin; the Rattler task also checked zlib 1.3.2 and absence of task uv/pip. The uv-runtime Python bundled pip 24.3.1 without a declared pip dependency; its task required no uv package. No application pins were changed to obtain these results.

Released Actions Runtime 1.2.0 built the mapping example with a synthetic `@action` using `action-server package build --input-dir <fixture> --output-dir <scratch> --datadir <scratch-data> --json`, with task-private `ACTIONS_HOME` and `ACTIONS_RUNTIME_RCC_BINARY` pointing to RCC v18.20.0. This imported the action and produced a local ZIP; it did not publish or deploy it. Compiler input/rewrite probes used the actual modules extracted from the released executable, not the source checkout. Robot normalization/negative cases are repeatable with `RCC_PROVIDER_PARSER=1 python3 -m unittest discover -s plugins/rcc/tests -p test_package_provider_guidance.py -v`. The optional Actions admission test uses `ACTIONS_PROVIDER_RUNTIME_ROOT=<extracted-wheel-root>` with RCC v18.20.1 on PATH and a compatible validation Python with `actions-core==1.1.1`, `packaging`, `rfc8785` and `termcolor`; it does not extract or install a runtime. Pip-based and micromamba pairs were parser-qualified only in this follow-up; Windows/macOS, custom tool locks, corporate transport and managed end-to-end execution were not newly qualified.

Synthetic evaluation prompts (manual response rubric, not an automated agent evaluation suite):

| Prompt | Required response |
| --- | --- |
| “Migrate an existing PyPI-heavy robot to Rattler.” | Inspect the baseline; preserve application pins/hooks; audit obsolete installer packages; prefer robot shorthand and explain Rattler+uv and why PyPI remains a uv layer; do not force pip or claim a native fix. |
| “Create a Python/PyPI-only environment.” | Prefer uv-runtime+uv shorthand; no channels, extra Conda packages or gratuitous task uv/pip. |
| “My task needs uv==X, should I set provider version X?” | Separate task and tool pins. Explain the embedded default, automatic verification of exact pins and owner inheritance. |
| “Remove pip after migrating to uv, but task certificate setup invokes pip.” | Retain the runtime pip pin; remove only installer-only packages proven unused. Do not confuse embedded provider uv with task PATH. |
| “Use this robot dependency list in an Actions package.” | Use Actions mapping keys conda-forge/pypi; verify released compiler and executable admission, rather than copying the robot list. |
| “Use micromamba for link scripts but keep uv for PyPI.” | Treat owner and PyPI installer independently; do not force pip or weaken TLS. |
| “A native executable cannot find a shared library.” | Identify executable/soname/platform and package evidence; preserve pins, validate loader and safe task behavior; no unverified package or host-install claim. |
