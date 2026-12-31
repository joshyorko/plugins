import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { charge, measurement, repairDiagnostic, total, validatePlan } from "../workflows/lib/engine.ts";
import { runApprovedChecks } from "../workflows/lib/checks.ts";
import { isReview } from "../workflows/lib/candidate.ts";
import { sha256 } from "../workflows/lib/git.ts";
import { capacityFailure, inlineBytes, renderPacket, turnBytes } from "../workflows/lib/packet.ts";
import { replayFactory } from "../eval/replay.ts";

const runId = "7".repeat(32);
const prefix = "luna-factory-t3/" + runId;
const selfCheck = "Do you have high conviction in your recommendations? Would you be willing to risk your life for these decisions? If you hesitated, what would you need to verify? Go verify it. Show me the evidence.";
const model = (name: string) => ({ instanceId: "test", model: name, effort: "high" });
const command = (id: string, js: string) => ({ id, argv: [process.execPath, "-e", js] });
const read = "Number(require('fs').readFileSync('value','utf8'))";
const metric = { check: command("measure", "console.log(" + read + ")"), direction: "min", target: 7, minimumGain: 1 };

async function fixture(t: TestContext) {
  const scratch = mkdtempSync(join(tmpdir(), "factory-test-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const project = join(scratch, "repo");
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", project]);
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  writeFileSync(join(project, "value"), "10\n");
  git("add", "value");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  function proposal(parent: string, path: string, value: string | Buffer) {
    const source = join(scratch, "new");
    writeFileSync(source, typeof value === "string" ? value + "\n" : value);
    const blob = git("hash-object", "-w", source);
    const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") };
    const index = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { env, encoding: "utf8" }).trim();
    index("read-tree", parent);
    index("update-index", "--add", "--cacheinfo", "100644," + blob + "," + path);
    return git("commit-tree", index("write-tree"), "-p", parent, "-m", "proposal");
  }
  const input = {
    project, base, logicalKey: "demo", generation: 1, finish: "candidate", objective: "Update a number",
    acceptance: [{ id: "A1", text: "The new value is valid." }],
    authorizedWritePaths: ["value"], checks: [command("test", "process.exit(" + read + " < 10 ? 0 : 1)")],
    route: [model("first"), model("repair")],
  };
  const strategy: any = { mode: "feature", maxRounds: 2, candidates: 2, planner: [model("plan")], reviewer: [model("judge")] };
  const changes: Record<string, string> = { "r1-1-batch-1": "9", "r1-2-batch-1": "8", "r2-1-batch-1": "7", "r2-2-batch-1": "6" };
  const hooks: Record<string, (args: any) => any> = {};
  const { store, journal, calls, metadata, resume, run: replay } = await replayFactory((name, args) => {
    const head = args.workspace.baseRef;
    return hooks[name] ? hooks[name](args) : name.endsWith("-plan")
      ? { diagnosis: "Inspect feedback", approaches: Array.from({ length: strategy.candidates }, (_, i) => ({
        hypothesis: name + "-" + i, tasks: [{ id: "edit", criterion: "A1", instruction: "Update", paths: ["value"], dependsOn: [] }],
      })) }
      : name.endsWith("-review") ? { head, criteria: [{ id: "A1", status: "pass", evidence: "Inspected value" }] }
      : { status: "proposed", commit: proposal(head, "value", changes[name]) };
  }, { tokens: 11, costUsd: 0.25 });
  const run = () => replay(input, strategy, runId);
  const record = (index: number) => JSON.parse(store.get(prefix + "/rounds/" + index));
  return { run, resume, git, calls, changes, input, strategy, store, journal, metadata, record, hooks, proposal };
}

test("performance ranking, adaptive planning, escalation, isolated proofs and durable replay", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { mode: "performance", metric });
  const result = await f.run();
  assert.equal(result.result, "review");
  assert.ok(isReview(result.review.record));
  const commit = result.review.record.commit;
  assert.equal(f.git("show", commit + ":value"), "6");
  assert.equal(f.git("rev-parse", commit + "^"), f.input.base);
  assert.equal(f.git("rev-parse", "HEAD"), f.input.base);
  assert.equal(f.git("status", "--porcelain"), "");
  assert.equal(f.record(1).selected, 2);
  assert.equal(f.record(2).previous, f.record(1).incumbent);
  assert.deepEqual(f.record(1).usage, { tokens: 55, costUsd: 1.25 });
  assert.equal(f.metadata.get("r1-1-review").model.model, "judge");
  assert.equal(f.metadata.get("r1-1-review").runtimeMode, "approval-required");
  assert.equal(f.metadata.get("r2-plan").model.model, "plan");
  assert.match(f.metadata.get("r2-plan").brief, /candidate|verified/);
  for (const args of f.metadata.values()) {
    assert.equal(args.workspace.type, "worktree");
    assert.equal(args.workspace.startFromOrigin, false);
    assert.match(args.workspace.baseRef, /^[a-f0-9]{40,64}$/);
    assert.equal(args.thread, undefined);
    assert.ok(!args.brief.includes(f.input.project));
  }
  const calls = f.calls.slice();
  assert.deepEqual(await f.run(), result);
  assert.deepEqual(f.calls, calls);
  assert.equal(f.git("for-each-ref", "refs/luna-factory/progress"), "");
});

test("a deterministic failure skips later work, escalates and retains only an independently verified repair", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { mode: "defect", candidates: 1, regression: { check: "test", exitCode: 1 } });
  f.input.checks.push(command("later", "process.exit(0)"));
  f.changes["r1-1-batch-1"] = "11";
  assert.equal((await f.run()).result, "review");
  assert.equal(f.journal.get("r1-1-check").value.checks.length, 1);
  assert.ok(!f.calls.includes("r1-1-review"));
  assert.equal(f.metadata.get("r2-1-batch-1").model.model, "repair");
  assert.equal(f.record(1).decisions[0].status, "rejected");
});

