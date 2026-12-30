"""Reconcile one local V3 journal without exporting prompts, paths or tool output."""

import argparse
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path


def inspect(db, run):
    state = db.execute(
        "SELECT status FROM workflow_runs WHERE run_id=? AND workflow='luna-factory-v3' AND version=3", (run,)
    ).fetchone()
    if not state:
        raise ValueError("Expected one native V3 run")
    steps = []
    for name, status, attempts, thread, turn in db.execute(
        "SELECT name,status,attempts,thread_id,turn_id FROM workflow_steps "
        "WHERE run_id=? AND kind='agent' ORDER BY started_at,name", (run,)
    ):
        if not re.fullmatch(r"r\d+-(plan|\d+-(review|batch-\d+))", name):
            raise ValueError("Unknown V3 step format")
        counts = dict(db.execute(
            "SELECT type,count(*) FROM orchestration_v2_projection_turn_items "
            "WHERE thread_id=? AND run_id=? GROUP BY type", (thread, turn)
        ))
        turns = db.execute(
            "SELECT status,json_extract(payload_json,'$.turnTokenUsage') "
            "FROM orchestration_v2_projection_provider_turns WHERE thread_id=? AND provider_turn_id IN "
            "(SELECT provider_turn_id FROM orchestration_v2_projection_turn_items WHERE thread_id=? AND run_id=?)",
            (thread, thread, turn),
        ).fetchall()
        tokens = cached = model = None
        if status == "completed" and attempts == 1 and len(turns) == 1 and turns[0][0] == "completed":
            usage = json.loads(turns[0][1] or "{}")
            fields = [usage.get(k) for k in ("inputTokens", "outputTokens", "cachedInputTokens")]
            models = usage.get("models") or []
            if (usage.get("usageScope") == "main_agent" and usage.get("usageStatus") == "complete"
                    and usage.get("hasSubagents") is False and len(models) == 1
                    and isinstance(models[0], str) and re.fullmatch(r"[a-zA-Z0-9_./:@-]{1,160}", models[0])
                    and all(type(n) is int and n >= 0 for n in fields) and fields[2] <= fields[0]):
                tokens, cached, model = fields[0] + fields[1], fields[2], models[0]
        steps.append(dict(runId=run, step=name, status=status, attempts=attempts, model=model, tokens=tokens,
                          cachedInput=cached, costUsd=None, approvals=counts.get("approval_request", 0),
                          commands=counts.get("command_execution", 0), tools=counts.get("dynamic_tool", 0)))
    return dict(runId=run, status=state[0], steps=steps)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("run")
    parser.add_argument("--usage", action="store_true", help="emit the step array accepted by eval.ts usage")
    args = parser.parse_args()
    if not re.fullmatch("[0-9a-f]{32}", args.run):
        parser.error("Expected an exact T3 run ID")
    with closing(sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        result = inspect(db, args.run)
    print(json.dumps(result["steps"] if args.usage else result))


if __name__ == "__main__":
    main()
