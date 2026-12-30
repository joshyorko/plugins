import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { replayFactory } from "../eval/replay.ts";
import { runApprovedChecks } from "../workflows/lib/checks.ts";
import { disputeKey, inspectDispute } from "../workflows/lib/dispute.ts";
import { checkFailure } from "../workflows/lib/engine.ts";
import { sha256, stableJson } from "../workflows/lib/git.ts";
import { capturePatch, packetEvidence, renderPacket, reviewBrief } from "../workflows/lib/packet.ts";
import { finishRepository, freezeRepository } from "../workflows/lib/repository.ts";
import { withScratch } from "../workflows/lib/scratch.ts";

const predecessor = "1".repeat(32), owner = "2".repeat(32), fresh = "3".repeat(32), rival = "4".repeat(32);
const checkpoint = (run: string) => "luna-factory-t3/" + run + "/rounds/1";
const done = (value: unknown) => ({ outcome: "done", value });
const review = "r1-1-review", writer = "r1-1-batch-1";
const observation = "1842 characters";

// Synthetic native projection. Git, host commands, packet capture and proof bindings are real.
async function fixture(path: string, db: DatabaseSync) {
  const project = join(path, "project"), mode = join(path, "mode"), log = join(path, "calls");
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "--template=", "-qb", "main", project]);
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  const make = (value: string) => {
    writeFileSync(join(project, "result"), value + "\n");
    writeFileSync(join(project, "test"), Array.from({ length: 700 }, (_, i) => "check readable example " + i).join("\n") + "\nverify last record\n");
    git("add", "result", "test");
    git("commit", "-qm", "example");
    return git("rev-parse", "HEAD");
  };
  git("commit", "--allow-empty", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  const acceptance = [{ id: "A1", text: "The test covers the last record." }, { id: "A2", text: "The report fits." }];
  const paths = ["result", "test"];
  const checks = [{ id: "internal", argv: [process.execPath, "-e", "console.log('private signal')"] },
    { id: "size", argv: [process.execPath, "-e", `
      const fs = require("node:fs");
      fs.appendFileSync(process.argv[2], "x");
      const current = fs.readFileSync(process.argv[1], "utf8");
      if (fs.readFileSync("result", "utf8").trim() === "old" || current === "fail") {
        console.error("Receipt overflow at ${observation}"); process.exit(1);
      }
      console.log("receipt fits for " + current);`, mode, log] }];
  const predicates = [{ kind: "git.diff-check", id: "layout", criterion: "A1", baseCommit: base }];
  const store = new Map<string, any>();
  const key = "luna-factory/candidate/" + sha256(stableJson([project, "report"]));
  db.exec(`CREATE TABLE workflow_runs(run_id,workflow,version,status,ended_at,pauses,input_json,result_json);
    CREATE TABLE workflow_steps(run_id,name,kind,status,attempts,thread_id,turn_id,result_json);
    CREATE TABLE projection_projects(workspace_root,deleted_at,archived_at);
    CREATE TABLE workflow_store(key PRIMARY KEY,value_json);
    CREATE TABLE orchestration_v2_projection_turn_items(thread_id,run_id,type,payload_json);`);
  db.prepare("INSERT INTO projection_projects VALUES(?,null,null)").run(project);
  writeFileSync(mode, "original");
  let priorCommit = "", priorOwner: any, citation: any;
  for (const id of [predecessor, owner]) {
    const repaired = id === owner;
    git("switch", "--detach", "-q", base);
    const tip = make(repaired ? "new" : "old");
    git("switch", "-q", "main");
    const objective = repaired ? "Repair " + priorCommit + " after receipt overflow at " + observation : "Write a report";
    const input = { project, logicalKey: "report", base, generation: repaired ? 2 : 1, objective, acceptance,
      authorizedWritePaths: paths, checks, predicates, finish: "candidate" };
    const strategy = { mode: "feature", candidates: 1, directFirst: true, maxRounds: 1, maxAgentSteps: 2,
      reviewPacket: true, reviewChecks: ["size"], repairChecks: ["size"], ...(repaired ? { retryOf: predecessor } : {}) };
    const authority = sha256(stableJson({ version: 3, value: input, strategy }));
    const frozen = { ...await freezeRepository({ project, base, paths, generation: input.generation, authority }),
      directFirst: true, compactCorrection: true, boundedReview: true };
    const proof = await finishRepository(frozen, tip, predicates, id, "r1-1-verify");
    assert.equal(proof.status, "pass");
    const { commit, tree } = proof;
    const results = await runApprovedChecks(project, commit, checks);
    assert.equal(results.status, repaired ? "pass" : "false");
    const steps: Record<string, unknown> = { freeze: done(frozen), registration: priorOwner ?? null, reserve: true,
      "before-start": false, "r1-admit": false, [writer]: { status: "prepared" }, [writer + "-receive"]: done(commit),
      "r1-1-proof": done(proof), "r1-1-check": done(results), "r1-checkpoint": false };
    const decision: any = { status: "rejected", commit, tree };
    if (!repaired) decision.failure = checkFailure(results);
    else {
      const goal = JSON.stringify({ objective, criteria: acceptance, mode: "feature" });
      const prefix = reviewBrief(base, commit, goal, results, "") + packetEvidence(results.checks.slice(1), false);
      const patch = await capturePatch(project, base, commit, prefix);
      const { brief, receipt } = renderPacket(prefix, base, commit, patch);
      assert.ok(receipt && brief.includes("verify last record"));
      steps["r1-1-patch"] = JSON.stringify(done(patch)).slice(0, 8000) + "…";
      db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES(?,?,'user_message',?)")
        .run(review, "turn-" + review, JSON.stringify({ text: brief }));
      const criteria = [{ id: "A1", status: "pass", evidence: "test" },
        { id: "A2", status: "fail", evidence: "Receipt overflow at " + observation }];
      steps[review] = { head: commit, packetSha256: receipt, criteria };
      Object.assign(decision, { failure: sha256(stableJson(criteria)), reason: "A2 " + criteria[1].evidence, patch: patch.digest });
      citation = { owner, commit, criterion: "A2", check: "size", veto: decision.failure };
    }
    const agents = repaired ? [writer, review] : [writer];
    const result = { result: "exhausted", termination: "exhausted", incumbent: base, rounds: 1, agentSteps: agents.length };
    db.prepare("INSERT INTO workflow_runs VALUES(?,'luna-factory-t3',3,'completed',1,0,?,?)")
      .run(id, JSON.stringify({ input, strategy }), JSON.stringify(result));
    for (const [name, value] of Object.entries(steps)) {
      const agent = agents.includes(name);
      db.prepare("INSERT INTO workflow_steps VALUES(?,?,?,'completed',1,?,?,?)")
        .run(id, name, agent ? "agent" : "step", agent ? name : null, agent ? "turn-" + name : null, JSON.stringify(value));
    }
    priorCommit = commit;
    priorOwner = { runId: id, authority };
    store.set(checkpoint(id), stableJson({ ...priorOwner, round: 1, previous: base, incumbent: base, selected: null,
      decisions: [decision], charges: agents.map(step => ({ step })) }));
  }
  store.set(key, priorOwner);
  for (const entry of store) db.prepare("INSERT INTO workflow_store VALUES(?,?)").run(entry[0], JSON.stringify(entry[1]));
  writeFileSync(mode, "fresh");
  const { payload } = await inspectDispute(citation);
  const launch = async (reply: (args: any) => any, id = fresh, request = payload) => {
    const replay = await replayFactory((name, args) => {
      assert.equal(name, review);
      db.prepare("INSERT INTO workflow_steps VALUES(?,?,'agent','completed',1,?,?,?)")
        .run(id, name, "independent-" + id, "attempt-" + id, "{}");
      return reply(args);
    }, undefined, { store });
    return { ...replay, start: () => replay.run(request.input, request.strategy, id) };
  };
  return { project, db, base, key, store, git, mode, payload, citation, launch, calls: () => readFileSync(log, "utf8").length };
}

