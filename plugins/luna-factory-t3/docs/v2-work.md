# Luna Factory T3 qualification

## Candidate contract

The current native definition registers as `luna-factory` version 2. The original version 1 and the previous `luna-factory-v2` version 2 remain registered for existing runs. The default report path invokes the previous fixed-proof report implementation. New candidate starts go through the current definition.

In candidate mode, the workflow freezes the named branch, base, file blob, generation, and authorized request before Luna runs. The proposer returns one bounded text field. Git plumbing writes literal bytes through a temporary index, creates a child of the exact base, and checks the resulting path and mode. The workflow runs fixed whitespace verification and the declared predicates. A definite check failure can trigger one repair. An unknown check outcome blocks review.

The review binds the candidate commit and tree to the frozen authority and proof digests. Fixed Git checks establish byte identity or whitespace properties. The operator judges the meaning and implications of the diff before keeping it.

## Trust and retention

This workflow uses the existing T3 and Codex trusted-development setup. The proposer runs in an approval-required T3 worktree with instructions to submit text only. A worktree shares Git objects and refs with its repository. T3 does not expose a workflow-enforced tool allowlist, hostile-agent confinement, or descendant-cessation proof. Use trusted repositories and check the effects of any T3 worktree setup before dispatch.

The workflow stages a local review in `refs/luna-factory/`. A native run must finish with that exact review before an operator can keep it. The operator acts through the installed review command. There is no workflow-to-Git auto-approval. T3's run result is a completion check. It is not a human identity assertion or part of the Git transaction. Cancelling a run prevents a successful completed review from authorizing keep. Use Git discard to revoke a staged review, including one left by a cancelled run. Git owns the atomic decision between discard and keep.

The first keep verifies the frozen source ref, staged candidate, and review in the transaction that creates the branch and receipt. A retry recognizes success only when the exact branch and receipt are both present. Local users or processes with repository access can change Git state outside this contract. The workflow does not publish or merge.

## Earlier live evidence

On Dakota NVIDIA, native run `cf40f99fc3b6cf27b64ae6d90dde271f` returned a single replacement using the existing authenticated Codex provider. Prototype receiver `4ad5925b60d2ade2d73cff69866b8c11246115e7` verified candidate `198c563dcefbc728325d0dca4ef93b415cee9911`. The later keep exercise at `e95367efc050b9570757fb944391673493d249b2` verified the retained disposable ref and exact replay after an operator relayed Josh's approval. A direct native human identity assertion was unproved. The installed review command uses explicit operator execution for the Git decision.