test("a planner timeout pauses the same objective without a verdict, charge or writer", async t => {
  const f = await fixture(t);
  f.input.authorizedWritePaths = Array.from({length: 22}, (_, i) => i ? "item-" + i : "value");
  f.hooks["r1-plan"] = () => new Error("approval expired");
  const paused = await f.run();
  assert.equal(paused.result, "paused");
  assert.equal(paused.step, "r1-plan");
  assert.equal(f.store.has(prefix + "/rounds/1"), false);
  assert.deepEqual([...f.metadata.keys()], ["r1-plan"]);
  assert.match(f.metadata.get("r1-plan").brief, /Do not run commands/);
});

test("an approval pause at review preserves the writer and checks until explicit resume", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { candidates: 1, directFirst: true, reviewPacket: true, maxAgentSteps: 2 });
  f.hooks["r1-1-review"] = () => new Error("approval expired");
  assert.equal((await f.run()).result, "paused");
  assert.equal(f.journal.has("stage-review"), false);
  assert.equal(f.journal.has("r1-checkpoint"), false);
  assert.equal((await f.run()).result, "paused");
  delete f.hooks["r1-1-review"];
  f.resume();
  assert.equal((await f.run()).result, "review");
  for (const key of ["r1-1-batch-1","r1-1-check","stage-review"]) assert.equal(f.calls.filter(s => s === key).length, 1);
  assert.deepEqual(f.record(1).charges.map(c => c.step), ["r1-1-batch-1","r1-1-review"]);
});

test("a single scoped job defaults to direct work within two steps and pins the choice on replay", async t => {
  const f = await fixture(t);
  delete f.strategy.planner;
  Object.assign(f.strategy, { candidates: 1, maxAgentSteps: 2 });
  const result = await f.run();
  assert.equal(result.result, "review");
  assert.deepEqual([...f.metadata.keys()], ["r1-1-batch-1", "r1-1-review"]);
  assert.equal(f.metadata.get("r1-1-review").workspace.baseRef, result.review.record.commit);
  assert.deepEqual(await f.run(), result);
  assert.equal(f.record(1).charges.length, 2);
});

test("a pre-upgrade freeze preserves the planned route and a conflicting route blocks dispatch", async t => {
  for (const legacy of [true, false]) {
    const f = await fixture(t);
    delete f.strategy.planner;
    f.strategy.candidates = 1;
    f.store.set(prefix + "/stop-after-round", true);
    assert.equal((await f.run()).result, "stopped");
    f.store.delete(prefix + "/stop-after-round");
    f.journal.delete("before-start");
    const pin = f.journal.get("freeze").value;
    assert.equal(pin.directFirst, true);
    if (legacy) delete pin.directFirst;
    else pin.directFirst = false;
    assert.equal((await f.run()).result, legacy ? "review" : "blocked");
    assert.deepEqual([...f.metadata.keys()], legacy ? ["r1-plan", "r1-1-batch-1", "r1-1-review"] : []);
  }
});

test("automatic dispatch preserves planner selection, opt-out and tasks requiring partitioning", async t => {
  for (const reason of ["planner", "opt-out", "paths", "criteria", "competition"]) {
    const f = await fixture(t);
    if (reason !== "planner") delete f.strategy.planner;
    if (reason === "opt-out") f.strategy.directFirst = false;
    if (reason === "paths") f.input.authorizedWritePaths.push("second");
    if (reason === "criteria") f.input.acceptance.push({ id: "A2", text: "Preserve the other value." });
    if (reason !== "competition") f.strategy.candidates = 1;
    f.hooks["r1-plan"] = () => null;
    assert.equal((await f.run()).result, "blocked", reason);
    assert.deepEqual([...f.metadata.keys()], ["r1-plan"], reason);
  }
});

test("invalid reviewer evidence selections consume no steps, even for a direct task", async t => {
  for (const [reviewPacket, reviewChecks] of [[false, ["test"]], [true, ["test", "test"]], [true, ["absent"]]]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { candidates: 1, directFirst: true, reviewPacket, reviewChecks });
    assert.equal((await f.run()).result, "blocked");
    assert.deepEqual(f.calls, []);
    assert.equal(f.metadata.size, 0);
  }
});

test("one direct task spends only a writer and independent review, even on replay", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { directFirst: true, candidates: 1, maxAgentSteps: 2 });
  const result = await f.run();
  assert.equal(result.result, "review");
  assert.deepEqual([...f.metadata.keys()], ["r1-1-batch-1", "r1-1-review"]);
  assert.equal(result.agentSteps, 2);
  assert.equal(f.record(1).charges.length, 2);
  assert.equal(f.git("show", result.review.record.commit + ":value"), "9");
  assert.equal(f.metadata.get("r1-1-review").workspace.baseRef, result.review.record.commit);
  assert.ok(!f.metadata.get("r1-1-review").brief.includes("diff --git"));
  assert.deepEqual(await f.run(), result);
  assert.equal(f.git("rev-parse", "HEAD"), f.input.base);
});

test("only the independent reviewer gets the self-check, with no extra call or credit for confidence", async t => {
  for (const reviewPacket of [false, true]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { candidates: 1, maxRounds: 1, maxAgentSteps: 3, reviewPacket });
    f.hooks["r1-1-review"] = ({ workspace }) => ({ head: workspace.baseRef, criteria: [
      { id: "A1", status: "unproved", evidence: "High confidence, but the test did not cover the boundary." },
    ] });
    const result = await f.run();
    assert.deepEqual([...f.metadata.keys()], ["r1-plan", "r1-1-batch-1", "r1-1-review"]);
    assert.equal(f.record(1).charges.length, 3);
    for (const [name, { brief }] of f.metadata) {
      assert.equal(brief.split(selfCheck).length - 1, name === "r1-1-review" ? 1 : 0, name);
    }
    const { brief, runtimeMode } = f.metadata.get("r1-1-review");
    assert.equal(runtimeMode, "approval-required");
    assert.match(brief, /Do not run tests or edit files/);
    if (reviewPacket) assert.match(brief, /Do not call tools/);
    assert.equal(result.result, "blocked");
    assert.equal(f.record(1).selected, null);
    assert.ok(!f.calls.includes("stage-review"));
    const calls = f.calls.slice();
    assert.deepEqual(await f.run(), result);
    assert.deepEqual(f.calls, calls);
  }
});

