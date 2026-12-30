import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createTasks, learn } from "../eval/learn.ts";
import { compete, freeze, release } from "../eval/league.ts";

async function scratch(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "league-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return join(root, "universe");
}

test("real T3 receivers reject a public-only shortcut, then advance one measured change per generation", async t => {
  const dir = await scratch(t);
  const { decisions, billedUsd } = await learn(dir);
  assert.equal(billedUsd, null);
  assert.deepEqual(decisions.map(d => d.next.generation), [0, 1, 2, 3]);
  assert.deepEqual(decisions[0].failures, ["ledger", "reconcile"]);
  assert.deepEqual(decisions[0].direct, []);
  assert.equal(decisions.at(-1)!.direct.length, 3);
  const receipts = await Promise.all(decisions.map(async d =>
    JSON.parse(await readFile(join(dir, "league", d.parent + ".json"), "utf8"))));
  assert.deepEqual(receipts.map(r => r.verdict.challenger.microUsd), [6000, 8000, 7000, 6000]);
  assert.deepEqual(receipts.map(r => r.verdict.challenger.verified), [1, 3, 3, 3]);
  const plan = await release(join(dir, "league"), "new-release");
  assert.equal(plan.subject.model, decisions.at(-1)!.change);
  assert.ok(!JSON.stringify(plan).includes("holdout"));
  assert.equal(plan.jobs.length, 6);
  const cli = join(import.meta.dirname, "../eval/league.ts");
  const state = JSON.parse(execFileSync(process.execPath, [cli, "status", join(dir, "league")], { encoding: "utf8" }));
  assert.equal(state.spentMicroUsd, 60_000);
  assert.equal(state.events, 4);
  const metadata = await readdir(join(dir, "source", ".git"));
  assert.deepEqual(metadata.filter(name => /^[a-f0-9]{32}(\.lock)?$/.test(name)), []);
  assert.equal(execFileSync("git", ["-C", join(dir, "source"), "status", "--porcelain"], { encoding: "utf8" }), "");
});

test("a replacement symlink cannot point the scored file outside the candidate", async t => {
  const { root, repo, git, manifest } = await createTasks(await scratch(t));
  const db = join(root, "league");
  const [task] = manifest.tasks;
  await freeze(db, { ...manifest, tasks: [task] }, "before");
  const { parent, jobs, model } = await release(db, "after");
  const file = task.authorizedWritePaths[0];
  await writeFile(join(root, "other"), "[]");
  await rm(join(repo, file));
  await symlink(join(root, "other"), join(repo, file));
  git("add", file);
  git("commit", "-qm", "Replace the data with a link");
  const candidate = git("rev-parse", "HEAD");
  const attempts = jobs.map(({ slot }, i) => ({ slot, runId: "test" + i, steps: ["write"], candidate }));
  const charges = attempts.map(({ runId, slot }, i) => ({ runId, slot, candidate, step: "write",
    model: jobs[i].model, microUsd: 10 }));
  await assert.rejects(compete(db, { parent, model, attempts }, { parent, pricing: manifest.pricing, charges }), /regular files/);
  assert.equal((await release(db, "another")).parent, parent);
});

test("release evidence rejects omissions, stale runs, price substitution and changed holdout bytes", async t => {
  const { root, manifest } = await createTasks(await scratch(t));
  const db = join(root, "league");
  await freeze(db, { ...manifest, trials: 2 }, "first");
  const { jobs, parent, model } = await release(db, "second");
  assert.equal(jobs[0].model, "first");
  assert.equal(jobs[jobs.length / 2].model, "second");
  const attempts = jobs.map(({ slot }, i) => ({ slot, runId: "r" + i, steps: ["failed", "retry"], candidate: null }));
  const charges = attempts.flatMap(({ runId, steps, slot, candidate }, i) => steps.map(step =>
    ({ runId, step, slot, candidate, model: jobs[i].model, microUsd: 1 as number | null })));
  const meter = { parent, charges, pricing: manifest.pricing };
  const event = { attempts, parent, model };
  await assert.rejects(compete(db, { ...event, attempts: attempts.slice(1) }, meter), /assignment/);
  await assert.rejects(compete(db, event, { ...meter, charges: charges.slice(1) }), /observer/);
  const swapped = { ...event, attempts: [{ ...attempts[0], candidate: "b".repeat(40) }, ...attempts.slice(1)] };
  await assert.rejects(compete(db, swapped, meter), /misattributed/);
  await assert.rejects(compete(db, event, { ...meter, charges: [...charges, charges[0]] }), /Duplicate/);
  await assert.rejects(compete(db, event, { ...meter, pricing: "observed" }), /price source/);
  const missing = structuredClone(meter);
  missing.charges[1].microUsd = null;
  const result = await compete(db, event, missing);
  assert.equal(result.next.model, "first");
  assert.deepEqual(await compete(db, event, missing), result);
  await assert.rejects(compete(db, event, meter), /Stale/);
  const next = await release(db, "third");
  await assert.rejects(compete(db, { ...event, model: "third", parent: next.parent },
    { ...meter, parent: next.parent }), /previously charged/);
  await appendFile(manifest.tasks[0].holdoutChecks[0].argv[1], "\n");
  await assert.rejects(release(db, "fourth"), /holdout changed/);
});
