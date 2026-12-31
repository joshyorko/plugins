import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { replayFactory } from "../eval/replay.ts";
import { sha256, stableJson } from "../workflows/lib/git.ts";
import { writerCheckout } from "../workflows/lib/registration.ts";
import { withScratch } from "../workflows/lib/scratch.ts";

const first = "1".repeat(32), second = "2".repeat(32), third = "3".repeat(32);
const root = (run: string) => "luna-factory-t3/" + run;
const batch = (i: number) => "r1-1-batch-" + i;
const planned = ["source", "adapter", "example"];
const tasks = planned.map((path, i) => ({ id: path, criterion: "A" + (i + 1), paths: [path],
  dependsOn: i ? [planned[i-1]] : [], instruction: "Implement " + path }));

// Only the scheduler and replies are simulated. Use the production registration
// reader on a disposable native-shaped projection, real Git and host checks.
async function fixture(path: string, db: DatabaseSync, assignments = tasks) {
  const project = join(path, "repo"), calls = join(path, "checks");
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "--template=", "-qb", "main", project]);
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "synthetic@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  git("commit", "--allow-empty", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  const command = (id: string) => ({ id, argv: [process.execPath, "-e",
    `const fs=require("node:fs");fs.appendFileSync(process.argv[1],"${id}\\n");
     if(!["source","adapter","example"].every(p=>fs.existsSync(p)))process.exit(2);
     if(fs.readFileSync("example","utf8").includes("broken"))process.exit(1);console.log("verified ${id}")`, calls] });
  const input = { project, base, logicalKey: "example", generation: 1, finish: "candidate", objective: "Ship an adapter",
    acceptance: assignments.map(t => ({ id: t.criterion, text: "Implement " + t.id })).sort((a,b) => a.id.localeCompare(b.id)),
    authorizedWritePaths: assignments.flatMap(t => t.paths),
    predicates: [{ kind: "git.diff-check", id: "layout", criterion: "A1", baseCommit: base }],
    checks: [command("build"), command("behavior")] };
  const strategy = { mode: "feature", candidates: 1, maxRounds: 1, maxAgentSteps: 5,
    reviewPacket: true, reviewChecks: ["behavior"] };
  const store = new Map<string, any>();
  const key = "luna-factory/candidate/" + sha256(stableJson([project, input.logicalKey]));
  db.exec(`CREATE TABLE workflow_runs(run_id PRIMARY KEY,workflow,version,status,ended_at,pauses,input_json,result_json);
    CREATE TABLE workflow_steps(run_id,name,kind,status,attempts,thread_id,turn_id,result_json,detail,environment_id,PRIMARY KEY(run_id,name));
    CREATE TABLE projection_projects(workspace_root,deleted_at,archived_at,project_id);
    CREATE TABLE orchestration_v2_projection_threads(thread_id,project_id,payload_json);
    CREATE TABLE orchestration_v2_projection_turn_items(thread_id,run_id,type);
    CREATE TABLE workflow_store(key PRIMARY KEY,value_json);`);
  db.prepare("INSERT INTO projection_projects VALUES(?,null,null,1)").run(project);
  function propose(parent: string, file: string, text: string) {
    writeFileSync(join(path, "edit"), text + "\n");
    const blob = git("hash-object", "-w", join(path, "edit"));
    const env = { ...process.env, GIT_INDEX_FILE: join(path, "index") };
    const index = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { env, encoding: "utf8" }).trim();
    index("read-tree", parent);
    index("update-index", "--add", "--cacheinfo", "100644," + blob + "," + file);
    return git("commit-tree", index("write-tree"), "-p", parent, "-m", "draft");
  }
  async function launch(id: string, request: any, hook?: (name: string, args: any) => any) {
    db.prepare("INSERT INTO workflow_runs VALUES(?,'luna-factory-t3',3,'running',null,0,?,null)")
      .run(id, JSON.stringify({ input: request.input, strategy: request.strategy }));
    const replay = await replayFactory((name, args) => {
      const reply = hook?.(name, args);
      if (reply !== undefined) return reply;
      const head = args.workspace.baseRef;
      if (name.endsWith("-plan")) return { diagnosis: "Build parts", approaches: [{ hypothesis: "Build in order", tasks: assignments }] };
      if (name.endsWith("-review")) return { head, criteria: input.acceptance.map(t =>
        ({ id: t.id, status: "pass", evidence: "Inspected " + t.id })) };
      const file = assignments[Number(name.at(-1)) - 1].paths[0];
      return { status: "proposed", commit: propose(head, file, file + "-" + id[0]) };
    }, { tokens: 1, costUsd: 1 }, { store, fixtureRegistration: true });
    const run = () => replay.run(request.input, request.strategy, id);
    const result = await run();
    db.prepare("UPDATE workflow_runs SET status='completed',ended_at=1,result_json=? WHERE run_id=?")
      .run(JSON.stringify(result), id);
    for (const [name, value] of replay.journal) {
      const agent = replay.metadata.has(name);
      db.prepare("INSERT OR REPLACE INTO workflow_steps VALUES(?,?,?,'completed',1,?,?,?,null,null)")
        .run(id, name, agent ? "agent" : "step", agent ? id + name : null, agent ? "turn-" + name : null,
          JSON.stringify(agent ? value.value : value));
    }
    for (const [k, v] of store) db.prepare("INSERT OR REPLACE INTO workflow_store VALUES(?,?)").run(k, JSON.stringify(v));
    return { ...replay, result, run, agents: [...replay.metadata.keys()] };
  }
  const retry = (prior = first, generation = 2) => ({ input: { ...input, generation },
    strategy: { ...strategy, retryOf: prior } });
  const blocked = () => launch(first, { input, strategy }, name => name === batch(3)
    ? { status: "blocked", reason: "Need clarification", missingDependencies: [] } : undefined);
  return { git, db, input, strategy, key, store, launch, retry, blocked, propose,
    checks: () => readFileSync(calls, "utf8").trim().split("\n") };
}