test("an opt-in self-contained review gets the complete Git change without changing reviewer permissions", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { directFirst: true, candidates: 1, reviewPacket: true });
  const result = await f.run();
  assert.equal(result.result, "review");
  const review = f.metadata.get("r1-1-review");
  assert.equal(review.runtimeMode, "approval-required");
  const diff = f.git("diff", "--full-index", f.input.base, result.review.record.commit);
  assert.ok(review.brief.includes(diff));
  assert.equal(f.record(1).decisions[0].patch, sha256(diff + "\n"));
  assert.equal(f.metadata.size, 2);
});

test("review capacity includes UTF-8 headers, selected evidence and the final receipt", () => {
  const base = "a".repeat(40), head = "b".repeat(40);
  const render = (text: string, prefix = "check: ✓\n") => renderPacket(prefix, base, head,
    { base, head, bytes: Buffer.byteLength(text), digest: sha256(text), text });
  for (const size of [inlineBytes - 1, inlineBytes, inlineBytes + 1]) {
    const text = "界" + "x".repeat(size - 3);
    const packet = render(text);
    assert.equal(!!packet.receipt, size > inlineBytes);
    assert.ok(packet.brief.includes(text));
  }
  const probe = "a".repeat(inlineBytes + 1);
  const limit = turnBytes - (Buffer.byteLength(render(probe).brief) - probe.length);
  const patch = "x".repeat(limit);
  assert.equal(Buffer.byteLength(render(patch).brief), turnBytes);
  assert.equal(Buffer.byteLength(render(patch.slice(1)).brief), turnBytes - 1);
  for (const extra of ["a", "界"]) {
    assert.throws(() => render(patch + extra), { message: capacityFailure });
    assert.throws(() => render(patch, "check: ✓\n" + extra), { message: capacityFailure });
  }
});

test("review uses only immutable criteria and current host evidence, even when repair history says the opposite", async t => {
  for (const pass of [true, false]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { directFirst: true, candidates: 1, maxRounds: 1, maxAgentSteps: 2,
      reviewPacket: true, reviewChecks: ["receipt"] });
    const historical = pass ? "Previous receipt overflowed for attempt 41" : "Previous receipt passed for attempt 41";
    f.input.objective = historical;
    f.input.acceptance[0].text = "The receipt must fit within the limit.";
    f.input.checks = [command("receipt", pass ? "console.log('attempt 42 fits')" : "process.exit(1)")];
    const result = await f.run();
    assert.ok(f.metadata.get("r1-1-batch-1").brief.includes(historical));
    const review = f.metadata.get("r1-1-review");
    if (!pass) {
      assert.equal(result.result, "exhausted");
      assert.equal(review, undefined);
      assert.match(f.record(1).decisions[0].reason, /receipt \(exit 1\)/);
      continue;
    }
    assert.equal(result.result, "review");
    assert.ok(!review.brief.includes(historical));
    const checked = f.journal.get("r1-1-check").value;
    for (const marker of [f.input.acceptance[0].text, runId, "r1-1-check", f.input.base, result.review.record.commit,
      checked.bindingSha256, checked.checks[0].stdoutSha256, "attempt 42 fits"]) assert.ok(review.brief.includes(marker), marker);
  }
});

test("a complete large packet reaches one independent reviewer through the last changed test and replays", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { directFirst: true, candidates: 1, maxAgentSteps: 2, reviewPacket: true, reviewChecks: ["public"] });
  f.input.authorizedWritePaths = ["rates.mjs", "rates.test.mjs"];
  f.input.checks = [command("public", "import('./rates.test.mjs').then(() => console.log('rate checks passed'))"),
    command("private", "console.log('do not disclose')")];
  const rows = Array.from({length: 700}, (_, i) => '  ["region-' + i + '", ' + i + '], // updated');
  const source = ["const rates = new Map([", ...rows, "]);", "export default key => rates.get(key) ?? -1;"].join("\n");
  const last = 'assert.equal(rate("outside"), -1);';
  const checks = ['import assert from "node:assert/strict";', 'import rate from "./rates.mjs";', last].join("\n");
  f.hooks["r1-1-batch-1"] = ({workspace}) => {
    const first = f.proposal(workspace.baseRef, "rates.mjs", source);
    const both = f.proposal(first, "rates.test.mjs", checks);
    return { status: "proposed", commit: f.git("commit-tree", f.git("rev-parse", both + "^{tree}"), "-p", workspace.baseRef, "-m", "Both files") };
  };
  f.hooks["r1-1-review"] = ({brief,workspace,runtimeMode}) => {
    const head = workspace.baseRef;
    assert.equal(runtimeMode, "approval-required");
    const diff = f.git("diff", "--full-index", "--no-renames", f.input.base, head) + "\n";
    assert.ok(Buffer.byteLength(diff) > 16_384 && diff.endsWith("+" + last + "\n"));
    assert.ok(brief.includes(diff) && brief.includes("rate checks passed") && !brief.includes("do not disclose"));
    assert.ok(brief.slice(0, brief.indexOf(diff)).includes(selfCheck));
    const digest = sha256(brief.slice(0, brief.indexOf(diff) + diff.length));
    assert.ok(brief.endsWith(digest));
    return { head, packetSha256: digest, criteria: [{id:"A1",status:"pass",evidence:last}] };
  };
  const result = await f.run();
  assert.equal(result.result, "review", result.reason);
  assert.equal(result.agentSteps, 2);
  const diff = f.git("diff", "--full-index", f.input.base, result.review.record.commit) + "\n";
  assert.equal(f.record(1).decisions[0].patch, sha256(diff));
  const calls = f.calls.slice();
  assert.deepEqual(await f.run(), result);
  assert.deepEqual(f.calls, calls);
});

