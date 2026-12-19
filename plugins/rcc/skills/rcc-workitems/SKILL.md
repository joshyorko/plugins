---
name: rcc-workitems
description: Use for RCC work item queues, robocorp.workitems, actions-work-items, producer/consumer flows, adapters, and durable business-operation recovery.
---

# RCC Work Items

Use this skill for work item queues, adapters, and producer/consumer/reporter automation.

## First Inspection

1. Map producer, consumer, reporter, input and output queues, queue setup, and storage for items, attachments, and evidence. Inspect `devdata/*.json`, dependency locks, adapter settings, index helpers, and local versus CI configuration. Record credential sources without exposing their values.
2. Audit task/action code and scripts for manual queue mutations, retry/reset and replay scheduling, lease or fence checks, effect receipts, outbox delivery, and accounting or activation gates.
3. In each actual RCC worker or action environment, verify the installed distribution version and import path, adapter and schema, relevant API availability, and backend topology and durability. Check the server separately when using managed Work Items. Use the [release evidence and wheel checks](references/recovery-validation.md) as a starting point.
4. Match each recovery need against the [version-matched SDK contract and compatibility matrix](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/docs/recovery.md) for the verified 0.6.1 release. Prefer native recovery for new eligible queues. Confirm the corresponding guide and release evidence for any other installed version before proposing adoption.
5. If RCC environment setup fails before code runs, switch to `$rcc-robots` and validate `robot.yaml`/`conda.yaml` first.

## Shared queue workers

Use [Fetch Repos Bot](https://github.com/joshyorko/fetch-repos-bot) as the reference scenario. Verify the revision under review against these rules before copying it. Older revisions split JSON files.

- The producer records expected repository identities and publishes one item per repository. Finish production before sizing a finite worker pool. For streaming producers require a completion signal. An empty queue alone cannot prove completion.
- Workers atomically reserve from one shared queue. A CI matrix sets worker count only. Use up to `min(max_workers, pending)` slots for a closed batch. Skip consumers on zero pending and still reconcile. Worker IDs identify logs and scratch directories. Never assign business records by worker index.
- On one host or in one CI job, point all RCC processes at the same absolute local SQLite database and attachment root outside `output/`. Give each worker an isolated checkout or scratch area and artifact directory. Launch consumers concurrently and join them before reporting.
- Across isolated ARC runners, use a qualified shared queue service and worker-accessible artifact storage. Copying a SQLite database into each job creates independent queues. If no service is available, use one job with local workers. Keep FileAdapter for explicit compatibility fixtures. Require a documented constraint before retaining static partitions.
- Set input and output queues explicitly for each role. During migration inspect launch scripts, matrix generation, environment files, task code, report aggregation and dashboards for shard assumptions. Remove JSON splitting and merging from shared-queue paths.
- Publish a verified archive reference or attachment per repository before reporting archive success. Preserve sanitized Robocorp logs by run, worker and attempt, including failures. Use Robot Utils for progress and safe messages. Keep final ZIP packaging independent of worker count.
- Reconcile the expected identities with item states and durable results. Distinguish missing, duplicate, failed and still-reserved items, including malformed inputs that emitted no output. Report completeness separately from success. Use the recovery contract below when restart or replay guarantees are required.

Acceptance requires overlapping consumers on uneven work, more items than workers, zero work, a malformed item and an interrupted worker. Check unique result identities, readable artifacts after worker exit and explicit accounting for unfinished claims. A green task exit alone is insufficient.

## Operating Rules

- Preserve producer/consumer/reporter queue wiring and ordinary item lifecycle. Keep classic `robocorp.workitems`, File, Yorko, and unsupported custom queues on their existing paths. Explicitly select FileAdapter for [local classic compatibility fixtures](references/workitems-adapters.md#local-upstream-sdk-compatibility-fixtures). FileSecrets is test-only.
- For eligible standalone queues, use the SDK's operation identity, fenced claims, reviewed retry or replay, independent publication and acknowledgment, and reconciliation where the backend supports them. Managed queues use the authorized Runtime service, with its own [version and deployment checks](../action-server/references/native-capabilities.md#work-items-recovery-compatibility).
- The application defines stable business identity and failure classification, retains and verifies effect evidence, and sends ambiguous outcomes to review. Require destination deduplication by delivery ID and reject older operation epochs at the destination. The SDK cannot guarantee exactly-once external effects.
- In multi-stage DocDB flows, write down the queue ladder and make every role's input and output queue explicit; avoid accidental `queue_output_output` collection chains.
- Use local SQLite for deterministic native recovery checks. Check the upstream [service and Floci CI workflow](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/.github/workflows/work_items_release.yml) for the exact backend conditions exercised. MongoDB replica-set tests and Floci provisioning leave AWS DocumentDB engine qualification open.
- When DocDB is the production state boundary, run helper scripts through an allowlisted RCC task such as `RunDocDBHelper` instead of direct host Python in CI.
- Keep committed DocDB env files local-only. Production jobs should set live queue names and credentials in job env, load secrets inside RCC, and avoid `-e devdata/env-docdb-*.json`.
- Release input items consistently with context managers or explicit done/fail APIs.
- Keep adapter contracts testable: reserve, release, payload load/save, file list/get/add/remove.
- Preserve safe provenance, failure category, timing, attempt history, and artifact references used by reporters and reconciliation.
- Do not hardcode live board, queue, or service IDs into committed sample env files.

## Migration

Inspect the existing queues, schema, writers, and attachment/evidence stores before changing configuration. Plan a dedicated empty enrollment scope and map the existing input and output wiring to it. Quiesce older and direct writers, take a consistent backup with attachments and evidence, and document rollback against a separate pre-enrollment copy. Keep the new ledger and delivery receipts for reconciliation before resuming external effects. Require [synthetic end-to-end acceptance](references/recovery-validation.md) on the intended topology before production activation.

## References

- `references/workitems-adapters.md`: classic Robocorp work items, `actions-work-items`, adapter contracts, local queues, DocDB queue env, and validation commands.
- `references/docdb-rpa-patterns.md`: production DocDB/MongoDB queue ladders, RCC helper boundary, CI matrix, retry/outbox, artifacts, observability, and tests.
- `../rcc/references/python-library-audit.md`: cross-source Python library map, work item example gaps, and source refresh workflow.
- `../rcc-robots/references/troubleshooting-validation.md`: work item failure triage and repo validation.
- `../rcc-robots/assets/templates/conda-workitems.yaml`: work item environment template.
- `../rcc-robots/assets/templates/hitl-assistant/`: starter robot with Assistant/work item structure.
- `../rcc/references/source-map.md`: source evidence for adapters and work item recipes.
