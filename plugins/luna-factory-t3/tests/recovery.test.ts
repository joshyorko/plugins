import assert from "node:assert/strict";
import { execFileSync, fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";

const worker = join(import.meta.dirname, "fixtures/restart.ts");
const id = "8".repeat(32);
const writer = "r1-1-batch-1", reviewer = "r1-1-review";
const staged = "refs/luna-factory/candidates/" + id;

// The fixture owns the database. A killed boot leaves only its private leaf for fixture teardown.
function bootEnvironment(database: string) {
  const leaf = mkdtempSync(database + ".tmp-");
  return { ...process.env, TMPDIR: leaf, TMP: leaf, TEMP: leaf, TEMPDIR: leaf };
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "luna-crash-"));
  const project = join(dir, "repo");
  const path = join(dir, "t3.sqlite");
  const db = new DatabaseSync(path);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-qb", "main", "--template=", project]);
  git("config", "core.hooksPath", "/dev/null");
  git("config", "core.logAllRefUpdates", "always");
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(project, "value"), "one\n");
  git("add", "value");
  git("commit", "-qm", "initial");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(project, "value"), "two\n");
  git("add", "value");
  const proposal = git("commit-tree", git("write-tree"), "-p", base, "-m", "proposal");
  git("restore", "--staged", "--worktree", "value");
  const input = { project, base, logicalKey: "restart", generation: 1, finish: "candidate",
    objective: "Update value", acceptance: [{ id: "A1", text: "value is two" }], authorizedWritePaths: ["value"],
    checks: [{ id: "value", argv: [process.execPath, "-e", "require('assert').equal(require('fs').readFileSync('value','utf8').trim(),'two')"] }] };
  const strategy = { mode: "feature", maxRounds: 1, candidates: 1, maxAgentSteps: 2, directFirst: true };
  db.exec("CREATE TABLE workflow_runs(payload TEXT,store TEXT,result TEXT); CREATE TABLE workflow_steps(name TEXT PRIMARY KEY,result TEXT);");
  db.prepare("INSERT INTO workflow_runs VALUES(?, '[]', NULL)").run(JSON.stringify({ id, input, strategy, proposal }));
  const boot = (cut = "", review = "pass") => {
    const p = spawnSync(process.execPath, [worker, path, cut, review], {
      env: bootEnvironment(path), encoding: "utf8", timeout: 20_000,
    });
    if (p.error) throw p.error;
    if (cut) { assert.equal(p.signal, "SIGKILL", p.stderr + p.stdout); return; }
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
  };
  const calls = () => existsSync(path + ".calls") ? readFileSync(path + ".calls", "utf8").trim().split("\n") : [];
  const publications = () => readFileSync(join(project, ".git/logs", staged), "utf8").trim().split("\n").length;
  const replaceCharges = (modify: (charges: { step: string }[]) => void) => {
    const state = new Map<string, string>(JSON.parse(String(db.prepare("SELECT store FROM workflow_runs").get()!.store)));
    const key = "luna-factory-t3/" + id + "/rounds/1";
    const round = JSON.parse(state.get(key)!);
    modify(round.charges);
    state.set(key, JSON.stringify(round));
    db.prepare("UPDATE workflow_runs SET store=?").run(JSON.stringify([...state]));
  };
  return { db, path, project, git, base, proposal, calls, publications, boot, replaceCharges };
}

for (const cut of ["after:freeze", "after:reserve", "before:r1-1-batch-1-receive", "before:r1-1-proof",
  "before:r1-1-check", "after:r1-1-check", "after:" + reviewer, "after:r1-checkpoint"]) {
  test("restart resumes only missing work across " + cut, t => {
    const f = fixture(t);
    f.boot(cut);
    const result = f.boot();
    assert.equal(result.result, "review");
    assert.equal(result.agentSteps, 2);
    assert.equal(f.git("show", staged + ":value"), "two");
    assert.equal(f.git("rev-parse", staged + "^"), f.base);
    assert.deepEqual(f.boot(), result);
    assert.deepEqual(f.calls(), [writer, reviewer]);
    assert.equal(f.publications(), 1);
  });
}