test("a clipped or rebound patch checkpoint cannot dispatch a missing review", async t => {
  for (const key of ["text", "head", "base", "digest", "bytes"]) {
    const f = await fixture(t);
    Object.assign(f.strategy, {directFirst:true,candidates:1,reviewPacket:true});
    f.input.checks = [command("unit", "process.exit(0)")];
    f.changes["r1-1-batch-1"] = "x".repeat(18_000);
    f.hooks["r1-1-review"] = () => { throw Error("interrupt"); };
    await assert.rejects(f.run(), /interrupt/);
    const snapshot = f.journal.get("r1-1-patch").value;
    snapshot[key] = key === "bytes" ? 1 : snapshot[key].slice(0, -1);
    const prior = f.calls.length;
    assert.equal((await f.run()).result, "blocked");
    assert.ok(!f.calls.slice(prior).includes("r1-1-review"));
    assert.ok(!f.calls.includes("stage-review"));
  }
});

test("pre-self-check freezes retain their original reviewer prompt on resume", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { directFirst: true, candidates: 1, reviewPacket: true });
  f.store.set(prefix + "/stop-after-round", true);
  assert.equal((await f.run()).result, "stopped");
  delete f.journal.get("freeze").value.reviewSelfCheck;
  f.store.delete(prefix + "/stop-after-round");
  f.journal.delete("before-start");
  assert.equal((await f.run()).result, "review");
  assert.ok(!f.metadata.get("r1-1-review").brief.includes(selfCheck));
});

test("an already frozen run keeps its original packet contract after upgrade", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { directFirst: true, candidates: 1, reviewPacket: true });
  f.input.checks = [command("smoke", "process.exit(0)")];
  f.changes["r1-1-batch-1"] = "9".repeat(18_000);
  f.store.set(prefix + "/stop-after-round", true);
  assert.equal((await f.run()).result, "stopped");
  delete f.journal.get("freeze").value.boundedReview;
  f.store.delete(prefix + "/stop-after-round");
  f.journal.delete("before-start");
  assert.equal((await f.run()).result, "blocked");
  assert.equal(f.journal.get("r1-1-patch").reason, "Git diff failed: ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
  assert.equal(f.metadata.has("r1-1-review"), false);
});

test("large packets reject missing or incorrect evidence acknowledgments", async t => {
  for (const digest of [undefined, "a".repeat(64)]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { directFirst: true, candidates: 1, reviewPacket: true });
    f.input.checks = [command("smoke", "process.exit(0)")];
    f.changes["r1-1-batch-1"] = "9".repeat(18_000);
    f.hooks["r1-1-review"] = ({workspace}) => ({head:workspace.baseRef, packetSha256:digest,
      criteria:[{id:"A1",status:"pass",evidence:"incomplete"}]});
    assert.equal((await f.run()).result, "blocked");
    assert.equal(f.metadata.size, 2);
    assert.ok(!f.calls.includes("stage-review"));
  }
});

test("a binary, invalid UTF-8 or over-capacity change never sends partial evidence", async t => {
  for (const contents of ["9\0", Buffer.from([0xc3, 0x28]), "9".repeat(120_001), "界".repeat(40_000)]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { directFirst: true, candidates: 1, reviewPacket: true });
    f.input.checks = [command("smoke", "process.exit(0)")];
    f.hooks["r1-1-batch-1"] = ({workspace}) => ({ status:"proposed", commit:f.proposal(workspace.baseRef, "value", contents) });
    const result = await f.run();
    assert.equal(result.result, "blocked");
    assert.match(result.reason, typeof contents === "string" && contents.length > 20_000 ? /120,000.*inspection/ : /UTF-8/);
    assert.equal(f.metadata.size, 1);
    assert.ok(!f.calls.includes("stage-review"));
  }
});

test("only approved, complete check output reaches an independent self-contained review", async t => {
  for (const scenario of ["proof", "truncated", "unknown", "stderr"]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { candidates: 1, directFirst: true, reviewPacket: true,
      reviewChecks: [scenario === "unknown" ? "unapproved" : "control"] });
    const proof = JSON.stringify({ observed: ["writer", "checks", "review"], exactHead: true });
    f.input.checks.push(command("control", scenario === "truncated" ? "console.log('a'.repeat(2000))" :
      scenario === "stderr" ? "console.error('error')" : "console.log(" + JSON.stringify(proof) + ")"));
    f.input.checks.push(command("private", "console.log('withheld text')"));
    const result = await f.run();
    if (scenario === "proof") {
      assert.equal(result.result, "review");
      const { brief } = f.metadata.get("r1-1-review");
      assert.ok(brief.includes(proof));
      assert.ok(!brief.includes("withheld text"));
    } else {
      assert.equal(result.result, "blocked", scenario);
      assert.ok(!f.metadata.has("r1-1-review"));
      if (scenario === "unknown") assert.equal(f.metadata.size, 0);
    }
  }
});

test("a rejected direct change goes back to planning with its failure and the remaining budget", async t => {
  for (const allowance of [3, 4]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { directFirst: true, candidates: 1, maxAgentSteps: allowance });
    f.changes["r1-1-batch-1"] = "11";
    const result = await f.run();
    assert.equal(result.result, allowance === 3 ? "exhausted" : "review");
    assert.equal(f.metadata.size, allowance === 3 ? 1 : 4);
    if (allowance === 4) assert.match(f.metadata.get("r2-plan").brief, /Rejected by test/);
  }
});