async function scenario(run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>, assignments = tasks) {
  await withScratch("prefix", async ({ path }) => {
    const home = process.env.T3CODE_HOME;
    mkdirSync(join(path, "userdata"));
    const db = new DatabaseSync(join(path, "userdata", "statev2.sqlite"));
    process.env.T3CODE_HOME = path;
    try { await run(await fixture(path, db, assignments)); }
    finally {
      db.close();
      if (home === undefined) delete process.env.T3CODE_HOME;
      else process.env.T3CODE_HOME = home;
    }
  });
}

test("a blocked third writer costs only one new writer and one full independent review", () => scenario(async f => {
  const previous = await f.blocked();
  assert.equal(previous.result.result, "blocked");
  assert.deepEqual(previous.result.batchProgress, { planned: 3, received: 2, reused: 0 });
  assert.match(previous.metadata.get(batch(1)).brief, /Create missing regular files at the assigned paths/);
  const original = f.store.get(root(first) + "/rounds/1");
  const request = f.retry();
  request.strategy.maxAgentSteps = 2;
  const resumed = await f.launch(second, request);
  assert.deepEqual(resumed.agents, [batch(3), "r1-1-review"]);
  assert.equal(resumed.result.result, "review");
  assert.equal(resumed.result.agentSteps, 2);
  assert.deepEqual(resumed.result.batchProgress, { planned: 3, received: 3, reused: 2 });
  const record = resumed.result.review.record;
  assert.equal(f.git("show", record.commit + ":source"), "source-1");
  assert.equal(f.git("show", record.commit + ":adapter"), "adapter-1");
  assert.equal(f.git("show", record.commit + ":example"), "example-2");
  assert.equal(f.git("rev-parse", record.commit + "^"), f.input.base);
  assert.equal(f.git("rev-parse", "HEAD"), f.input.base);
  assert.equal(f.git("for-each-ref", "refs/heads/luna-factory", "refs/luna-factory/kept"), "");
  assert.equal(record.proofs.length, 2);
  const brief = resumed.metadata.get("r1-1-review").brief;
  for (const token of [f.input.base, record.commit, "+source-1", "+adapter-1", "+example-2", "verified behavior"]) {
    assert.ok(brief.includes(token), token);
  }
  assert.equal(f.store.get(root(first) + "/rounds/1"), original);
  assert.deepEqual(await resumed.run(), resumed.result);
  assert.deepEqual(f.checks(), ["build", "behavior"]);
  assert.equal(JSON.parse(f.store.get(root(second) + "/rounds/1")).usage.costUsd, 2);
  assert.ok(resumed.titles.some(title => title.includes("2 reused")));
  assert.ok(resumed.titles.some(title => title.includes("host checks")));
  assert.ok(resumed.titles.some(title => title.includes("independent review")));
  f.store.delete(root(first) + "/rounds/1");
  assert.equal((await resumed.run()).result, "blocked");
}));

