# Qualify a new release

A release produces the same jobs for both models. Only independent evidence can move the local benchmark incumbent.

## Sub-features

- Freeze the oracle and the task list.
- Generate paired public jobs and prioritize known failures.
- Charge retries, reject regressions and recover an interrupted receipt.

## How to get to it (user POV)

Use the release CLI in a trusted evaluation directory. The driver exercises release and status without dispatching jobs.

## Driving it with the CLI

Preconditions

- Run the inspectable learning journey. Set `cli=plugins/luna-factory-t3/eval/league.ts`.

Run `node "$cli" freeze "$proof/fresh" "$proof/tasks.json" planned` and `node "$cli" release "$proof/fresh" new-model`. Verify six assignments and no hidden check commands. Read `node "$cli" status "$proof/fresh"` and confirm the initial generation.

For a metered trial, place the trusted observer exports described in [the protocol](../../../docs/experiments.md) in the lab. Run `node "$cli" compete "$proof/fresh" "$proof/event.json" "$proof/meter.json"` twice with identical files. Status must advance the event count only once. A regression retains the incumbent.

## Gotchas

The driver does not provide production meter exports. A missing charge cannot be inferred from a daily total. Changing the oracle or scorer requires a new freeze.