test("the host verifies a prepared change against every direct criterion", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { candidates: 1, directFirst: true, maxAgentSteps: 2 });
  f.input.acceptance.push({ id: "A2", text: "Preserve unrelated files." });
  f.hooks["r1-1-review"] = ({ workspace }) => ({ head: workspace.baseRef,
    criteria: f.input.acceptance.map(({ id }) => ({ id, status: "pass", evidence: "Verified " + id })) });
  const result = await f.run();
  const writer = f.metadata.get("r1-1-batch-1");
  assert.match(writer.brief, /"criteria":\["A1","A2"\]/);
  assert.match(writer.brief, /Do not run the host checks/);
  assert.equal(writer.runtimeMode, "auto");
  assert.equal(result.result, "review");
  assert.equal(f.journal.get("r1-1-check").value.status, "pass");
  assert.equal(f.metadata.get("r1-1-review").workspace.baseRef, result.review.record.commit);
});

test("a rejected host check and oversized plan can recover once within the original budget", async t => {
  for (const budget of [4, 5]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { candidates: 1, directFirst: true, maxRounds: 3, maxAgentSteps: budget, repairChecks: ["test"] });
    f.input.checks = [command("test", "if (" + read + " >= 10) { console.error('Missing required column'); process.exit(1) }")];
    f.changes["r1-1-batch-1"] = "11";
    f.changes["r3-1-batch-1"] = "8";
    f.hooks["r2-plan"] = () => ({ diagnosis: "repair", approaches: [{ hypothesis: "restore column",
      tasks: [{ id: "one", criterion: "A1", instruction: "x".repeat(1751), paths: ["value"], dependsOn: [] }] }] });
    f.hooks["r3-plan"] = () => ({ diagnosis: "correction", approaches: [{ hypothesis: "supply missing column",
      tasks: [{ id: "one", criterion: "A1", paths: ["value"], dependsOn: [] }] }] });
    const result = await f.run();
    assert.match(f.metadata.get("r2-plan").brief, /Missing required column/);
    assert.match(f.record(2).problem, /1600/);
    assert.equal(f.metadata.has("r2-1-batch-1"), false);
    if (budget === 4) {
      assert.equal(result.result, "blocked");
      assert.equal(f.metadata.size, 2);
    } else {
      assert.equal(result.result, "review");
      assert.match(f.metadata.get("r3-plan").brief, /1600/);
      assert.match(f.metadata.get("r3-plan").brief, /Omit task instructions/);
      const supplied = (s: string) => f.metadata.get(s).brief.split("Previous results: ")[1].split("\nMeasurement:")[0];
      assert.equal(supplied("r3-plan"), supplied("r2-plan"));
      assert.doesNotMatch(f.metadata.get("r3-1-batch-1").brief, /x{100}/);
      assert.match(f.metadata.get("r3-plan").brief, /Missing required column/);
      assert.match(f.metadata.get("r3-1-batch-1").brief, /Missing required column/);
      assert.equal(result.agentSteps, budget);
      assert.equal(f.metadata.size, budget);
      const count = f.calls.length;
      assert.deepEqual(await f.run(), result);
      assert.equal(f.calls.length, count);
    }
  }
});

test("format recovery never accepts an extra instruction, a changed path or a missing criterion", async t => {
  for (const change of [{ instruction: "x".repeat(2044) }, { paths: ["outside"] }, { criterion: "A9" }]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { candidates: 1, maxRounds: 3, maxAgentSteps: 8 });
    const task = { id: "edit", criterion: "A1", paths: ["value"], dependsOn: [] };
    f.hooks["r1-plan"] = () => ({ diagnosis: "invalid", approaches: [{ hypothesis: "try", tasks: [
      { ...task, instruction: "x".repeat(1971) }] }] });
    f.hooks["r2-plan"] = () => ({ diagnosis: "correction", approaches: [{ hypothesis: "retry", tasks: [
      { ...task, ...change }] }] });
    assert.equal((await f.run()).result, "blocked");
    assert.deepEqual([...f.metadata.keys()], ["r1-plan", "r2-plan"]);
    assert.equal(f.record(2).selected, null);
  }
});

test("repair diagnostics require opt-in, a matching digest and bounded safe text", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { directFirst: true, candidates: 1, maxAgentSteps: 4 });
  f.input.checks = [command("test", "if (" + read + " >= 10) {console.error('private diagnostic');process.exit(1)}")];
  f.changes["r1-1-batch-1"] = "11";
  assert.equal((await f.run()).result, "review");
  assert.doesNotMatch(f.metadata.get("r2-plan").brief, /private diagnostic/);
  assert.doesNotMatch(f.metadata.get("r2-1-batch-1").brief, /private diagnostic/);
  const failed = f.journal.get("r1-1-check").value.checks[0];
  assert.equal(repairDiagnostic({ ...failed, outputExcerpt: "substitution" }), undefined);
  assert.equal(repairDiagnostic({ ...failed, stdoutSha256: sha256("mixed") }), undefined);
  const outputExcerpt = "/private/fixture\npassword=example\nMissing declaration";
  assert.equal(repairDiagnostic({ ...failed, outputExcerpt, stderrSha256: sha256(outputExcerpt) }), "Missing declaration");
  const noisy = ["check failed", "panic: no account mapping", "token=hidden", "/private/data", ...Array(14).fill("call stack"), "exit 7"].join("\n");
  const hint = repairDiagnostic({ ...failed, outputExcerpt: noisy, stderrSha256: sha256(noisy) })!;
  assert.match(hint, /panic: no account mapping/);
  assert.doesNotMatch(hint, /private|hidden/);
  assert.match(hint, /exit 7/);
  assert.ok(hint.length <= 600 && hint.split("\n").length <= 4);
});

