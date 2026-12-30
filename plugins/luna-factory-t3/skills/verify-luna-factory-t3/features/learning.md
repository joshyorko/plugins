# Learn a cheaper route

Run the factory on a generated ledger, a repeated event stream and a retired file.

## Sub-features

- Reject cheaper work that misses an external requirement.
- Try removing one observed planning step at a time.
- Replay each new incumbent on the entire suite.

## How to get to it (user POV)

Run the learning command directly for an inspectable lab or use the driver for automatic cleanup.

## Driving it with the CLI

Preconditions

- The doctor passed. The proof directory does not exist.

Run `"$driver" drive "$proof"`. Read `jq '[.[].next.generation]' "$proof/receipts.json"`. Expect `[0,1,2,3]`.

To inspect a lab before cleanup, use `node plugins/luna-factory-t3/eval/learn.ts "$proof"` with a separate unused path. Read its ledger with `node plugins/luna-factory-t3/eval/league.ts status "$proof/league"`. Capture the report outside the lab before removing your disposable lab.

## Gotchas

The early public-only shortcut must fail two external checks. Prices are synthetic. The experiment pays for both arms and rejected trials.