async function scenario(run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  await withScratch("dispute", async ({ path }) => {
    const home = process.env.T3CODE_HOME;
    mkdirSync(join(path, "userdata"));
    const db = new DatabaseSync(join(path, "userdata", "statev2.sqlite"));
    process.env.T3CODE_HOME = path;
    try { await run(await fixture(path, db)); }
    finally {
      db.close();
      if (home === undefined) delete process.env.T3CODE_HOME;
      else process.env.T3CODE_HOME = home;
    }
  });
}

function answer(args: any, status = "pass") {
  return { head: args.workspace.baseRef, packetSha256: args.brief.slice(-64),
    criteria: [{ id: "A1", status: "pass", evidence: "last record covered" }, { id: "A2", status, evidence: "new measurement" }] };
}

test("only one concurrent dispute can run fresh gates and review the unchanged full patch", () => scenario(async f => {
  const original = f.store.get(checkpoint(owner));
  const claims = f.store.get(f.key);
  const respond = (args: any) => {
    assert.equal(args.runtimeMode, "approval-required");
    assert.equal(args.thread, undefined);
    assert.equal(args.workspace.baseRef, f.citation.commit);
    assert.match(args.brief, /receipt fits for fresh/);
    assert.match(args.brief, /verify last record/);
    assert.doesNotMatch(args.brief, /1842 characters|private signal|receipt fits for original/);
    return answer(args);
  };
  const a = await f.launch(respond), b = await f.launch(respond, rival);
  const results = await Promise.all([a.start(), b.start()]);
  assert.deepEqual(results.map(r => r.result).sort(), ["blocked", "review"], JSON.stringify(results));
  const i = results.findIndex(r => r.result === "review");
  const winner = [a,b][i], result = results[i];
  assert.equal(f.calls(), 3);
  assert.equal(a.metadata.size + b.metadata.size, 1);
  assert.equal(result.agentSteps, 1);
  assert.deepEqual(result.dispute, f.payload.strategy.dispute);
  assert.equal(result.review.record.commit, f.citation.commit);
  assert.equal(result.review.record.proofs.length, 2);
  assert.equal(f.git("rev-parse", "HEAD"), f.base);
  assert.equal(f.git("rev-parse", "refs/luna-factory/progress/" + owner + "/r1-1-verify"), f.citation.commit);
  assert.equal(f.git("for-each-ref", "refs/luna-factory/kept", "refs/heads/luna-factory"), "");
  assert.equal(f.store.get(checkpoint(owner)), original);
  assert.deepEqual(f.store.get(f.key), claims);
  assert.deepEqual(await winner.start(), result);
  assert.equal(f.calls(), 3);
  assert.equal(f.store.get(disputeKey(owner)).runId, result.review.record.runId);
  winner.journal.delete(review);
  assert.equal((await winner.start()).result, "blocked");
}));