test("retry authorization and repair checks are validated before agent calls", async t => {
  for (const invalid of [{retryOf:"x"},{retryOf:"a".repeat(32)},{repairChecks:["missing"]},{repairChecks:["test","test"]}]) {
    const f = await fixture(t);
    Object.assign(f.strategy, invalid);
    assert.equal((await f.run()).result, "blocked");
    assert.equal(f.calls.length, 0);
  }
});

test("reserve all writers and reviewers before admitting a round, even across two arms", async t => {
  for (const allowance of [0, 4, -1, 2.5]) {
    const f = await fixture(t);
    f.strategy.maxAgentSteps = allowance;
    assert.equal((await f.run()).result, [0, 4].includes(allowance) ? "exhausted" : "blocked");
    assert.equal(f.metadata.size, 0);
  }
  const f = await fixture(t);
  f.strategy.maxAgentSteps = 5;
  f.input.authorizedWritePaths.push("copy");
  f.hooks["r1-plan"] = () => ({ diagnosis: "Split work", approaches: ["a", "b"].map(hypothesis => ({
    hypothesis, tasks: ["value", "copy"].map(id => ({ id, paths: [id], criterion: "A1", instruction: "Change", dependsOn: [] })),
  })) });
  const result = await f.run();
  assert.equal(result.result, "exhausted");
  assert.equal(result.exhausted, "agent-steps");
  assert.equal(result.agentSteps, 1);
  assert.deepEqual([...f.metadata.keys()], ["r1-plan"]);
  assert.equal(f.record(1).charges.length, 1);
  assert.equal(f.record(1).selected, null);
});

test("a missing planner instruction uses the scoped criterion without buying a correction", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { candidates: 1, maxRounds: 1, maxAgentSteps: 3 });
  f.hooks["r1-plan"] = () => ({ diagnosis: "Inspect number", approaches: [{ hypothesis: "Reduce value",
    tasks: [{ id: "edit", paths: ["value"], criterion: "A1", dependsOn: [] }] }] });
  assert.equal((await f.run()).result, "review");
  assert.deepEqual([...f.metadata.keys()], ["r1-plan", "r1-1-batch-1", "r1-1-review"]);
  assert.match(f.metadata.get("r1-plan").brief, /exactly one.*A1/i);
  assert.match(f.metadata.get("r1-1-batch-1").brief, /Apply the hypothesis/);
});

test("a range cannot stand in for one criterion or admit a writer", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { candidates: 1, maxRounds: 1, maxAgentSteps: 3 });
  f.input.acceptance.push({ id: "A2", text: "Preserve existing interfaces." });
  f.hooks["r1-plan"] = () => ({ diagnosis: "Validate", approaches: [{ hypothesis: "Reduce value",
    tasks: [{ id: "edit", paths: ["value"], criterion: "A1-A2", dependsOn: [], instruction: "Apply both." }] }] });
  assert.equal((await f.run()).result, "blocked");
  assert.deepEqual([...f.metadata.keys()], ["r1-plan"]);
  assert.match(f.record(1).problem, /criterion ID/);
});

test("a stop request during a round allows both arms to finish and prevents the next plan", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { mode: "performance", metric });
  f.hooks["r1-1-batch-1"] = args => {
    f.store.set(prefix + "/stop-after-round", true);
    return { status: "proposed", commit: f.proposal(args.workspace.baseRef, "value", "9") };
  };
  const result = await f.run();
  assert.equal(result.result, "stopped");
  assert.equal(f.record(1).incumbent, result.incumbent);
  assert.ok(f.calls.includes("r1-2-review"));
  assert.ok(!f.calls.includes("r2-plan"));
  assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews"), "");
});

test("feature batches build on the receiver snapshot and preserve one-parent review", async t => {
  const f = await fixture(t);
  f.strategy.candidates = 1;
  f.input.authorizedWritePaths.push("copy");
  f.hooks["r1-plan"] = () => ({ diagnosis: "Two tasks", approaches: [{ hypothesis: "compose", tasks: [
    { id: "one", instruction: "edit", criterion: "A1", paths: ["value"], dependsOn: [] },
    { id: "two", instruction: "copy", criterion: "A1", paths: ["copy"], dependsOn: ["one"] },
  ] }] });
  f.hooks["r1-1-batch-2"] = args => {
    assert.equal(f.git("show", args.workspace.baseRef + ":value"), "9");
    return { status: "proposed", commit: f.proposal(args.workspace.baseRef, "copy", "9") };
  };
  const result = await f.run();
  assert.equal(result.result, "review");
  assert.deepEqual(result.review.record.paths, ["copy", "value"]);
});

test("incomplete evidence and unknown writers block selection even when a competitor passes", async t => {
  const f = await fixture(t);
  f.hooks["r1-2-review"] = () => ({ head: f.input.base, criteria: [] });
  assert.equal((await f.run()).result, "blocked");
  assert.equal(f.record(1).selected, null);
  const g = await fixture(t);
  g.hooks["r1-1-batch-1"] = () => null;
  assert.equal((await g.run()).result, "blocked");
  assert.ok(!g.calls.includes("r1-2-review"));
});

test("duplicate trees and malformed or dirty measurements cannot win", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { mode: "performance", metric });
  for (const key of Object.keys(f.changes)) f.changes[key] = "11";
  const result = await f.run();
  assert.equal(result.result, "plateau");
  assert.ok(!f.calls.includes("r1-2-check"));
  for (const js of ["console.log('bad')", "console.error(3)", "console.log(3);require('fs').writeFileSync('extra','x')"]) {
    const output = await runApprovedChecks(f.input.project, f.input.base, [command("measure", js)]);
    assert.throws(() => measurement(output));
  }
});

