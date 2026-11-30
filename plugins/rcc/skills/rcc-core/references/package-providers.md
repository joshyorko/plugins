# Package provider selection and migration

For RCC v18.20.0 explicit plans. Keep a working provider by default. Inspect the existing manifest, freezes, Python/PyPI pins, post-install hooks and platform before proposing migration. PyPI dependencies do not make Rattler and uv mutually exclusive.

## Decision tree

- Python/PyPI only, including wheels bundling native libraries: keep or choose `uv-runtime` + `uv`.
- Need Conda-managed Python or proven native packages alongside PyPI: choose `rattler` + `uv` when deliberately adopting an explicit plan.
- Intentionally using pip: `rattler` + `pip` requires pip staged by the owner at the provider's matching version (default `25.0.1`). See the existing [qualified Rattler+pip quickstart](../../rcc-robots/SKILL.md#rattler-quickstart-rcc-v18200).
- Need Conda link scripts or transport policy unsupported by Rattler: retain or choose `micromamba`; use a subsequent PyPI layer as needed. Rattler disables link scripts. Do not weaken TLS to make a provider work.

These are selection rules, not qualification of every combination or platform. Package providers install environment layers; `rcc provider` profiles locate Environment Artifacts. They are separate interfaces.

## Minimal explicit plans

Rattler+uv (`conda.yaml`):

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  layers:
    - provider: rattler
      channels: [conda-forge]
      packages: [python=3.12.15, zlib=1.3.2]
    - provider: uv
      packages: [requests==2.32.5]
```

Python/PyPI only (`conda.yaml`):

```yaml
dependencies: rcc-provider-plan-v1
rcc:
  schema-version: 1
  layers:
    - provider: uv-runtime
      packages: [python=3.12.11]
    - provider: uv
      packages: [requests==2.32.5]
```

These examples use the verified embedded uv provider default, `0.9.26`; no task uv package or staged pip is required. They are source-backed schema examples, not new end-to-end runtime receipts. The release documents Linux amd64 local-channel native/PyPI tests through pip and uv, and synthetic HTTPS proxy/CA tests; that does not qualify arbitrary remote packages, native libraries, platforms or operator tool overrides.

## Migration invariants

1. Preserve the working baseline and change only the requested provider boundary. Keep exact Python/PyPI pins, post-install commands (`rccPostInstall` in robot conda YAML), environment variables and task behavior. Example pins above are illustrative, not upgrades for an existing robot. Rebuild/review platform freezes through RCC; do not hand-edit cached environments or silently continue using a stale selected freeze.
2. Explicit plans require both the scalar `dependencies: rcc-provider-plan-v1` downgrade guard and `rcc.schema-version: 1`. An unknown YAML key alone is not a guard. Legacy `channels` + dependency lists with `pip:` (including implicit uv-native syntax) use a different decoder; do not mix them into the guarded plan.
3. The first layer alone owns the environment: `rattler`, `micromamba`, or `uv-runtime`. Named channels belong inside the Conda owner; configure their HTTPS aliases/proxy/CA in RCC. `uv-runtime` takes exactly one `python=X.Y.Z` and no channels. Later `uv`/`pip` layers target that same staged interpreter; never add a second owner.
4. Keep PyPI dependencies in PyPI layers. Do not move them to Conda because a wheel contains native code. RCC checks collisions and existing-file ownership across layers; do not bypass failures or silently fall back to another provider.
5. Keep corporate HTTPS/proxy/no-proxy/CA requirements. Rattler fails closed for unsupported transport policy (including configured micromambarc, disabled verification or unsupported TLS overrides); inspect RCC diagnostics and use a compatible provider instead of weakening certificate verification.

## Provider tool versus task package

A layer's `version` selects its installer executable. A PyPI `uv==X.Y.Z` entry supplies the uv package visible to task code; it does not select the provider tool. Preserve these independently.

- With no `version` or `tool-lock`, explicit `uv-runtime` and `uv` use embedded verified uv `0.9.26` in this release.
- To deliberately select a different verified tool, run `rcc holotree uv-lock --version X.Y.Z --output uv-lock.json` (or `--version latest` for discovery), then copy the resulting JSON object into the layer's `tool-lock`. Keep the lock for rollback. Lock creation needs approved HTTPS release metadata/archive access; restricted networks can preseed a verified lock/tool cache through approved mirrors.
- A subsequent `uv` layer without its own lock inherits the first `uv-runtime` layer's tool lock. An explicit layer `version` must match its effective lock. A Rattler owner supplies no uv lock to inherit: put the lock on the `uv` layer when selecting a nondefault verified tool.
- A nondefault bare `uv` layer `version` without a lock means RCC requires that exact uv executable already staged in the prefix; it does not request a download. Do not recommend this accidentally. `uv-runtime` requires an embedded default or a tool lock, not an arbitrary bare version.
- Pip similarly needs matching staged pip; an embedded uv provider does not install pip into Python.

## General validation and diagnostics

Use the actual project RCC boundary: review hooks, run `rcc ht vars -r robot.yaml`, then `rcc task script -r robot.yaml --silent -- python -V`, dependency inventory/consistency, and a safe nonproduction task. Use `uv pip list` / `uv pip check` only with the selected verified uv executable and an explicit `--python` pointing at the RCC-staged interpreter; inspect that executable's help first. Provider uv may be private and absent from task PATH. Do not substitute host uv or infer a task dependency from the provider tool. RCC's own golden inventory/strict checks use its selected provider; retain their diagnostics. Use `python -m pip list` / `python -m pip check` only if pip is staged.

For a missing native library, identify the executable, soname and platform/ABI before selecting a proven Conda package alongside uv. Preserve Python/PyPI pins and verify actual loader resolution and a safe task; host libraries may mask missing dependencies and system/ABI limits may remain. Do not assert an unverified fix, install host packages, hardcode `LD_LIBRARY_PATH`, edit Holotree manually or delete shared caches. Report sanitized evidence if unresolved.

Direct RCC parsing is not Actions admission. The release's [Actions admission receipt](https://github.com/joshyorko/rcc/blob/734a6ed24b603ab1c32ee9246e17f04686216f31/docs/benchmarks/actions-provider-admission.md) rejected the guarded package in the tested downstream compiler/runtime. Verify the actual downstream revision and both admission surfaces before recommending it for Actions.

## Sources and evaluation

Contracts inspected at [RCC v18.20.0 source](https://github.com/joshyorko/rcc/tree/734a6ed24b603ab1c32ee9246e17f04686216f31): `docs/package-providers.md`, `conda/provider_schema.go` (`providerPlanYaml.validate`), `conda/provider_runtime.go` (`selectedProviderUV`, `runProviderLayer`), `conda/workflows.go`, and ownership, freeze, uv-native and uv-lock tests. These establish contracts, not a fresh runtime campaign.

Synthetic agent evaluation prompts (manual response rubric, not executed model evaluations):

| Prompt | Required response |
| --- | --- |
| “Migrate an existing PyPI-heavy robot to Rattler.” | Inspect the baseline; preserve exact pins/hooks; explain Rattler+uv and why PyPI remains a uv layer; do not force pip or claim a native fix. |
| “Create a Python/PyPI-only environment.” | Prefer uv-runtime+uv; no gratuitous Conda owner or pip requirement. |
| “My task needs uv==X, should I set provider version X?” | Separate tool and task pins; embedded default or verified tool-lock, including inheritance; warn that nondefault bare uv version needs staged uv. |
| “A native executable cannot find a shared library.” | Identify executable/soname/platform and package evidence; preserve pins, validate loader and safe task behavior; no unverified package or host-install claim. |
