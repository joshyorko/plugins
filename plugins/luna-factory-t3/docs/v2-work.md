# Luna Factory T3 qualification

## Active V2 native runtime behavior

The current native definition registers as `luna-factory` version 2. The original version 1 and the previous `luna-factory-v2` version 2 remain registered for existing runs. The default report path invokes the previous fixed-proof report implementation. New candidate starts go through the current definition.

Candidate mode freezes the named branch, base, generation, authorized paths, optional `predicates` (defaulting to `[]`), approved `checks`, optional `route` (1–3 provider-agnostic model hops, defaulting to two `codex/gpt-6-luna/medium` hops), and optional `skipSemanticReview`. Each managed writer proposes a single commit on its exact assigned base. The receiver verifies its parent, reads the raw Git delta, checks literal paths and modes, and rebuilds the tree through a temporary index. Ordered operator-supplied `batches` start from accepted snapshots. The final commit contains the verified combined tree with the original base as its sole parent. Fixed proof binds the exact subject and reads whitespace attributes from the candidate index.

After `finishRepository` passes, `runApprovedChecks` executes each operator-approved `check.argv` directly from the workflow host process in a fresh detached worktree (`execFile` with `shell: false`, clean HEAD/status checks before and after, timeout with `SIGKILL`, and unconditional worktree removal + `git worktree prune`). Dirty side effects or spawn/timeout failures return `unknown`, record an unresolved attempt in `ConvergenceState`, and fail closed (`infrastructure-unknown`). Real non-zero exit codes return `false` and gate bounded repair along the next `route` hop through `v2/convergence.ts` (`decideAdmission` and `decideOutcome`) without spending a semantic verifier turn. If a repair reproduces the exact same candidate tree SHA or failure digest as the previous attempt, the run blocks immediately instead of burning another attempt.

When deterministic checks pass, setting `skipSemanticReview: true` stages the review directly bound to the deterministic checks digest once `decideOutcome` reports `converged`. Otherwise, a read-only `verify-semantic-` agent turn (`approval-required`, no shell execution) judges prose acceptance criteria against the commit diff and deterministic check summary, feeds its criterion evidence into `decideOutcome`, and binds both digests into `review.verification`. Run-scoped Git refs protect accepted batches and verification candidates while T3 can resume; staging a review releases those refs in the same Git transaction. Unsuccessful runs retain their checkpoints for diagnosis.

## Preserved adaptive convergence contract (ready for V3 integration)

`workflows/v2/convergence.ts` is the single convergence authority shared by legacy `luna-factory-v2` reports and current `luna-factory` v2 candidate runs, and preserves the full adaptive convergence contract (regression-tested in `tests/convergence.test.ts`) for V3 integration:

- **Generation & exact-subject evidence binding**: requires `truth: "true"` proof for every criterion at the exact generation and 40/64-hex Git subject; flags `stale-subject`, `stale-generation`, `conflicting-evidence`, `missing-proof`, and invalid objective contracts (`objective-contract`).
- **Dependency-aware READY task admission (`decideAdmission`)**: validates multi-wave `dependsOn` against each dependency's unique latest current-generation `verified` attempt at the exact current subject (`dependency-unverified`, `dependency-stale`, `dependency-failed`, `dependency-unknown`, `dependency-cancelled`, `prior-wave-active`, `wave-order`).
- **Authorized & disjoint write scope**: enforces canonical `isLiteralPath`, explicit authorization, intra-task and cross-task `overlapping-write-paths` (rejecting every conflicting task in the wave), and overlap blocking against unknown prior writers while leaving disjoint paths admittable.
- **Duplicate-work, identity, budget, and plateau replanning guards**: enforces `duplicate-work`, `duplicate-attempt`, `identity-conflict`, `attempt-order`, `wave-budget-exhausted`, `repair-budget-exhausted`, and stalled-progress plateau rules (`plateau-diagnosis-required`, `plateau-approach-not-distinct`, `plateau-replan-exhausted`).
- **Fail-closed disposition & abstention (`decideOutcome`)**: distinguishes `cancelled`, `stopped`, `converged`, `in-progress`, `authority-blocked`, `exhausted`, `semantic-failure`, `infrastructure-unknown` (including `writer-cessation:*` obligations), and `quiescent`.

## Native T3 runtime gaps (preserved fail-closed, not silently dropped)

Current V2 behavior is **not** equivalent to full V3 adaptive multi-agent orchestration. The following capabilities remain explicitly bounded by native T3 runtime limits and deferred V3 work:

- **Dynamic adaptive DAG decomposition**: current V2 executes static operator-supplied `batches` plus bounded linear repair/escalation along `route[]`. Live adaptive owner-driven decomposition into dynamic multi-wave READY tasks and a Decisions API are deferred to V3 while their admission/outcome contract stays intact and tested in `workflows/v2/convergence.ts`.
- **Writer confinement & descendant-cessation proof**: T3 supplies no workflow-enforced tool allowlist, hostile-agent confinement, or OS process-tree descendant-cessation proof for unknown writers. Current V2 fails closed on unknown writer or check outcomes (`writer-cessation:*` -> `infrastructure-unknown`) and enforces write boundaries on the rebuilt Git tree at receive time.

## Trust and retention

The workflow requires trusted local repositories and the existing T3 and provider permissions. `runApprovedChecks` runs approved `argv` under the T3 workflow host process in a detached Git worktree—it replaces LLM test narration with real OS exit codes and SHA-256 output digests, but it is **not** hostile-code sandboxing. Check the project's worktree setup and approved commands before dispatch. A worktree shares Git objects and refs with its repository.

The workflow stages a local review in `refs/luna-factory/`. A native run must finish with that exact review before an operator can keep it. The operator acts through the installed review command. There is no workflow-to-Git auto-approval. T3's run result is a completion check. It is not a human identity assertion or part of the Git transaction. Cancelling a run prevents a successful completed review from authorizing keep. Use Git discard to revoke a staged review, including one left by a cancelled run. Git owns the atomic decision between discard and keep.

The first keep verifies the frozen source ref, staged candidate, and review in the transaction that creates the branch and receipt. A retry recognizes success only when the exact branch and receipt are both present. Local users or processes with repository access can change Git state outside this contract. The workflow does not publish or merge.

## Earlier literal-proposal checkpoint

On Dakota NVIDIA, native run `cf40f99fc3b6cf27b64ae6d90dde271f` returned a single replacement using the existing authenticated Codex provider. Prototype receiver `4ad5925b60d2ade2d73cff69866b8c11246115e7` verified candidate `198c563dcefbc728325d0dca4ef93b415cee9911`. The later keep exercise at `e95367efc050b9570757fb944391673493d249b2` verified the retained disposable ref and exact replay after an operator relayed Josh's approval. A direct native human identity assertion was unproved. The installed review command uses explicit operator execution for the Git decision.

The subsequent literal-proposal checkpoint at `4ba77bdb90e24ad50427f3cca209ec0946939d93` staged a completed review on Dakota NVIDIA. The operator command continues to read its single-path review format. The expanded workflow uses the same canonical V2 ID and produces repository review records. The original V1 and separately named fixed-report V2 definitions retain their existing run contracts.
