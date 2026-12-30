import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { prepare } from "../eval/self-host.ts";
import { freezeTrials } from "../eval/holdout.ts";
import { runApprovedChecks } from "../workflows/lib/checks.ts";
import { completeOutput, measurement } from "../workflows/lib/engine.ts";
import { exercise, workload } from "../eval/world.ts";

test("the three verified jobs still require exactly six direct dispatches including replay", async () => {
  for (const kind of workload) {
    const result = await exercise(kind, 151, true);
    assert.deepEqual(result.observed, ["r1-1-batch-1", "r1-1-review"]);
    assert.equal(result.outcome, "review");
    const automatic = await exercise(kind, 151);
    assert.deepEqual(automatic.observed, result.observed, kind);
    assert.equal(automatic.contract, result.contract);
    assert.equal(automatic.outcome, result.outcome);
  }
});

test("a fresh self-host project reports exact checked roles, preserves a sealed workload and has no remote", async t => {
  const root = await mkdtemp(join(tmpdir(), "luna-self-host-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const revision = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: resolve(import.meta.dirname, "../../.."), encoding: "utf8",
  }).trim();
  const { input, strategy } = await prepare(join(root, "trial"), revision);
  const { project, base } = input;
  const frozen = join(root, "freeze.json");
  await freezeTrials(project, frozen);
  await assert.rejects(freezeTrials(project, frozen), { code: "EEXIST" });
  const seal = JSON.parse(await readFile(frozen, "utf8"));
  assert.equal(seal.base, base);
  assert.equal(new Set(seal.seeds).size, 5);
  const approved = input.checks.filter(c => strategy.reviewChecks.includes(c.id));
  const proof = await runApprovedChecks(project, base, approved);
  assert.equal(proof.status, "pass", proof.reason);
  assert.ok(completeOutput(proof.checks[0]));
  const { jobs, controls } = JSON.parse(proof.checks[0].outputExcerpt);
  assert.equal(jobs.length, 3);
  assert.ok(controls.some((entry: string[]) => entry[0] === "unknown" && entry[1] === "blocked"));
  const metric = measurement(await runApprovedChecks(project, base, [strategy.metric.check]));
  assert.equal(metric, jobs.reduce((n: number, job: { observed: string[] }) => n + job.observed.length, 0));
  for (const job of jobs) {
    assert.ok(job.observed.some((step: string) => step.endsWith("-batch-1")));
    assert.ok(job.observed.some((step: string) => step.endsWith("-review")));
  }
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
  assert.equal(git("remote"), "");
  assert.equal(git("rev-parse", "HEAD"), base);
  assert.equal(git("status", "--porcelain"), "");
});