test("a later thread turn cannot replace a received snapshot or be reused as its writer", () => scenario(async f => {
  const run = await f.blocked();
  const name = batch(2), thread = first + name;
  const pinned = run.journal.get(name + "-receive").value;
  f.db.prepare("UPDATE workflow_steps SET result_json=? WHERE run_id=? AND name=?")
    .run(JSON.stringify({ status: "prepared" }), first, name);
  f.db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES(?,1,?)")
    .run(thread, JSON.stringify({ worktreePath: "assigned" }));
  const message = f.db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES(?,?,'user_message')");
  message.run(thread, "turn-" + name);
  assert.equal(await writerCheckout(f.input.project, first, name, undefined, true), "assigned");
  message.run(thread, "follow-up");
  await assert.rejects(writerCheckout(f.input.project, first, name, undefined, true), /single workflow turn/);
  const attempt = await f.launch(second, f.retry());
  assert.equal(attempt.result.result, "blocked");
  assert.deepEqual(attempt.agents, []);
  assert.equal(f.git("rev-parse", "refs/luna-factory/progress/" + first + "/" + name), pinned);
  const earlier = f.retry();
  Object.assign(earlier.strategy, { retryFrom: from(2) });
  const clean = await f.launch(third, earlier);
  assert.deepEqual(clean.agents, [batch(2), batch(3), "r1-1-review"]);
}));

test("prepared writers can create missing files and successors need only the pinned receiver objects", () => scenario(async f => {
  const previous = await f.launch(first, f, (name, args) => {
    if (!name.includes("-batch-")) return;
    if (name === batch(3)) return { status: "blocked", reason: "need guidance", missingDependencies: [] };
    const worktree = join(f.input.project, "..", name);
    f.git("worktree", "add", "--quiet", "--detach", worktree, args.workspace.baseRef);
    writeFileSync(join(worktree, planned[Number(name.at(-1)) - 1]), "new file\n");
    const thread = first + name;
    f.db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES(?,1,?)")
      .run(thread, JSON.stringify({ worktreePath: worktree }));
    f.db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES(?,?,'user_message')").run(thread, "turn-" + name);
    f.db.prepare("INSERT INTO workflow_steps VALUES(?,?,'agent','completed',1,?,?,?,null,null)")
      .run(first, name, thread, "turn-" + name, JSON.stringify({ status: "prepared" }));
    return { status: "prepared" };
  });
  assert.equal(previous.result.reason, "need guidance");
  for (const name of [batch(1), batch(2)]) f.git("worktree", "remove", "--force", join(f.input.project, "..", name));
  const resumed = await f.launch(second, f.retry());
  assert.deepEqual(resumed.agents, [batch(3), "r1-1-review"]);
  assert.equal(f.git("show", resumed.result.review.record.commit + ":source"), "new file");
}));

test("two eligible successors cannot both spend against the same owner", () => scenario(async f => {
  await f.blocked();
  const retry = f.retry();
  const admitted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const winning = f.launch(second, retry, async (name, args) => {
    if (name === batch(3)) {
      admitted.resolve();
      await release.promise;
      return { status: "proposed", commit: f.propose(args.workspace.baseRef, "example", "fresh") };
    }
    return { head: args.workspace.baseRef, criteria: tasks.map(t => ({ id: t.criterion, status: "pass", evidence: "reviewed" })) };
  });
  await Promise.race([admitted.promise, winning.then(() => assert.fail("No writer admission"))]);
  const rival = await f.launch(third, retry);
  release.resolve();
  const winner = await winning;
  assert.deepEqual(rival.agents, []);
  assert.equal(rival.result.result, "blocked");
  assert.equal(winner.result.result, "review");
  assert.equal(f.store.get(f.key).runId, second);
  assert.deepEqual(f.checks(), ["build", "behavior"]);
}));

