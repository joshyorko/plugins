import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("local usage export binds the exact provider turn, never exports prompt text, and preserves missing prices", async t => {
  const dir = await mkdtemp(join(tmpdir(), "luna-meter-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = join(dir, "journal.sqlite");
  const run = "a".repeat(32);
  execFileSync("python3", ["-c", `
import json, sqlite3, sys
d=sqlite3.connect(sys.argv[1])
d.executescript("""
CREATE TABLE workflow_runs(run_id,workflow,version,status);
CREATE TABLE workflow_steps(run_id,name,status,attempts,thread_id,turn_id,kind,started_at);
CREATE TABLE orchestration_v2_projection_turn_items(thread_id,run_id,provider_turn_id,type);
CREATE TABLE orchestration_v2_projection_provider_turns(thread_id,provider_turn_id,status,payload_json);
""")
d.execute("INSERT INTO workflow_runs VALUES(?,'luna-factory-v3',3,'completed')",(sys.argv[2],))
for i,(name,n,stat) in enumerate([("r1-plan",1,"complete"),("r1-1-batch-1",2,"complete"),("r1-1-review",1,"partial")]):
    d.execute("INSERT INTO workflow_steps VALUES(?,?,'completed',?,'same',?,'agent',?)",(sys.argv[2],name,n,i,i))
    d.execute("INSERT INTO orchestration_v2_projection_turn_items VALUES('same',?,?,'command_execution')",(i,i+1))
    p=dict(usageStatus=stat,usageScope="main_agent",hasSubagents=False,models=["test"],inputTokens=30+i,outputTokens=7,cachedInputTokens=20)
    d.execute("INSERT INTO orchestration_v2_projection_provider_turns VALUES('same',?,'completed',?)",
              (i+1,json.dumps(dict(turnTokenUsage=p,text="private-marker"))))
d.commit()
`, db, run]);
  const data = execFileSync("python3", [join(import.meta.dirname, "../eval/telemetry.py"), db, run, "--usage"],
    { encoding: "utf8" });
  assert.ok(!data.includes("private-marker"));
  const rows = JSON.parse(data);
  assert.deepEqual(rows.map((row: any) => row.tokens), [37, null, null]);
  assert.ok(rows.every((row: any) => row.costUsd === null && row.commands === 1));
});
