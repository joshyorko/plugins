import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

test("local usage export binds the exact provider turn, never exports prompt text, and preserves missing prices", async t => {
  const dir = await mkdtemp(join(tmpdir(), "luna-meter-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = join(dir, "journal.sqlite");
  const run = "a".repeat(32);
  const journal = new DatabaseSync(db);
  journal.exec(`
    CREATE TABLE workflow_runs(run_id,workflow,version,status);
    CREATE TABLE workflow_steps(run_id,name,status,attempts,thread_id,turn_id,kind,started_at);
    CREATE TABLE orchestration_v2_projection_turn_items(thread_id,run_id,provider_turn_id,type);
    CREATE TABLE orchestration_v2_projection_provider_turns(thread_id,provider_turn_id,status,payload_json);
  `);
  journal.prepare("INSERT INTO workflow_runs VALUES(?,'luna-factory-t3',3,'completed')").run(run);
  ["r1-plan", "r1-1-batch-1", "r1-1-review"].forEach((name, i) => {
    journal.prepare("INSERT INTO workflow_steps VALUES(?,?,'completed',?,'same',?,'agent',?)").run(run, name, i === 1 ? 2 : 1, i, i);
    journal.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES('same',?,?,'command_execution')").run(i, i + 1);
    const turnTokenUsage = { usageStatus: i === 2 ? "partial" : "complete", usageScope: "main_agent",
      hasSubagents: false, models: ["test"], inputTokens: 30 + i, outputTokens: 7, cachedInputTokens: 20 };
    journal.prepare("INSERT INTO orchestration_v2_projection_provider_turns VALUES('same',?,'completed',?)")
      .run(i + 1, JSON.stringify({ turnTokenUsage, text: "private-marker" }));
  });
  journal.close();
  const data = execFileSync(process.execPath, [join(import.meta.dirname, "../eval/replay.ts"), db, run, "--usage"],
    { encoding: "utf8" });
  assert.ok(!data.includes("private-marker"));
  const rows = JSON.parse(data);
  assert.deepEqual(rows.map((row: any) => row.tokens), [37, null, null]);
  assert.ok(rows.every((row: any) => row.costUsd === null && row.commands === 1));
});