test("a predecessor pin lost during fresh work stops review or staging", async () => {
  for (const phase of [batch(3), "r1-1-review"]) await scenario(async f => {
    await f.blocked();
    const next = await f.launch(second, f.retry(), name => {
      if (name === phase) f.git("update-ref", "refs/luna-factory/progress/" + first + "/" + batch(1), f.input.base);
    });
    assert.equal(next.result.result, "blocked", phase);
    if (phase === batch(3)) assert.deepEqual(next.agents, [batch(3)]);
    assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews", "refs/luna-factory/candidates"), "");
  });
});

test("a checkpointed prefix survives a lost pin acknowledgment without repeating any writer", () => scenario(async f => {
  await f.blocked();
  const request = f.retry();
  const partial = await f.launch(second, request, name => name === batch(3) ? Error("interrupted") : undefined);
  assert.equal(partial.result.result, "paused");
  const before = f.git("rev-parse", "refs/luna-factory/progress/" + second + "/" + batch(2));
  partial.journal.delete(batch(2) + "-reuse");
  const fresh = await replayFactory((name, args) => {
    if (name === batch(3)) {
      assert.equal(args.workspace.baseRef, before);
      return { status: "proposed", commit: f.propose(before, "example", "restart") };
    }
    assert.equal(name, "r1-1-review");
    return { head: args.workspace.baseRef, criteria: tasks.map(t => ({ id: t.criterion, status: "pass", evidence: "inspected" })) };
  }, undefined, { journal: partial.journal, store: f.store, fixtureRegistration: true });
  const result = await fresh.run(request.input, request.strategy, second);
  assert.equal(result.result, "review");
  assert.deepEqual([...fresh.metadata.keys()], [batch(3), "r1-1-review"]);
  assert.deepEqual(f.checks(), ["build", "behavior"]);
}));

function asLegacy(f: Awaited<ReturnType<typeof fixture>>) {
    const round = JSON.parse(f.store.get(root(first) + "/rounds/1"));
    delete round.batches;
    const saved = stableJson(round);
    f.store.set(root(first) + "/rounds/1", saved);
    f.db.prepare("UPDATE workflow_store SET value_json=? WHERE key=?").run(JSON.stringify(saved), root(first) + "/rounds/1");
    f.db.exec(`UPDATE workflow_steps SET result_json=json_remove(result_json,'$.missingDependencies') WHERE kind='agent';
      UPDATE workflow_steps SET result_json=json_remove(result_json,'$.value.checkpoints') WHERE name='freeze';
      UPDATE workflow_steps SET result_json='false' WHERE name='r1-checkpoint';
      DELETE FROM workflow_steps WHERE name LIKE '%-stop';`);
}

test("legacy complete native plans can continue, clipped plans cannot supply a checkpoint", async () => {
  for (const clipped of [false, true]) await scenario(async f => {
    await f.blocked();
    asLegacy(f);
    if (clipped) f.db.prepare("UPDATE workflow_steps SET result_json=? WHERE name='r1-plan'").run(JSON.stringify("truncated…"));
    const request = f.retry();
    Object.assign(request.strategy, { retryFrom: from(2) });
    const next = await f.launch(second, request);
    assert.deepEqual(next.agents, clipped ? [] : [batch(2), batch(3), "r1-1-review"]);
    assert.equal(next.result.result, clipped ? "blocked" : "review");
  });
});