test("an unacknowledged writer is never dispatched twice, even after an unrelated store change", t => {
  const f = fixture(t);
  f.boot("before:" + writer);
  assert.equal(f.boot().result, "quiescent");
  const store = JSON.parse(String(f.db.prepare("SELECT store FROM workflow_runs").get()!.store));
  f.db.prepare("UPDATE workflow_runs SET store=?").run(JSON.stringify([...store, ["unrelated", 1]]));
  assert.equal(f.boot().result, "quiescent");
  assert.deepEqual(f.calls(), [writer]);
  f.db.prepare("UPDATE workflow_steps SET result=? WHERE name=? AND result IS NULL")
    .run(JSON.stringify({ outcome: "done", value: { status: "proposed", commit: f.proposal } }), writer);
  assert.equal(f.boot().result, "review");
  assert.deepEqual(f.calls(), [writer, reviewer]);
  assert.equal(f.publications(), 1);
});

test("a lost reviewer failure waits without inference until the original turn resolves", t => {
  const f = fixture(t);
  f.boot("before:" + reviewer, "failed");
  assert.deepEqual(f.calls(), [writer, reviewer]);
  const writes = f.db.prepare("SELECT result FROM workflow_steps WHERE name=?");
  assert.equal(writes.get(reviewer)!.result, null);
  for (let i = 0; i < 3; i++) assert.equal(f.boot().result, "quiescent");
  assert.equal(writes.get("r1-checkpoint"), undefined);
  f.db.prepare("UPDATE workflow_steps SET result=? WHERE name=? AND result IS NULL")
    .run(JSON.stringify({ outcome: "failed", reason: "cancelled" }), reviewer);
  assert.equal(f.boot().result, "blocked");
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), [writer, reviewer]);
  assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews"), "");
});

for (const cut of ["after:" + reviewer, "before:r1-checkpoint", "after:r1-checkpoint"]) {
  test("recorded reviewer failure is terminal across " + cut, t => {
    const f = fixture(t);
    f.boot(cut, "failed");
    const result = f.boot();
    assert.equal(result.result, "blocked");
    assert.deepEqual(f.boot(), result);
    const store = new Map(JSON.parse(String(f.db.prepare("SELECT store FROM workflow_runs").get()!.store)));
    const round = JSON.parse(String(store.get("luna-factory-t3/" + id + "/rounds/1")));
    assert.equal(round.selected, null);
    assert.equal(round.charges.length, 2);
    assert.deepEqual(f.calls(), [writer, reviewer]);
    assert.equal(f.git("for-each-ref", staged), "");
  });
}

async function race(path: string) {
  const children = [0, 1].map(() => fork(worker, [path, "race"], {
    env: bootEnvironment(path), silent: true, timeout: 20_000,
  }));
  const results = children.map(async child => {
    let out = "", err = "";
    child.stdout!.on("data", data => out += data);
    child.stderr!.on("data", data => err += data);
    const [status] = await once(child, "close");
    assert.equal(status, 0, err);
    return JSON.parse(out).result;
  });
  await Promise.all(children.map(child => once(child, "message", { signal: AbortSignal.timeout(15_000) })));
  children.forEach(child => child.send("resume"));
  return (await Promise.all(results)).sort();
}

test("two cold recoveries compete for one missing review and publish once", async t => {
  const f = fixture(t);
  f.boot("admit:" + reviewer);
  assert.deepEqual(f.calls(), [writer]);
  assert.deepEqual(await race(f.path), ["quiescent", "review"]);
  assert.equal(f.boot().result, "review");
  assert.deepEqual(f.calls(), [writer, reviewer]);
  assert.equal(f.publications(), 1);
});

test("two recoveries after a lost Git publication acknowledgment cannot create a second review or keep", async t => {
  const f = fixture(t);
  f.boot("before:stage-review");
  const commit = f.git("rev-parse", staged);
  assert.deepEqual(await race(f.path), ["review", "review"]);
  const result = f.boot();
  assert.equal(result.review.record.commit, commit);
  assert.deepEqual(f.boot(), result);
  assert.equal(f.publications(), 1);
  assert.equal(f.git("rev-parse", "HEAD"), f.base);
  assert.equal(f.git("for-each-ref", "refs/heads/luna-factory/"), "");
  assert.deepEqual(f.calls(), [writer, reviewer]);
});