test("a planner cannot broaden authority or approve its own usage", () => {
  const objective = { id: "test", generation: 1, criterionIds: ["A1"], authorizedWritePaths: ["a"], maxWaves: 2, maxRepairs: 1 };
  const task = { id: "task", criterion: "A1", instruction: "edit", paths: ["b"], dependsOn: [] };
  assert.throws(() => validatePlan(objective, [{ hypothesis: "new", tasks: [task] }], 1), /authorized/);
  assert.deepEqual(total([charge("attempt", "test", { value: { usage: { tokens: 7, costUsd: 1 } } })]),
    { tokens: null, costUsd: null });
});

test("replayed receiver and store steps are idempotent after a lost journal write", async t => {
  const f = await fixture(t);
  f.strategy.candidates = 1;
  f.strategy.maxRounds = 1;
  f.changes["r1-1-batch-1"] = "11";
  const first = await f.run();
  assert.equal(first.result, "exhausted");
  const checkpoint = f.record(1);
  for (const step of ["r1-1-batch-1-receive", "r1-1-proof", "r1-checkpoint"]) f.journal.delete(step);
  assert.deepEqual(await f.run(), first);
  assert.deepEqual(f.record(1), checkpoint);
  assert.equal(f.calls.filter(name => name === "r1-1-batch-1").length, 1);
  f.journal.delete("r1-checkpoint");
  f.store.set(prefix + "/rounds/1", "{}");
  await assert.rejects(f.run(), /Checkpoint conflict/);
});

test("a stale reviewer cannot consume a replacement verify ref", async t => {
  const f = await fixture(t);
  f.strategy.candidates = 1;
  const ref = "refs/luna-factory/progress/" + runId + "/r1-1-verify";
  f.hooks["r1-1-review"] = ({ workspace }) => {
    f.git("update-ref", ref, f.input.base, workspace.baseRef);
    return { head: workspace.baseRef, criteria: [{ id: "A1", status: "pass", evidence: "Old tree" }] };
  };
  assert.equal((await f.run()).result, "blocked");
  assert.equal(f.git("rev-parse", ref), f.input.base);
  assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews"), "");
});

for (const change of ["authority", "check", "source", "proof"]) {
  test("a restart revalidates the " + change + " before asking for missing review", async t => {
    const f = await fixture(t);
    f.strategy.candidates = 1;
    f.hooks["r1-1-review"] = () => { throw Error("cut"); };
    await assert.rejects(f.run(), /cut/);
    delete f.hooks["r1-1-review"];
    const attempts = f.calls.length;
    if (change === "authority") f.input.generation++;
    if (change === "check") f.journal.get("r1-1-check").value.checks[0].stdoutSha256 = "a".repeat(64);
    if (change === "proof") f.journal.get("r1-1-proof").value.proofs[0] = "b".repeat(64);
    if (change === "source") f.git("switch", "-qc", "replacement");
    const result = await f.run();
    assert.equal(f.calls.slice(attempts).filter(call => call.endsWith("-review")).length, 0);
    assert.equal(result.result, "blocked");
    assert.equal(f.git("for-each-ref", "refs/luna-factory/reviews"), "");
  });
}

test("a veto finishes a stopped round without a winner or another admission", async t => {
  const f = await fixture(t);
  f.strategy.candidates = 1;
  f.hooks["r1-1-review"] = args => {
    f.store.set(prefix + "/stop-after-round", true);
    return { head: args.workspace.baseRef, criteria: [{ id: "A1", status: "fail", evidence: "Missing behavior" }] };
  };
  const result = await f.run();
  assert.equal(result.result, "stopped");
  assert.equal(result.incumbent, f.input.base);
  assert.equal(f.record(1).selected, null);
  assert.match(f.record(1).decisions[0].reason, /Missing behavior/);
  assert.ok(!f.calls.includes("r2-plan"));
});

test("scope violations, empty commits and unsupported bypasses fail before checks", async t => {
  for (const path of ["outside", "value"]) {
    const f = await fixture(t);
    f.strategy.candidates = 1;
    f.hooks["r1-1-batch-1"] = args => ({ status: "proposed", commit: f.proposal(args.workspace.baseRef, path, "10") });
    assert.equal((await f.run()).result, "blocked");
    assert.ok(!f.calls.includes("r1-1-check"));
  }
  const f = await fixture(t);
  Object.assign(f.input, { skipSemanticReview: true });
  assert.equal((await f.run()).result, "blocked");
  assert.equal(f.calls.length, 0);
});

test("baseline gates prevent all agent work on missing regression or already reached target", async t => {
  for (const mode of ["performance", "defect"]) {
    const f = await fixture(t);
    if (mode === "performance") {
      f.input.checks = [command("test", "process.exit(0)")];
      Object.assign(f.input, { predicates: [{ id: "content", criterion: "A1",
        kind: "git.file-sha256", path: "value", sha256: sha256("10\n") }] });
    }
    Object.assign(f.strategy, mode === "performance" ? { mode, metric: { ...metric, target: 10 } }
      : { mode, regression: { check: "test", exitCode: 2 } });
    const receipt = await f.run();
    assert.equal(receipt.result, mode === "performance" ? "already-at-target" : "blocked");
    if (mode === "performance") assert.match(receipt.verification, /^[0-9a-f]{64}$/);
    assert.equal(f.metadata.size, 0);
  }
});

test("a target value cannot waive a failing check or a conflicting file predicate", async t => {
  for (const gate of ["check", "predicate", "unknown"]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { mode: "performance", metric: { ...metric, target: 10 } });
    if (gate === "predicate") {
      f.input.checks = [command("test", "process.exit(0)")];
      Object.assign(f.input, { predicates: [{ id: "content", criterion: "A1",
        kind: "git.file-sha256", path: "value", sha256: sha256("9\n") }] });
    }
    if (gate === "unknown") f.input.checks = [{ id: "test", argv: ["/missing/command"] }];
    assert.equal((await f.run()).result, "blocked", gate);
    assert.equal(f.metadata.size, 0);
    assert.ok(!f.calls.includes("stage-review"));
  }
});