test("eight-batch comparison counts actual calls and invalidates by ordinal, not criterion", async () => {
  const roles = [...planned, "docs", "examples", "config", "cli", "manual"];
  const plan = roles.map((id, i) => ({ id, criterion: "A" + [6,1,4,8,5,3,7,2][i],
    paths: [id, ...Array.from({ length: 5 }, (_, j) => id + "-" + j)],
    dependsOn: i === 2 ? roles.slice(0, 2) : i > 2 ? [roles[i-1]] : [],
    instruction: "Prepare " + id + ". " + "Use the supplied interface. ".repeat(22) }));
  const counts: number[] = [];
  for (const strategy of ["fresh", "classified", "legacy"]) await scenario(async f => {
    Object.assign(f.strategy, { maxAgentSteps: 14, maxRounds: 2, directFirst: false });
    const parent = await f.blocked();
    assert.equal(parent.result.result, "blocked");
    assert.equal(parent.agents.length, 4);
    if (strategy === "legacy") asLegacy(f);
    const request = f.retry();
    if (strategy === "classified") Object.assign(request.strategy, { retryFrom: from(3), maxAgentSteps: 7 });
    else if (strategy === "legacy") {
      const unsafe = f.retry();
      Object.assign(unsafe.strategy, { retryFrom: from(3) });
      assert.deepEqual((await f.launch(third, unsafe)).agents, []);
      Object.assign(request.strategy, { retryFrom: from(1), maxAgentSteps: 9 });
    } else request.input.objective += ". Clarify the whole plan.";
    const next = await f.launch(second, request);
    assert.equal(next.result.result, "review");
    assert.equal(next.result.agentSteps, next.agents.length);
    assert.equal(next.result.review.record.paths.length, 8);
    assert.deepEqual(f.checks(), ["build", "behavior"]);
    if (strategy === "classified") {
      assert.equal(next.agents[0], batch(3));
      const brief = next.metadata.get(batch(3)).brief;
      assert.match(brief, /revised adapter/);
      const contract = JSON.parse(brief.split("edit their files. ")[1].split("\n")[0]);
      assert.deepEqual(contract.received.map((r: any) => r.id), ["source", "adapter"]);
      assert.equal(contract.received[1].commit, next.metadata.get(batch(3)).workspace.baseRef);
      assert.deepEqual(contract.consumers, [{ id: "docs", criterion: "A8" }]);
      assert.deepEqual(next.result.batchProgress, { planned: 8, received: 8, reused: 2 });
    } else if (strategy === "legacy") {
      assert.equal(next.agents[0], batch(1));
      assert.equal(next.result.batchProgress.reused, 0);
      assert.ok(next.titles.some(t => t.includes("3/8") && t.includes("A4")));
    }
    counts.push(next.agents.length);
  }, plan);
  assert.deepEqual(counts, [10, 7, 9]);
});

test("an over-budget plan never starts a writer and a sufficiently funded successor can recover", () => scenario(async f => {
  const run = await f.launch(first, { input: f.input, strategy: { ...f.strategy, maxAgentSteps: 3 } });
  assert.deepEqual(run.agents, ["r1-plan"]);
  assert.equal(run.result.exhausted, "agent-steps");
  const next = await f.launch(second, f.retry());
  assert.equal(next.result.result, "review");
  assert.equal(next.agents.length, 5);
}));

const from = (batch: number) => ({ batch, instruction: "Use the revised adapter contract." });

test("a repeated block cannot reissue the same frontier even with a rewritten instruction", () => scenario(async f => {
  await f.blocked();
  const retry = f.retry();
  Object.assign(retry.strategy, { retryFrom: from(2), maxAgentSteps: 3 });
  const secondRun = await f.launch(second, retry, name => name === batch(3)
    ? { status: "blocked", reason: "incomplete", missingDependencies: [] } : undefined);
  assert.equal(secondRun.result.stalledAt, 2);
  assert.match(secondRun.metadata.get(batch(2)).brief, /"instruction":"Implement adapter"/);
  assert.deepEqual(secondRun.agents, [batch(2), batch(3)]);
  assert.match(secondRun.metadata.get(batch(2)).brief, /revised adapter/);
  assert.doesNotMatch(secondRun.metadata.get(batch(3)).brief, /revised adapter/);
  const same = f.retry(second, 3);
  Object.assign(same.strategy, { retryFrom: { batch: 2, instruction: "Try it again." } });
  const next = await f.launch(third, same);
  assert.deepEqual(next.agents, []);
  assert.equal(next.result.result, "blocked");
  assert.equal(f.store.get(f.key).runId, second);
  const earlier = f.retry(second, 3);
  Object.assign(earlier.strategy, { retryFrom: from(1) });
  const repair = await f.launch("4".repeat(32), earlier);
  assert.deepEqual(repair.agents, [batch(1), batch(2), batch(3), "r1-1-review"]);
  assert.equal(f.git("show", repair.result.review.record.commit + ":source"), "source-4");
}));

