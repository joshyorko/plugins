---
name: verify-luna-factory-t3
description: Drive the Luna Factory T3 evaluation CLI on isolated Git fixtures. Check a learning run, a challenger, new-model dispatch plans, cost attribution, or a staged native review.
---

# Verify Luna Factory T3

## Launch

Run from the plugin repository root. Use Git and Node 24 or later. The offline commands need no provider, installation, running server, or credentials. Each invocation creates its own Git repositories. Use a new evidence directory per run.

```sh
driver=plugins/luna-factory-t3/skills/verify-luna-factory-t3/scripts/drive.mjs
proof=plugins/luna-factory-t3/output/proof/drive-$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p plugins/luna-factory-t3/output/proof
```

## Doctor

```sh
"$driver" doctor
```

Require a zero exit and the expected Node version, Git version, and plugin root. Read the [feature map](features/README.md) before choosing a journey.

## Drive

```sh
"$driver" drive "$proof"
```

The CLI must complete a blocked promotion and three improvements, persist a receipt per competition, and generate a paired release plan without changing the incumbent. It checks the original branch, remote list and worktree status. For other entry points follow the feature map.

## Evidence

Inspect `actions.json` for commands, returns, stdout, stderr and the read-back of the final status. Compare `receipts.json` with the outcomes, prices and generations in those actions. The first challenger must lose despite a lower cost. Empty output, missing cases and an unreachable entry point are failures.

The offline driver uses real Git, real subprocess checks and a separate external oracle. It substitutes the T3 scheduler and agent answers and charges a synthetic fee per observed call. This verifies neither native registration nor provider cost, live permissions, cancellation or human review. Native proof requires a completed run with an exact staged review and independent rechecks.

## Cleanup

Each command receives a fresh temporary directory separate from the study, other commands and `$proof`. The driver cleans up the directories it allocated on success or failure and refuses to remove replacements. Confirm that both evidence files remain after exit. Never point the driver at an existing evidence directory or operate on a live project to create synthetic evidence.

## Helpers

[drive.mjs](scripts/drive.mjs) implements the two commands above. Use /maintain-verification-skill when a command, receipt format or mapped user journey changes.
