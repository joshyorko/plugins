# Compare archived runs

Compare independent task results on a matching set of objectives.

## Sub-features

- Score two Git subjects against one frozen task.
- Reject missing, repeated and incompatible rows.

## How to get to it (user POV)

Use the score and compare commands in the evaluation CLI.

## Driving it with the CLI

Preconditions

- Use the inspectable learning journey and a fresh pair of JSONL files. Set `cli=plugins/luna-factory-t3/eval/eval.ts`.

The driver compares the first failed and first accepted ledger changes directly. In an inspectable study, run `base=$(git -C "$proof/source" rev-parse HEAD)` and `head=$(jq -r 'select(.next.generation==1) | .after[] | select(.id=="0/ledger") | .candidate' "$proof"/league/*.json)`. Confirm the second subject differs from the base and inspect the change.

Run `node "$cli" score --manifest "$proof/tasks.json" --task ledger --candidate "$base" --arm before --out "$proof/before.jsonl"`. Repeat with `--candidate "$head" --arm after --out "$proof/after.jsonl"`. Run `node "$cli" compare --baseline "$proof/before.jsonl" --candidate "$proof/after.jsonl"` and check the joint success count against both results.

## Gotchas

Several valid and invalid candidates exist. A public pass alone earns no credit. A descriptive comparison never promotes a release.