test("a missing producer field requires upstream repair and a real contract check", async () => {
  for (const fix of [false, true]) await scenario(async f => {
    f.input.checks.push({ id: "contract", argv: [process.execPath, "-e",
      "const doc=JSON.parse(require('fs').readFileSync('source','utf8'));process.exit(doc.caption==='sample'?0:1)"] });
    const old = await f.launch(first, f, (name, args) => {
      if (name === batch(1)) return { status: "proposed", commit: f.propose(args.workspace.baseRef, "source", "{}") };
      if (name === batch(3)) return { status: "blocked", reason: "Missing caption", missingDependencies: ["source"] };
    });
    assert.equal(old.result.result, "blocked");
    assert.equal(old.result.repairFrom, 1);
    const unsafe = f.retry();
    Object.assign(unsafe.strategy, { retryFrom: from(3) });
    assert.deepEqual((await f.launch(second, unsafe)).agents, []);
    const request = f.retry();
    Object.assign(request.strategy, { retryFrom: { batch: 1, instruction: "Expose the caption on the source." } });
    const repaired = await f.launch(third, request, (name, args) => {
      if (name === batch(1)) return { status: "proposed",
        commit: f.propose(args.workspace.baseRef, "source", fix ? '{"caption":"sample"}' : "{}") };
    });
    assert.equal(repaired.result.result, fix ? "review" : "exhausted");
    assert.equal(repaired.metadata.has("r1-1-review"), fix);
    assert.equal(repaired.journal.get("r1-1-check").value.checks.at(-1).id, "contract");
  }, [tasks[0], tasks[1], { ...tasks[2], dependsOn: ["source", "adapter"] }]);
});

test("after a full rewind the same failure stops until a new contract is established", () => scenario(async f => {
  await f.blocked();
  asLegacy(f);
  const correction = f.retry();
  Object.assign(correction.strategy, { retryFrom: from(1) });
  const attempt = await f.launch(second, correction, name => name === batch(1)
    ? { status: "blocked", reason: "Required interface outside assigned scope" } : undefined);
  assert.deepEqual(attempt.agents, [batch(1)]);
  assert.equal(attempt.result.stalledAt, 1);
  const next = f.retry(second, 3);
  next.input.objective += " Please retry with another plan.";
  const retry = await f.launch(third, next);
  assert.equal(retry.result.result, "blocked");
  assert.deepEqual(retry.agents, []);
  assert.equal(f.store.get(f.key).runId, second);
}));

test("an operator can stop at the next receipt without messaging a worker or authorizing more calls", () => scenario(async f => {
  const run = await f.launch(first, f, name => {
    if (name === batch(2)) f.store.set(root(first) + "/stop-after-batch", true);
  });
  assert.equal(run.result.result, "blocked");
  assert.match(run.result.reason, /received batch/);
  assert.deepEqual(run.agents, ["r1-plan", batch(1), batch(2)]);
  assert.equal(run.journal.has("r1-1-check"), false);
  assert.ok(run.titles.at(-1)?.includes("2/3 received"));
  const blind = await f.launch(second, f.retry());
  assert.deepEqual(blind.agents, []);
  assert.equal(f.store.get(f.key).runId, first);
  const next = f.retry();
  Object.assign(next.strategy, { retryFrom: from(2) });
  const changed = await f.launch(third, next);
  assert.deepEqual(changed.agents, [batch(2), batch(3), "r1-1-review"]);
}));

test("a failed full check needs a named invalidation before any partial reuse", () => scenario(async f => {
  const bad = await f.launch(first, f, (name, args) => name === batch(3)
    ? { status: "proposed", commit: f.propose(args.workspace.baseRef, "example", "broken") } : undefined);
  assert.equal(bad.result.result, "exhausted");
  assert.ok(!bad.metadata.has("r1-1-review"));
  asLegacy(f);
  const retry = f.retry();
  Object.assign(retry.strategy, { retryFrom: from(3) });
  const good = await f.launch(second, retry);
  assert.deepEqual(good.agents, [batch(3), "r1-1-review"]);
  assert.deepEqual(f.checks(), ["build", "build", "behavior"]);
  assert.equal(good.result.result, "review");
}));