test("the consecutive stall limit resets after improvement and the round ceiling stays hard", async t => {
  for (const [limit, ceiling, expected, count] of [[2, 6, "plateau", 4], [4, 3, "exhausted", 3]] as const) {
    const f = await fixture(t);
    Object.assign(f.strategy, { mode: "performance", metric: { ...metric, minimumGain: 3, target: 1 },
      candidates: 1, maxRounds: ceiling, maxNoImprovementRounds: limit });
    Object.assign(f.changes, { "r3-1-batch-1": "6", "r4-1-batch-1": "5" });
    const result = await f.run();
    assert.equal(result.result, expected);
    assert.equal(result.rounds, count);
    assert.equal(f.record(1).stalls, 1);
    assert.equal(f.record(2).stalls, 0);
    assert.equal(f.record(count).stalls, count - 2);
    assert.ok(!f.calls.includes("r" + (count + 1) + "-plan"));
    assert.ok(!f.calls.includes("r1-1-review"));
  }
});

for (const termination of ["exhausted", "stopped", "plateau"]) {
  test("opt-in review uses the verified earlier incumbent when " + termination, async t => {
    const f = await fixture(t);
    Object.assign(f.strategy, { mode: "performance", metric: { ...metric, target: 1 },
      stageBestOnExit: true, candidates: 1, maxNoImprovementRounds: termination === "plateau" ? 1 : 3 });
    f.changes["r1-1-batch-1"] = "7";
    f.hooks["r2-1-batch-1"] = args => {
      if (termination === "stopped") f.store.set(prefix + "/stop-after-round", true);
      return { status: "proposed", commit: f.proposal(args.workspace.baseRef, "value", "8") };
    };
    const result = await f.run();
    assert.equal(result.result, "review");
    assert.equal(result.termination, termination);
    assert.equal(result.targetMet, false);
    assert.equal(result.bestRound, 1);
    assert.equal(result.score, 7);
    assert.equal(result.review.record.commit, f.record(1).incumbent);
    assert.equal(result.review.record.verification, f.record(1).decisions[0].verification);
    assert.equal(f.git("show", result.review.record.commit + ":value"), "7");
    assert.equal(f.git("rev-parse", "HEAD"), f.input.base);
    assert.ok(!f.calls.includes("r2-1-review"));
  });
}

test("an unknown later review blocks staging even with an earlier improvement", async t => {
  const f = await fixture(t);
  Object.assign(f.strategy, { mode: "performance", metric, candidates: 1, stageBestOnExit: true });
  f.hooks["r2-1-review"] = () => null;
  assert.equal((await f.run()).result, "blocked");
  assert.ok(!f.calls.includes("stage-review"));
});

test("verification timeouts apply to baseline, checks and review and reject invalid limits", async t => {
  for (const settings of [{ checkTimeoutMs: 0 }, { checkTimeoutMs: 86_400_001 }, { reviewTimeoutMinutes: 1.5 },
    { reviewTimeoutMinutes: 1441 }, { maxNoImprovementRounds: 0 }, { maxNoImprovementRounds: -1 }]) {
    const f = await fixture(t);
    Object.assign(f.strategy, settings);
    assert.equal((await f.run()).result, "blocked");
    assert.equal(f.calls.length, 0);
  }
  for (const mode of ["defect", "feature"]) {
    const f = await fixture(t);
    Object.assign(f.strategy, { mode, candidates: 1, checkTimeoutMs: 20 });
    if (mode === "defect") f.strategy.regression = { check: "test", exitCode: 1 };
    f.input.checks[0] = command("test", "setTimeout(() => process.exit(1), 5000)");
    assert.equal((await f.run()).result, "blocked");
    const failed = f.journal.get(mode === "defect" ? "baseline" : "r1-1-check");
    assert.equal(failed.value.status, "unknown");
    assert.ok(!f.calls.includes("r1-1-review"));
  }
  const f = await fixture(t);
  Object.assign(f.strategy, { checkTimeoutMs: 7_200_000, reviewTimeoutMinutes: 95, candidates: 1 });
  assert.equal((await f.run()).result, "review");
  assert.equal(f.metadata.get("r1-1-review").timeout, "95 minutes");
});

test("higher-is-better metrics preserve the best tree and source drift prevents staging", async t => {
  const f = await fixture(t);
  const higher = { ...metric, check: command("rate", "console.log(100 - " + read + ")"), direction: "max", target: 92 };
  Object.assign(f.strategy, { mode: "performance", metric: higher });
  const result = await f.run();
  assert.equal(result.result, "review");
  assert.equal(result.targetMet, true);
  assert.equal(result.score, 92);
  assert.equal(result.rounds, 1);
  assert.equal(f.record(1).selected, 2);

  const g = await fixture(t);
  Object.assign(g.strategy, { mode: "performance", candidates: 1, metric, maxRounds: 1, stageBestOnExit: true });
  g.hooks["r1-1-review"] = args => {
    g.git("switch", "-q", "-c", "different");
    return { head: args.workspace.baseRef, criteria: [{ id: "A1", status: "pass", evidence: "Confirmed" }] };
  };
  assert.equal((await g.run()).result, "blocked");
  assert.equal(g.git("for-each-ref", "refs/luna-factory/reviews"), "");
});

test("a stalled round cannot dispatch the same approach on unchanged input", async t => {
  const f = await fixture(t);
  f.strategy.candidates = 1;
  f.changes["r1-1-batch-1"] = "11";
  f.hooks["r2-plan"] = () => f.journal.get("r1-plan").value;
  assert.equal((await f.run()).result, "blocked");
  assert.match(f.record(2).problem, /Repeated hypothesis/);
  assert.ok(!f.calls.includes("r2-1-batch-1"));
});
