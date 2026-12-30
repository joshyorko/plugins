import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { claim, registration } from "../workflows/lib/registration.ts";
import { sha256, stableJson } from "../workflows/lib/git.ts";
import { withScratch } from "../workflows/lib/scratch.ts";

const previous = "1".repeat(32), current = "2".repeat(32);
const digest = (payload: any) => sha256(stableJson({ version: 3, value: payload.input, strategy: payload.strategy }));

test("only the next authorized generation can succeed a terminal unreviewed failure", async () => {
  await withScratch("owner", async ({ path }) => {
    const project = join(path, "project");
    execFileSync("git", ["init", "-qb", "main", "--template=", project]);
    const file = join(path, "fixture.sqlite");
    const db = new DatabaseSync(file);
    try {
      db.exec(`CREATE TABLE workflow_runs(run_id, workflow, version, status, ended_at, pauses, input_json, result_json);
        CREATE TABLE workflow_steps(run_id, name, kind, status, attempts, detail, thread_id, turn_id, environment_id, result_json);
        CREATE TABLE projection_projects(workspace_root, deleted_at, archived_at);
        CREATE TABLE workflow_store(key PRIMARY KEY, value_json);`);
      db.prepare("INSERT INTO projection_projects VALUES(?,null,null)").run(project);
      const first = { input: { project, logicalKey: "same", base: "b".repeat(40), generation: 1, objective: "Fix both",
        finish: "candidate", authorizedWritePaths: ["a","b"], acceptance: [{ id: "A1", text: "Both work" }],
        checks: [{ id: "unit", argv: ["node", "verify.mjs"] }] },
        strategy: { mode: "feature", candidates: 1, maxRounds: 1, maxAgentSteps: 2 } };
      const next = { input: { ...first.input, generation: 2, objective: "Fix both in one patch" },
        strategy: { ...first.strategy, retryOf: previous } };
      const key = "luna-factory/candidate/" + sha256(stableJson([project, "same"]));
      const owner = { runId: previous, authority: digest(first) };
      const freeze = { project, base: first.input.base, sourceRef: "refs/heads/main", generation: 1,
        paths: first.input.authorizedWritePaths, authority: owner.authority, directFirst: true };
      const run = db.prepare("INSERT INTO workflow_runs VALUES(?,'luna-factory-t3',3,?, ?,0,?,?)");
      run.run(previous,"completed",1,stableJson(first),stableJson({result:"exhausted", rounds:1, agentSteps:1}));
      run.run(current,"running",null,stableJson(next),null);
      const store = db.prepare("INSERT INTO workflow_store VALUES(?,?)");
      store.run(key,stableJson(owner));
      const round = {runId:previous,authority:owner.authority,round:1,previous:first.input.base,incumbent:first.input.base,
        selected:null,decisions:[{status:"blocked"}],
        charges:[{step:"r1-1-batch-1"}]};
      store.run("luna-factory-t3/" + previous + "/rounds/1", stableJson(stableJson(round)));
      const step = db.prepare("INSERT INTO workflow_steps VALUES(?,?,?,'completed',1,null,?,?,null,?)");
      for (const [name,value] of Object.entries({freeze:{outcome:"done",value:freeze}, reserve:true,"r1-checkpoint":false})) {
        step.run(previous,name,"step",null,null,stableJson(value));
      }
      step.run(previous,"r1-1-batch-1","agent","thread","turn",stableJson({ status:"blocked", reason:"host only" }));
      const inspect = (payload: any = next, snapshot = file) => registration(current,{ ...freeze,generation:payload.input.generation,authority:digest(payload) },key,snapshot);
      assert.deepEqual(await inspect(),owner);
      for (const sql of [
        "UPDATE workflow_runs SET status='running' WHERE ended_at=1",
        "UPDATE workflow_runs SET status='paused' WHERE ended_at=1",
        "UPDATE workflow_runs SET ended_at=null",
        "UPDATE workflow_runs SET result_json='{\"result\":\"review\"}' WHERE ended_at=1",
        "UPDATE workflow_steps SET name='r1-1-review' WHERE kind='agent'",
        "UPDATE workflow_steps SET name='stage-review' WHERE name='r1-checkpoint'",
        "UPDATE workflow_steps SET status='failed' WHERE kind='agent'",
        "UPDATE workflow_steps SET result_json='{\"status\":\"prepared\"}' WHERE kind='agent'",
        "DELETE FROM workflow_steps WHERE name='reserve'",
        "DELETE FROM workflow_store WHERE key LIKE '%/rounds/%'",
      ]) {
        const snapshot = join(path, "changed.sqlite");
        copyFileSync(file, snapshot);
        const changed = new DatabaseSync(snapshot);
        try { changed.exec(sql); } finally { changed.close(); }
        assert.equal(await inspect(next, snapshot),null,sql);
      }
      for (const change of [{generation:1},{generation:3},{base:"d".repeat(40)},{authorizedWritePaths:["a","b","c"]},
        {logicalKey:"other"},{checks:[]},{acceptance:[]}]) {
        const payload = {...next, input:{ ...next.input,...change }};
        db.prepare("UPDATE workflow_runs SET input_json=? WHERE run_id=?").run(stableJson(payload), current);
        assert.equal(await inspect(payload),null);
      }
    } finally { db.close(); }
  });
});