test("a reviewer veto cannot be converted to checkpoint reuse", () => scenario(async f => {
  const prior = await f.launch(first, f, (name, args) => name.endsWith("-review") ? {
    head: args.workspace.baseRef, criteria: tasks.map(t => ({ id: t.criterion, status: "fail", evidence: "not sufficient" })),
  } : undefined);
  assert.equal(prior.result.result, "exhausted");
  for (const [id, options] of [[second, {}], [third, { retryFrom: from(2) }]] as const) {
    const next = f.retry();
    Object.assign(next.strategy, options);
    const attempt = await f.launch(id, next);
    assert.deepEqual(attempt.agents, []);
    assert.equal(attempt.result.result, "blocked");
    assert.equal(f.store.get(f.key).runId, first);
  }
}));

test("changed global brief starts clean, while an explicit unsafe correction leaves ownership untouched", () => scenario(async f => {
  await f.blocked();
  const changed = f.retry();
  changed.input.objective = "Rewrite all parts";
  const explicit = structuredClone(changed);
  Object.assign(explicit.strategy, { retryFrom: from(3) });
  const reject = await f.launch(second, explicit);
  assert.deepEqual(reject.agents, []);
  assert.equal(f.store.get(f.key).runId, first);
  const clean = await f.launch(third, changed);
  assert.deepEqual(clean.agents, ["r1-plan", batch(1), batch(2), batch(3), "r1-1-review"]);
}));

test("stale and forged recovery attempts cannot claim an owner or spend a step", () => scenario(async f => {
  await f.blocked();
  const old = f.store.get(f.key);
  const tables = ["workflow_runs", "workflow_steps", "workflow_store"];
  for (const table of tables) f.db.exec(`CREATE TEMP TABLE original_${table} AS SELECT * FROM ${table}`);
  for (const [index, change] of [
    (p: any) => p.input.checks[0].argv.push("changed"),
    (p: any) => p.input.acceptance[0].text = "weaker",
    (p: any) => p.input.authorizedWritePaths.push("extra"),
    (p: any) => p.input.predicates = [],
    (p: any) => p.input.generation++,
    (p: any) => p.strategy.maxAgentSteps = 1,
    (p: any) => p.strategy.retryFrom = from(4),
    (p: any) => p.strategy.reviewChecks = ["build"],
    () => f.db.prepare("UPDATE workflow_steps SET result_json='{}' WHERE run_id=? AND name=?").run(first, batch(2) + "-receive"),
    () => f.db.prepare("UPDATE workflow_steps SET attempts=2 WHERE run_id=? AND name=?").run(first, batch(1)),
    () => f.db.prepare("UPDATE workflow_runs SET status='running' WHERE run_id=?").run(first),
    () => f.db.prepare("UPDATE workflow_store SET value_json=replace(value_json,'Build in order','Other plan') WHERE key=?")
      .run(root(first) + "/rounds/1"),
    () => f.store.set(root(first) + "/rounds/1", "{}"),
    () => f.git("update-ref", "refs/luna-factory/progress/" + first + "/" + batch(1), f.input.base),
  ].entries()) {
    const next = structuredClone(f.retry());
    Object.assign(next.strategy, { retryFrom: from(3) });
    const previous = new Map(f.store);
    try {
      change(next);
      const run = await f.launch((index + 10).toString(16).padStart(32, "0"), next);
      assert.deepEqual(run.agents, [], "mutation " + index);
      assert.equal(run.result.result, "blocked", "mutation " + index);
      assert.deepEqual(f.store.get(f.key), old);
    } finally {
      for (const table of tables) f.db.exec(`DELETE FROM ${table}; INSERT INTO ${table} SELECT * FROM original_${table}`);
      f.store.clear();
      for (const [k, v] of previous) f.store.set(k, v);
    }
  }
}));
