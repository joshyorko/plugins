# Synthetic queue recovery validation

Use this as a release-pinned offline smoke and a cutover checklist for a legacy producer/consumer queue. It uses synthetic identities and the published `actions-work-items` wheel only. The selected source is tag `actions-work-items-0.6.1` at `94e9831c63b12464c6cf1443a0f81a1f487f1663` (PR #395: `#391` ordinary DocumentDB orphan recovery fix, SQLite reconciliation hardening, and public `ClaimRejected` export).

## Audit before mapping

Audit a synthetic `sample` producer, worker, and reporter with explicit input and output queues, a `reset_failed.py` script, and a `publish_outbox.py` script. Compare the immutable expected manifest `sample-01` through `sample-04` against the input, retry records, outbox, and destination receipts.

| Legacy observation | Plan for an eligible new queue |
| --- | --- |
| `sample-01` failed before any effect. `reset_failed.py` rewrites the status and schedules another attempt. | Bind the stable key and input schema on submission. Use a reviewed retry with bounded policy and verify that the new claim advances the fence. |
| `sample-02` has an expired reservation. The process may have written to the destination. | Keep the operation in review. Require conclusive evidence for that attempt and final inactivity before resolving it. |
| `sample-03` has one destination receipt and an unacknowledged outbox row. | Bind the delivery to its attempt. Simulate a resend with the same delivery ID and verify the destination deduplicates it. Verify the receipt before acknowledging. |
| `sample-04` appears in the expected manifest with no ledger entry. | Report it as missing during reconciliation and keep the accounting gate closed until reviewed. |

Keep original queue and adapter ownership explicit. Map only new, eligible operations with stable business keys into a fresh queue enrolled through `open_recovery_queue`; the enrolled queue must be empty. Stop and back up old writers plus the database and attachment store before cutover. Do not rewrite populated queues, drop legacy IDs, or route around unresolved effects. Keep classic `robocorp.workitems`, `RPA.Robocorp.WorkItems`, and custom-adapter flows on their existing path unless their owner separately validates a migration. File, Yorko, and arbitrary custom adapters retain ordinary queue use but are not recovery-enrollment backends. Preserve attachment bytes and references with the old store or an independently retained artifact store; record and compare their digests. A recovery receipt digest is evidence binding, not a copy of the attachment or proof of a remote effect.

## Offline wheel validation

Use Python 3.12, Git, `sha256sum`, and a host pip that supports `--python`. The example and tests run against the verified wheel in a fresh environment.

```sh
set -eu
recovery_tmp=$(mktemp -d)
sdk_python="$recovery_tmp/venv/bin/python"
sdk_src="$recovery_tmp/actions"
sdk_wheel="$recovery_tmp/actions_work_items-0.6.1-py3-none-any.whl"
python3.12 -m venv --without-pip "$recovery_tmp/venv"
python3 -m pip --python "$sdk_python" download --index-url https://pypi.org/simple \
  --only-binary=:all: --no-deps --dest "$recovery_tmp" actions-work-items==0.6.1
printf '%s  %s\n' 8cf1bfa0358ec370aad2041077aa7ef9b009925f9d5e99a5866329782ad313a9 "$sdk_wheel" | sha256sum -c -
python3 -m pip --python "$sdk_python" install "$sdk_wheel" pytest==9.2.0 pytest-asyncio==1.5.0
git clone --filter=blob:none --no-checkout --depth=1 --branch actions-work-items-0.6.1 \
  https://github.com/joshyorko/actions.git "$sdk_src"
git -C "$sdk_src" sparse-checkout set work-items
git -C "$sdk_src" checkout --detach 94e9831c63b12464c6cf1443a0f81a1f487f1663
"$sdk_python" - <<'PY'
from importlib.metadata import version
from actions.work_items import ClaimRejected
from actions.work_items.recovery import open_recovery_queue
from actions.work_items.reconciliation import reconcile_page

assert version("actions-work-items") == "0.6.1"
print(ClaimRejected.__module__, open_recovery_queue.__module__, reconcile_page.__module__)
PY
"$sdk_python" "$sdk_src/work-items/examples/recover_operation.py"
"$sdk_python" -m pytest -q \
  "$sdk_src/work-items/tests/work_items_tests/test_recovery.py" \
  "$sdk_src/work-items/tests/work_items_tests/test_reconciliation.py" \
  "$sdk_src/work-items/tests/work_items_tests/test_attachment_paths.py" \
  "$sdk_src/work-items/tests/work_items_tests/test_workitems_compat_api.py"
```

Observed on Python 3.12.3: installed version `0.6.1`; published wheel SHA-256 `8cf1bfa0358ec370aad2041077aa7ef9b009925f9d5e99a5866329782ad313a9` (public `ClaimRejected` export verified). The offline example printed one expected operation, two attempts, one failed delivery followed by one acknowledged delivery, `complete=true`, `success_guard_met=true`, no missing/unexpected/stranded work, and `duplicates=0`; selected upstream tests passed: **43 passed** (26 recovery/reconciliation, 17 attachment/compatibility). Pytest emitted an upstream `pytest-asyncio` fixture-loop-scope deprecation warning. No queue service, credentials, business data, or AWS endpoint was used. The example's temporary SQLite database and receipt are deleted when it exits. The attachment tests cover safe SDK attachment handling; they do not prove an old production attachment store was migrated, so compare the recorded byte digests during any real cutover.

## Cutover acceptance

Require all of these checks before enabling native recovery for a queue:

1. The old worker set is quiesced; a consistent backup includes its database and attachment store; the target recovery queue is fresh and empty. The expected manifest and stable business keys are retained for reconciliation and rollback.
2. Competing workers cannot own the same active claim; stale/expired claims cannot complete after takeover; retry/replay is durable, bounded, idempotent, and advances the attempt fence. Original and resolved attempt history remains inspectable.
3. If an external effect is uncertain, keep the operation in review until a trusted probe establishes final inactivity and verifies conclusive effect evidence for the exact operation and attempt. A heartbeat timeout or digest by itself is insufficient.
4. Reconciliation accounts for every expected key, including duplicate, missing, unexpected, failed, and unpublished cases. Repair produces durable delivery records. Simulate send-then-crash and lost-ack replay; the destination independently verifies the receipt and deduplicates by delivery ID while rejecting stale attempt sequences. Count destination acknowledgments separately from successful business outcomes.
5. Compare attachment inventory and byte digests, source/parent IDs, and evidence references across the cutover. Keep the old backup and post-cutover ledger/outbox/receipts available through rollback review; never lower a schema marker or restore stale state over newer evidence.

## Service and DocumentDB qualification boundaries

The offline run covers local SQLite recovery and ordinary compatibility paths. The [tagged release CI](https://github.com/joshyorko/actions/actions/runs/50507858953) ran the service and Floci gates on the same `0.6.1` wheel digest. The service gate creates disposable Redis, MongoDB replica-set, and PostgreSQL fixtures for cross-client, crash, and restart checks. The Floci gate checks local provisioning and standalone MongoDB's refusal to enroll. Use a disposable environment with Docker and Python 3.12 with `ensurepip` to reproduce those gates.

```sh
cd "$sdk_src"
python3.12 work-items/scripts/verify_recovery_services.py --pull-images \
  --wheel "$sdk_wheel" --evidence-dir "$recovery_tmp/recovery-services"
python3.12 work-items/scripts/verify_floci_recovery.py --pull-images \
  --wheel "$sdk_wheel" --evidence-dir "$recovery_tmp/recovery-floci"
```

Neither MongoDB replica-set tests nor Floci qualify native AWS DocumentDB. That requires a separately authorized disposable AWS cluster and owner-run acceptance for the exact engine/driver/TLS settings: sequential index setup and empty/populated enrollment behavior; contention and crash boundaries; transaction rollback and primary failover during commit; ambiguous acknowledgment replay; destination deduplication; multi-page accounting; and backup/restore reconciliation. Record every passed, failed, and untested cell before enabling recovery. No AWS qualification was performed by this recipe.

## Pinned references

- [0.6.1 package and adapter support](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/README.md)
- [Recovery workflow, migration/rollback, backend matrix, and AWS gate](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/docs/recovery.md)
- [Offline recovery example](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/examples/recover_operation.py)
- [Recovery tests](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/tests/work_items_tests/test_recovery.py) and [reconciliation tests](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/tests/work_items_tests/test_reconciliation.py)
- [Attachment tests](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/tests/work_items_tests/test_attachment_paths.py) and [classic API compatibility tests](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/tests/work_items_tests/test_workitems_compat_api.py)
- [Local service gate](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/scripts/verify_recovery_services.py) and [Floci gate](https://github.com/joshyorko/actions/blob/actions-work-items-0.6.1/work-items/scripts/verify_floci_recovery.py)
- [AWS DocumentDB transaction constraints](https://docs.aws.amazon.com/documentdb/latest/developerguide/transactions.html) and [functional differences](https://docs.aws.amazon.com/documentdb/latest/developerguide/functional-differences.html)
