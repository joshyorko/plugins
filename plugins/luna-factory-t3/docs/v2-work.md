# Luna Factory T3 qualification

## Candidate contract

The current native definition registers as `luna-factory` version 2. The original version 1 and the previous `luna-factory-v2` version 2 remain registered for existing runs. The default report path invokes the previous fixed-proof report implementation. New candidate starts go through the current definition.

Candidate mode freezes the named branch, base, generation, authorized paths and approved test commands. Each managed writer proposes a single commit on its exact assigned base. The receiver verifies its parent, reads the raw Git delta, checks literal paths and modes, and rebuilds the tree through a temporary index. Ordered batches start from accepted snapshots. The final commit contains the verified combined tree with the original base as its sole parent. Fixed proof binds the exact subject and reads whitespace attributes from the candidate index. Definite failures allow one repair. Run-scoped Git refs protect accepted batches and the verification candidate while T3 can resume. Staging a review releases those refs in the same Git transaction. Unsuccessful runs retain their checkpoints for diagnosis.

The commit-ID receipt uses the V1 managed-checkout approach and avoids sending source file contents through T3 structured output. V2 runs deterministic Git verification in the workflow engine. It sends only the operator-approved test commands to a separate T3 worktree using the existing managed runtime checked out at the exact candidate. The verifier's reported exits and semantic judgments are trusted under the current T3 development model. The review binds that receipt and the fixed Git proof digests. The operator can inspect the actual diff and T3 test activity before retention.

## Trust and retention

The workflow requires trusted projects and the existing T3 and Codex permissions. Check the project's worktree setup before dispatch. A worktree shares Git objects and refs with its repository. T3 supplies no workflow-enforced tool allowlist, hostile-agent confinement, or descendant-cessation proof. The receiver enforces the boundary on the Git tree it accepts.

The workflow stages a local review in `refs/luna-factory/`. A native run must finish with that exact review before an operator can keep it. The operator acts through the installed review command. There is no workflow-to-Git auto-approval. T3's run result is a completion check. It is not a human identity assertion or part of the Git transaction. Cancelling a run prevents a successful completed review from authorizing keep. Use Git discard to revoke a staged review, including one left by a cancelled run. Git owns the atomic decision between discard and keep.

The first keep verifies the frozen source ref, staged candidate, and review in the transaction that creates the branch and receipt. A retry recognizes success only when the exact branch and receipt are both present. Local users or processes with repository access can change Git state outside this contract. The workflow does not publish or merge.

## Earlier literal-proposal checkpoint

On Dakota NVIDIA, native run `cf40f99fc3b6cf27b64ae6d90dde271f` returned a single replacement using the existing authenticated Codex provider. Prototype receiver `4ad5925b60d2ade2d73cff69866b8c11246115e7` verified candidate `198c563dcefbc728325d0dca4ef93b415cee9911`. The later keep exercise at `e95367efc050b9570757fb944391673493d249b2` verified the retained disposable ref and exact replay after an operator relayed Josh's approval. A direct native human identity assertion was unproved. The installed review command uses explicit operator execution for the Git decision.

The subsequent literal-proposal checkpoint at `4ba77bdb90e24ad50427f3cca209ec0946939d93` staged a completed review on Dakota NVIDIA. The operator command continues to read its single-path review format. The expanded workflow uses the same canonical V2 ID and produces repository review records. The original V1 and separately named fixed-report V2 definitions retain their existing run contracts.