test("an ownership race admits one successor and leaves a different owner untouched", () => {
  const prior = { runId: previous, authority: "a".repeat(64) };
  const next = { runId: current, authority: "b".repeat(64) };
  const other = { ...next, runId: "3".repeat(32) };
  const winner = claim(prior, next, prior, previous);
  assert.deepEqual(winner, next);
  assert.deepEqual(claim(winner, other, prior, previous), winner);
  assert.deepEqual(claim(prior, next, { ...prior, authority: next.authority }, previous), prior);
  assert.deepEqual(claim(prior, next, null, previous), prior);
  assert.equal(claim(undefined, next, prior, previous), undefined);
  assert.equal(claim(prior, next, prior), prior);
});

test("a proven capacity failure after passing checks permits a fresh generation, never a review", async () => {
  const { replayFactory } = await import("../eval/replay.ts");
  const { capacityFailure } = await import("../workflows/lib/packet.ts");
  const { writeFile } = await import("node:fs/promises");
  await withScratch("capacity", async ({ path }) => {
    const project = join(path, "source");
    execFileSync("git", ["init", "-qb", "main", "--template=", project]);
    const git = (...args: string[]) => execFileSync("git", ["-C", project, "-c", "core.hooksPath=/dev/null",
      "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
      { encoding:"utf8" }).trim();
    git("commit", "--allow-empty", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    await writeFile(join(project,"source.txt"), "x".repeat(125_000) + "\n");
    git("add", "source.txt");
    const commit = git("commit-tree",git("write-tree"),"-p",base,"-m","Unreviewed");
    git("restore","--staged","--worktree","source.txt");
    const input = { project, base, logicalKey:"large", generation:1, finish:"candidate", objective:"Change the text",
      authorizedWritePaths:["source.txt"], acceptance:[{id:"A1",text:"Correct text"}],
      checks:[{id:"test",argv:[process.execPath,"-e","console.log('passed')"]}] };
    const strategy = {mode:"feature", directFirst:true, candidates:1, maxRounds:1, maxAgentSteps:2,
      reviewPacket:true,reviewChecks:["test"]};
    const replay = await replayFactory(name => {
      assert.equal(name, "r1-1-batch-1");
      return {status:"proposed",commit};
    });
    const result = await replay.run(input,strategy,previous);
    assert.equal(result.reason,capacityFailure);
    const key = "luna-factory/candidate/" + sha256(stableJson([project,input.logicalKey]));
    const next = {input:{...input,generation:2},strategy:{...strategy,retryOf:previous}};
    for (const scenario of ["current","prior","other-error","stale-check","review-started","missing-proof"]) {
      const file = join(path,scenario + ".sqlite");
      const db = new DatabaseSync(file);
      const legacy = scenario === "prior";
      const reason = legacy ? "Complete review patch unavailable." : capacityFailure;
      try {
        db.exec(`CREATE TABLE workflow_runs(run_id, workflow, version, status, ended_at, pauses, input_json, result_json);
          CREATE TABLE workflow_steps(run_id, name, kind, status, attempts, detail, thread_id, turn_id, environment_id, result_json);
          CREATE TABLE projection_projects(workspace_root, deleted_at, archived_at);
          CREATE TABLE workflow_store(key PRIMARY KEY, value_json);`);
        db.prepare("INSERT INTO projection_projects VALUES(?,null,null)").run(project);
        const run = db.prepare("INSERT INTO workflow_runs VALUES(?,'luna-factory-t3',3,?, ?,0,?,?)");
        run.run(previous,"completed",1,stableJson({input,strategy}),stableJson({...result,reason}));
        run.run(current,"running",null,stableJson(next),null);
        for (const [name,value] of replay.store) {
          let data=value;
          if (name.endsWith("/rounds/1")) {
            const row=JSON.parse(value);
            row.decisions[0].reason=reason;
            data=stableJson(row);
          }
          db.prepare("INSERT INTO workflow_store VALUES(?,?)").run(name,stableJson(data));
        }
        const step = db.prepare("INSERT INTO workflow_steps VALUES(?,?,?,'completed',1,null,?,?,null,?)");
        for (const [name,original] of replay.journal) {
          const value=structuredClone(original);
          if (name.endsWith("-proof") && scenario==="missing-proof") continue;
          if (name.endsWith("-check") && scenario==="stale-check") value.value.bindingSha256="a".repeat(64);
          if (name === "freeze" && legacy) delete value.value.boundedReview;
          if (name.endsWith("-patch") && legacy) value.reason="Git diff failed: ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
          if (name.endsWith("-patch") && scenario==="other-error") value.reason="Git diff failed: timeout";
          const agent=replay.metadata.has(name);
          step.run(previous,name,agent?"agent":"step",agent?"thread":null,agent?"turn":null,stableJson(agent?value.value:value));
        }
        if (scenario==="review-started") step.run(previous,"r1-1-review","agent","thread","turn","{}");
      } finally { db.close(); }
      const source = {...replay.journal.get("freeze").value, generation:2,authority:digest(next)};
      const observed = await registration(current,source,key,file);
      assert.deepEqual(observed, ["current","prior"].includes(scenario) ? replay.store.get(key) : null,scenario);
      assert.equal(git("for-each-ref","refs/luna-factory/reviews"),"");
    }
  });
});