test("a missing review step cannot reopen a durable failed checkpoint", t => {
  const f = fixture(t);
  f.boot("after:r1-checkpoint", "failed");
  f.db.prepare("DELETE FROM workflow_steps WHERE name=?").run(reviewer);
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), [writer, reviewer]);
  assert.equal(f.git("for-each-ref", staged), "");
});

for (const lost of [writer, reviewer]) {
  test("a sealed round cannot redispatch a missing " + lost + " even if its charge is lost", t => {
    const f = fixture(t);
    f.boot("after:r1-checkpoint", "failed");
    f.replaceCharges(charges => charges.splice(charges.findIndex(c => c.step === lost), 1));
    f.db.prepare("DELETE FROM workflow_steps WHERE name=?").run(lost);
    assert.equal(f.boot().result, "blocked");
    assert.deepEqual(f.calls(), [writer, reviewer]);
    assert.equal(f.git("for-each-ref", staged), "");
  });
}

for (const defect of ["omitted", "duplicate", "substituted"]) {
  test("a journaled review cannot qualify with " + defect + " charges", t => {
    const f = fixture(t);
    f.boot("after:stage-review");
    const ref = f.git("rev-parse", staged);
    f.replaceCharges(charges => {
      if (defect === "omitted") charges.pop();
      if (defect === "duplicate") charges[1] = charges[0];
      if (defect === "substituted") charges[1].step = "r1-1-check";
    });
    assert.equal(f.boot().result, "blocked");
    assert.deepEqual(f.calls(), [writer, reviewer]);
    assert.equal(f.git("rev-parse", staged), ref);
    assert.equal(f.publications(), 1);
  });
}

test("a stale legacy cursor cannot make the same failed review billable again", t => {
  const f = fixture(t);
  f.boot("after:r1-checkpoint", "failed");
  const state = new Map<string, unknown>(JSON.parse(String(f.db.prepare("SELECT store FROM workflow_runs").get()!.store)));
  state.set("luna-factory-t3/" + id + "/latest", 0);
  f.db.prepare("UPDATE workflow_runs SET store=?").run(JSON.stringify([...state]));
  f.db.prepare("DELETE FROM workflow_steps WHERE name=?").run(reviewer);
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), [writer, reviewer]);
});

test("a stale review cannot win by replacing the result under an existing checkpoint", t => {
  const f = fixture(t);
  f.boot("after:r1-checkpoint", "failed");
  const head = f.git("rev-parse", "refs/luna-factory/progress/" + id + "/r1-1-verify");
  f.db.prepare("UPDATE workflow_steps SET result=? WHERE name=?").run(JSON.stringify({
    outcome: "done", value: { head, criteria: [{ id: "A1", status: "pass", evidence: "late approval" }] },
  }), reviewer);
  assert.equal(f.boot().result, "blocked");
  assert.equal(f.git("for-each-ref", staged), "");
  assert.deepEqual(f.calls(), [writer, reviewer]);
});

test("a journaled publication without its Git pin cannot claim a review on restart", t => {
  const f = fixture(t);
  f.boot("after:stage-review");
  f.git("update-ref", "-d", staged, f.git("rev-parse", staged));
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), [writer, reviewer]);
});

test("a switched source branch stops recovery before the first writer", t => {
  const f = fixture(t);
  f.boot("after:reserve");
  f.git("switch", "-qc", "other");
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), []);
});

test("a corrupted path list cannot switch ownership on restart", t => {
  const f = fixture(t);
  f.boot("after:r1-1-check");
  f.db.exec(`UPDATE workflow_steps SET result=json_set(result,'$.value.paths[0]','unrelated') WHERE name='r1-1-proof'`);
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), [writer]);
});

test("a missing Git proof pin cannot be substituted during cold review admission", t => {
  const f = fixture(t);
  f.boot("after:r1-1-check");
  f.git("update-ref", "refs/luna-factory/progress/" + id + "/r1-1-verify", f.base);
  assert.equal(f.boot().result, "blocked");
  assert.deepEqual(f.calls(), [writer]);
});