test("a binding second veto, unknown reviewer or current failed check cannot be retried", async () => {
  for (const reason of ["veto", "timeout", "fail", "bad-ack"]) await scenario(async f => {
    if (reason === "fail") writeFileSync(f.mode, "fail");
    const run = await f.launch(args => reason === "timeout" ? Error("timeout") : reason === "bad-ack"
      ? { ...answer(args), packetSha256: "0".repeat(64) } : answer(args, "fail"));
    const result = await run.start();
    assert.equal(result.result, ["timeout", "bad-ack"].includes(reason) ? "blocked" : "exhausted");
    const record = JSON.parse(f.store.get(checkpoint(fresh)));
    assert.equal(record.charges.length, reason === "fail" ? 0 : 1);
    assert.equal(record.dispute.veto, f.citation.veto);
    assert.equal(record.selected, null);
    assert.deepEqual(await run.start(), result);
    const again = await f.launch(() => assert.fail(), rival);
    assert.equal((await again.start()).result, "blocked");
    assert.equal(f.calls(), 3);
    assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews"), "");
  });
});

test("changed strategy, criteria, authority, stale host data or missing delivery fail before work", () => scenario(async f => {
  for (const change of [
    (p: any) => p.input.acceptance[1].text = "weakened",
    (p: any) => p.input.checks[0].argv[2] = "process.exit(0)",
    (p: any) => p.strategy.maxAgentSteps++,
    (p: any) => p.strategy.dispute.veto = "f".repeat(64),
    (p: any) => p.strategy.dispute.commit = f.base,
    (p: any) => p.strategy.dispute.owner = predecessor,
    (p: any) => p.strategy.dispute.criterion = "A1",
    (p: any) => p.strategy.dispute.check = "internal",
    (p: any) => p.strategy.dispute.authority = "f".repeat(64),
  ]) {
    const changed = structuredClone(f.payload);
    change(changed);
    const run = await f.launch(() => assert.fail(), fresh, changed);
    assert.equal((await run.start()).result, "blocked");
    assert.ok(!f.store.has(disputeKey(owner)));
  }
  f.db.prepare("UPDATE workflow_steps SET result_json=replace(result_json, 'fits for original', 'wrong') WHERE run_id=? AND name='r1-1-check'").run(owner);
  await assert.rejects(inspectDispute(f.citation), /passing host evidence/);
  f.db.prepare("UPDATE workflow_steps SET result_json=replace(result_json, 'receipt wrong', 'receipt fits for original') WHERE run_id=? AND name='r1-1-check'").run(owner);
  f.db.exec("DELETE FROM orchestration_v2_projection_turn_items");
  await assert.rejects(inspectDispute(f.citation), /packet/);
  assert.equal(f.calls(), 2);
}));

test("a changed pin, lost owner or ambiguous reviewer identity prevents staging", async () => {
  for (const fault of ["pin", "owner", "retry", "thread"]) await scenario(async f => {
    const run = await f.launch(args => {
      if (fault === "pin") f.git("update-ref", "refs/luna-factory/progress/" + owner + "/r1-1-verify", f.base);
      if (fault === "owner") f.store.delete(f.key);
      if (fault === "retry") f.db.prepare("UPDATE workflow_steps SET attempts=2 WHERE run_id=?").run(fresh);
      if (fault === "thread") f.db.prepare("UPDATE workflow_steps SET thread_id=? WHERE run_id=?").run(writer, fresh);
      return answer(args);
    });
    assert.equal((await run.start()).result, "blocked", fault);
    assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews"), "");
  });
});
