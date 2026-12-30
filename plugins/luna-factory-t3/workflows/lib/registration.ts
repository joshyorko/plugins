import { homedir } from "node:os";
import { join } from "node:path";
import { runIdPattern, stableJson } from "./git.ts";

type Source = { project: string; authority: string; base: string; sourceRef: string; generation: number; paths: readonly string[] };

const hostDatabase = () => join(process.env.T3CODE_HOME || join(homedir(), ".t3"), "userdata", "statev2.sqlite");

export async function writerCheckout(project: string, run: string, name: string, database = hostDatabase()) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const row = db.prepare(`SELECT json_extract(t.payload_json,'$.worktreePath') AS path
      FROM workflow_steps s JOIN orchestration_v2_projection_threads t ON s.thread_id=t.thread_id
      JOIN projection_projects p ON t.project_id=p.project_id
      WHERE s.run_id=? AND s.name=? AND s.kind='agent' AND s.status='completed'
        AND json_extract(s.result_json,'$.status')='prepared' AND p.workspace_root=?`).get(run, name, project);
    if (typeof row?.path !== "string") throw Error("No completed writer checkout for this step.");
    return row.path;
  } finally {
    db.close();
  }
}

// T3's workflow API has no project list. Inspect the local projection read-only.
// Only the workflow store's atomic update can actually transfer the reservation.
export async function registration(run: string, source: Source, key: string,
  database = hostDatabase()) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    if (!db.prepare("SELECT 1 FROM workflow_runs WHERE run_id=? AND workflow='luna-factory-t3' AND version=3").get(run)) {
      throw Error("Cannot identify this T3 host. Check T3CODE_HOME and resume the same run.");
    }
    if (!db.prepare("SELECT 1 FROM projection_projects WHERE workspace_root=? AND deleted_at IS NULL AND archived_at IS NULL").get(source.project)) {
      throw Error("Register the exact Git root in T3, then resume this run. No objective reserved.");
    }
    const row = db.prepare("SELECT value_json FROM workflow_store WHERE key=?").get(key);
    if (!row) return null;
    const owner = JSON.parse(String(row.value_json));
    const id = owner?.runId;
    if (!runIdPattern.test(id) || id === run || owner.authority !== source.authority) return null;
    const previous = db.prepare("SELECT result_json FROM workflow_runs WHERE run_id=? AND workflow IN ('luna-factory-v3','luna-factory-t3') AND version=3 AND status='completed' AND ended_at IS NOT NULL AND pauses=0").get(id);
    if (!previous || stableJson(JSON.parse(String(previous.result_json))) !==
      stableJson({ result: "blocked", reason: "Planner unavailable." })) return null;
    const steps = db.prepare("SELECT name,kind,status,attempts,detail,thread_id,turn_id,environment_id,result_json FROM workflow_steps WHERE run_id=?").all(id);
    const plan = steps.find(s => s.name === "r1-plan");
    if (!plan || plan.kind !== "agent" || plan.status !== "failed" || plan.result_json !== null ||
        plan.detail !== "the agent could not be started: No project is registered at " + source.project + "." ||
        steps.some(s => s.attempts !== 1 || s.thread_id !== null || s.turn_id !== null || s.environment_id !== null ||
          (s !== plan && (s.kind !== "step" || s.status !== "completed")))) return null;
    const recorded = new Map(steps.map(s => [s.name, JSON.parse(String(s.result_json))]));
    const freeze = recorded.get("freeze");
    if (steps.length !== 6 || recorded.get("reserve") !== true || recorded.get("before-start") !== false ||
        recorded.get("r1-admit") !== false || recorded.get("r1-checkpoint") !== false || freeze?.outcome !== "done") return null;
    const { project, base, authority, generation, paths, sourceRef } = source;
    return stableJson(freeze.value) === stableJson({ project, base, authority, generation, paths, sourceRef }) ? id : null;
  } finally {
    db.close();
  }
}
