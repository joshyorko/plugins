// One process per boot. Reuse the T3 scheduler adapter, persisting only T3's
// run, step and store state. The parent observes calls independently.
import { appendFileSync } from "node:fs";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { replayFactory } from "../../eval/replay.ts";

const [path, cut, review] = process.argv.slice(2);
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;");
const { id, input, strategy, proposal } = JSON.parse(String(db.prepare("SELECT payload FROM workflow_runs").get()!.payload));
const kill = (point: string) => {
  if (point === cut) process.kill(process.pid, "SIGKILL");
};
const store = new Map<string, any>();
const journal = new Map<string, any>();
const save = db.prepare("INSERT INTO workflow_steps(name,result) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET result=excluded.result WHERE result IS NULL OR result=excluded.result");
const snapshot = db.prepare("UPDATE workflow_runs SET store=? WHERE store=?");
const quiescent = Symbol("in-flight or stale");

async function boot() {
  const run = db.prepare("SELECT result,store FROM workflow_runs").get()!;
  if (run.result) return JSON.parse(String(run.result));
  let previous = String(run.store);
  for (const [key, value] of JSON.parse(previous)) store.set(key, value);
  for (const { name, result } of db.prepare("SELECT name,result FROM workflow_steps").all()) {
    if (result === null) throw quiescent;
    journal.set(String(name), JSON.parse(String(result)));
  }
  if (cut === "race") {
    process.send!("ready");
    await once(process, "message");
  }
  journal.set = (name, value) => {
    kill("before:" + name);
    db.exec("BEGIN IMMEDIATE");
    const next = JSON.stringify([...store]);
    if (!save.run(name, JSON.stringify(value)).changes || !snapshot.run(next, previous).changes) {
      db.exec("ROLLBACK");
      throw quiescent;
    }
    db.exec("COMMIT");
    previous = next;
    kill("after:" + name);
    return Map.prototype.set.call(journal, name, value);
  };
  const host = await replayFactory((name, args) => {
    kill("admit:" + name);
    const reserved = db.prepare("INSERT OR IGNORE INTO workflow_steps(name) SELECT ? FROM workflow_runs WHERE store=? AND result IS NULL");
    if (!reserved.run(name, previous).changes) throw quiescent;
    appendFileSync(path + ".calls", name + "\n", { flush: true });
    if (name.endsWith("-batch-1")) return { status: "proposed", commit: proposal };
    if (!name.endsWith("-review")) throw Error("Unexpected dispatch: " + name);
    return review === "failed" ? null : { head: args.workspace.baseRef,
      criteria: [{ id: "A1", status: "pass", evidence: "Inspected the exact change" }] };
  }, undefined, { store, journal });
  const result = await host.run(input, strategy, id);
  db.prepare("UPDATE workflow_runs SET result=? WHERE result IS NULL AND store=?").run(JSON.stringify(result), previous);
  return result;
}

try {
  console.log(JSON.stringify(await boot()));
} catch (error) {
  if (error !== quiescent) throw error;
  console.log(JSON.stringify({ result: "quiescent" }));
} finally {
  db.close();
}
