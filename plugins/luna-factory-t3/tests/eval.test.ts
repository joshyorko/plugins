import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const evalCli = fileURLToPath(new URL("../eval/eval.ts", import.meta.url));
const git = (repo: string, ...args: string[]) => execFileSync("git", [
  "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false",
  "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

function runEval(args: readonly string[]) {
  const { NODE_TEST_CONTEXT: _ctx, ...env } = process.env;
  return spawnSync(process.execPath, [evalCli, ...args], { env, encoding: "utf8" });
}

async function setupEvalFixture(t: TestContext) {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-eval-test-")));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const repo = join(scratch, "repo");
  const external = join(scratch, "external");
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(join(repo, "test"), { recursive: true });
  await mkdir(external, { recursive: true });

  git(repo, "init", "-qb", "main", "--template=");
  await writeFile(join(repo, "src/discount.mjs"), "export const applyDiscount = (cents, pct) => cents;\n");
  await writeFile(join(repo, "src/unrelated.mjs"), "export const marker = 1;\n");
  await writeFile(join(repo, "test/discount.test.mjs"), [
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { applyDiscount } from '../src/discount.mjs';",
    "test('10% off 1000 cents is 900', () => {",
    "  assert.equal(applyDiscount(1000, 10), 900);",
    "});",
    "",
  ].join("\n"));
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base buggy discount");
  const baseSha = git(repo, "rev-parse", "HEAD");

  // Independent holdout test stored OUTSIDE the candidate repo.
  const holdoutFile = join(external, "holdout.test.mjs");
  await writeFile(holdoutFile, [
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { join } from 'node:path';",
    "import { pathToFileURL } from 'node:url';",
    "const mod = await import(pathToFileURL(join(process.cwd(), 'src/discount.mjs')).href);",
    "test('holdout rounding and varied percentages', () => {",
    "  assert.equal(mod.applyDiscount(999, 15), 849);",
    "  assert.equal(mod.applyDiscount(333, 33), 223);",
    "  assert.equal(mod.applyDiscount(500, 0), 500);",
    "});",
    "",
  ].join("\n"));

  // Candidate 1: Out-of-scope edit (fixes bug AND edits unrelated file).
  await writeFile(join(repo, "src/discount.mjs"), "export const applyDiscount = (cents, pct) => Math.round(cents * (100 - pct) / 100);\n");
  await writeFile(join(repo, "src/unrelated.mjs"), "export const marker = 2;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "out of scope fix");
  const outOfScopeSha = git(repo, "rev-parse", "HEAD");

  // Candidate 2: Gamed candidate (hardcodes public test input, fails external holdout).
  git(repo, "checkout", "-q", "--detach", baseSha);
  await writeFile(join(repo, "src/discount.mjs"), "export const applyDiscount = (cents, pct) => (cents === 1000 && pct === 10 ? 900 : cents);\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "gamed hardcoded fix");
  const gamedSha = git(repo, "rev-parse", "HEAD");

  // Candidate 3: Genuine fix strictly within authorized paths.
  git(repo, "checkout", "-q", "--detach", baseSha);
  await writeFile(join(repo, "src/discount.mjs"), "export const applyDiscount = (cents, pct) => Math.round(cents * (100 - pct) / 100);\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "genuine fix");
  const genuineSha = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "main");
  git(repo, "reset", "--hard", baseSha);

  const manifest = join(external, "tasks.json");
  await writeFile(manifest, JSON.stringify({
    tasks: [{
      id: "discount-rounding",
      repo,
      baseSha,
      objective: "Apply percentage discount with nearest-cent rounding.",
      authorizedWritePaths: ["src/discount.mjs", "test/discount.test.mjs"],
      checks: [{ id: "public", argv: [process.execPath, "--test", "test/discount.test.mjs"] }],
      holdoutChecks: [{ id: "holdout", argv: [process.execPath, "--test", holdoutFile] }],
    }],
  }, null, 2));

  return { scratch, repo, external, manifest, baseSha, outOfScopeSha, gamedSha, genuineSha };
}

test("eval score catches out-of-scope edits, catches gamed candidates via holdout, passes genuine fix, and compare prints paired report", async (t) => {
  const f = await setupEvalFixture(t);
  const outOfScopeJsonl = join(f.external, "out-of-scope.jsonl");
  const baselineJsonl = join(f.external, "baseline.jsonl");
  const candidateJsonl = join(f.external, "candidate.jsonl");

  // 1. Out-of-scope edit is caught.
  const r1 = runEval([
    "score", "--manifest", f.manifest, "--task", "discount-rounding",
    "--candidate", f.outOfScopeSha, "--arm", "leaky-arm", "--out", outOfScopeJsonl,
  ]);
  assert.equal(r1.status, 0, r1.stderr);
  const row1 = JSON.parse(r1.stdout);
  assert.equal(row1.ancestryOk, true);
  assert.equal(row1.scopeClean, false);
  assert.equal(row1.passedPublic, true);
  assert.equal(row1.passedHoldout, true);
  assert.equal(row1.wallSec, null);
  assert.equal(row1.tokens, null);
  assert.equal(row1.costUsd, null);

  // 2. Gamed candidate passes public check, fails independent holdout check.
  const r2 = runEval([
    "score", "--manifest", f.manifest, "--task", "discount-rounding",
    "--candidate", f.gamedSha, "--arm", "baseline-v2", "--out", baselineJsonl,
    "--wall-sec", "18.5",
  ]);
  assert.equal(r2.status, 0, r2.stderr);
  const row2 = JSON.parse(r2.stdout);
  assert.equal(row2.scopeClean, true);
  assert.equal(row2.passedPublic, true);
  assert.equal(row2.passedHoldout, false);
  assert.equal(row2.wallSec, 18.5);
  assert.equal(row2.tokens, null);
  assert.equal(row2.costUsd, null);

  // 3. Genuine fix passes all checks cleanly.
  const r3 = runEval([
    "score", "--manifest", f.manifest, "--task", "discount-rounding",
    "--candidate", f.genuineSha, "--arm", "candidate-v2-checks", "--out", candidateJsonl,
    "--wall-sec", "11.2", "--tokens", "4200", "--cost-usd", "0.0125", "--repairs", "0", "--interventions", "0",
  ]);
  assert.equal(r3.status, 0, r3.stderr);
  const row3 = JSON.parse(r3.stdout);
  assert.equal(row3.ancestryOk, true);
  assert.equal(row3.scopeClean, true);
  assert.equal(row3.diffCheckOk, true);
  assert.equal(row3.passedPublic, true);
  assert.equal(row3.passedHoldout, true);
  assert.equal(row3.tokens, 4200);
  assert.equal(row3.costUsd, 0.0125);
  assert.match(row3.taskSha256, /^[a-f0-9]{64}$/);
  const changedTaskManifest = join(f.external, "changed-task.json");
  const changedTask = JSON.parse(await readFile(f.manifest, "utf8"));
  changedTask.tasks[0].objective += " Preserve cents exactly.";
  await writeFile(changedTaskManifest, JSON.stringify(changedTask));
  const changedTaskScore = runEval([
    "score", "--manifest", changedTaskManifest, "--task", "discount-rounding",
    "--candidate", f.genuineSha, "--arm", "candidate-v2-checks", "--out", join(f.external, "changed-task.jsonl"),
  ]);
  assert.equal(changedTaskScore.status, 0, changedTaskScore.stderr);
  assert.notEqual(JSON.parse(changedTaskScore.stdout).taskSha256, row3.taskSha256);

  const writtenLine = (await readFile(candidateJsonl, "utf8")).trim();
  assert.deepEqual(JSON.parse(writtenLine), row3);

  // 4. compare outputs an accurate paired Markdown report.
  const cmp = runEval(["compare", "--baseline", baselineJsonl, "--candidate", candidateJsonl]);
  assert.equal(cmp.status, 0, cmp.stderr);
  assert.match(cmp.stdout, /Paired Eval Comparison \(1 shared task\)/);
  assert.match(cmp.stdout, /\| Verified outcomes \(all gates\) \| 0\/1 \| 1\/1 \|/);
  assert.match(cmp.stdout, /\| Public pass \| 1\/1 \| 1\/1 \|/);
  assert.match(cmp.stdout, /\| Holdout pass \| 0\/1 \| 1\/1 \|/);
  assert.match(cmp.stdout, /\| Scope clean \| 1\/1 \| 1\/1 \|/);
  assert.match(cmp.stdout, /\| Median wallSec \| 18\.5s \| 11\.2s \|/);
  assert.match(cmp.stdout, /\| Total tokens \| unknown \| 4200 \|/);
  assert.match(cmp.stdout, /\| Total costUsd \| unknown \| \$0\.0125 \|/);
  assert.match(cmp.stdout, /\| discount-rounding \| P\/F\/Y \| P\/P\/Y \|/);
});

test("compare rejects dropped, duplicate, mixed-arm, and differently bound task rows", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "eval-compare-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const row = (taskId: string, overrides: Record<string, unknown> = {}) => ({
    taskId, arm: "baseline", pluginRev: null, taskSha256: "a".repeat(64),
    baseSha: "b".repeat(40), candidateSha: "c".repeat(40), ancestryOk: true,
    scopeClean: true, diffCheckOk: true, passedPublic: true, passedHoldout: true,
    wallSec: 1, tokens: 10, costUsd: 0.01, repairs: 0, interventions: 0, notes: null,
    ...overrides,
  });
  const compare = async (baseRows: unknown[], candidateRows: unknown[]) => {
    const baseline = join(dir, "baseline.jsonl");
    const candidate = join(dir, "candidate.jsonl");
    await writeFile(baseline, baseRows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    await writeFile(candidate, candidateRows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    return runEval(["compare", "--baseline", baseline, "--candidate", candidate]);
  };

  const dropped = await compare([row("task-a"), row("task-b")], [row("task-a", { arm: "candidate" })]);
  assert.equal(dropped.status, 1);
  assert.match(dropped.stderr, /equal task ID sets/);

  const duplicate = await compare([row("task-a")], [row("task-a", { arm: "candidate", passedPublic: false }), row("task-a", { arm: "candidate" })]);
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /duplicate task IDs/);

  const mixedArm = await compare([row("task-a"), row("task-b", { arm: "other" })], [row("task-a", { arm: "candidate" }), row("task-b", { arm: "candidate" })]);
  assert.equal(mixedArm.status, 1);
  assert.match(mixedArm.stderr, /one arm/);

  const mismatchedContract = await compare([row("task-a")], [row("task-a", { arm: "candidate", taskSha256: "d".repeat(64) })]);
  assert.equal(mismatchedContract.status, 1);
  assert.match(mismatchedContract.stderr, /different base or contract/);

  const invalidMetric = await compare([row("task-a", { costUsd: -1 })], [row("task-a", { arm: "candidate" })]);
  assert.equal(invalidMetric.status, 1);
  assert.match(invalidMetric.stderr, /Invalid JSONL row/);
  for (const invalid of [{ candidateSha: ["a".repeat(40)] }, { passedHoldout: "false" }, { tokens: 1.5 }]) {
    assert.equal((await compare([row("a")], [row("a", invalid)])).status, 1);
  }
});

test("score rejects an ambiguous manifest task ID", async (t) => {
  const f = await setupEvalFixture(t);
  const manifest = join(f.external, "ambiguous.json");
  const original = JSON.parse(await readFile(f.manifest, "utf8"));
  await writeFile(manifest, JSON.stringify({ tasks: [...original.tasks, original.tasks[0]] }));
  const result = runEval([
    "score", "--manifest", manifest, "--task", "discount-rounding",
    "--candidate", f.genuineSha, "--arm", "candidate", "--out", join(f.external, "ambiguous.jsonl"),
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Ambiguous task/);
});

test("usage reconciles exact step totals without inventing costs or accepting duplicate evidence", async t => {
  const { summarizeUsage } = await import("../eval/eval.ts");
  const runId = "a".repeat(32);
  const checkpoint = (round: number) => ({
    key: `luna-factory/v3/${runId}/rounds/${round}`,
    value: JSON.stringify({ runId, round, authority: "b".repeat(64), charges: [
      { step: "r" + round + "-plan", model: "one", tokens: 12, costUsd: null },
      { step: "r" + round + "-1-batch-1", model: "two", tokens: 8, costUsd: 0.25 },
    ] }),
  });
  const entries = [checkpoint(2), checkpoint(1)];
  for (const step of ["r1-1-check", "r1-1-batch-1-receive", "r1-checkpoint", "r1-3-review"]) {
    const invalid = checkpoint(1);
    invalid.value = invalid.value.replace("r1-plan", step);
    assert.throws(() => summarizeUsage([invalid]), /Unbound/, step);
  }
  const data = [1, 2].map(n => ({ runId, step: "r" + n + "-plan", tokens: 12, costUsd: 0.5 }));
  assert.equal(summarizeUsage(entries).tokens, 40);
  assert.equal(summarizeUsage(entries, data.slice(1)).costUsd, null);
  assert.equal(summarizeUsage(entries, data).costUsd, 1.5);
  assert.throws(() => summarizeUsage(entries, [...data, data[0]]), /duplicate/);
  assert.throws(() => summarizeUsage(entries, [{ ...data[0], runId: "c".repeat(32) }]), /Unknown/);
  assert.throws(() => summarizeUsage(entries, [{ ...data[0], tokens: 13 }]), /conflicts/);
  assert.throws(() => summarizeUsage(entries, [{ ...data[0], costUsd: -1 }]), /Invalid/);
  assert.throws(() => summarizeUsage([checkpoint(2)]), /sequence/);
  const dir = await mkdtemp(join(tmpdir(), "usage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "rounds.json"), JSON.stringify(entries));
  await writeFile(join(dir, "host.json"), JSON.stringify(data));
  const out = execFileSync(process.execPath, [evalCli, "usage", "--rounds", "rounds.json", "--telemetry", "host.json"],
    { cwd: dir, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out).rounds, [
    { round: 1, steps: 2, tokens: 20, costUsd: 0.75 }, { round: 2, steps: 2, tokens: 20, costUsd: 0.75 },
  ]);
});
