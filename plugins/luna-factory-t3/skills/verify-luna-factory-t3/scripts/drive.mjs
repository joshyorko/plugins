#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withScratch } from "../../../workflows/lib/scratch.ts";

const pkg = resolve(import.meta.dirname, "../../..");
const lab = join(pkg, "eval");
const git = spawnSync("git", ["--version"], { encoding: "utf8" });
assert.equal(git.status, 0);
assert.ok(Number(process.versions.node.split(".")[0]) >= 24);
for (const name of ["learn", "league", "world", "promotion", "replay"]) {
  assert.ok((await readFile(join(lab, name + ".ts"))).length);
}
const runtime = { node: process.version, git: git.stdout.trim(), package: pkg };
if (process.argv[2] === "doctor") {
  console.log(JSON.stringify(runtime));
  process.exit(0);
}
assert.equal(process.argv[2], "drive", "Use doctor or drive NEW_EVIDENCE_DIRECTORY");
const output = resolve(process.argv[3]);
await mkdir(output, { mode: 0o700 });
const actions = [];
async function run(binary, argv) {
  const r = await withScratch("command", ({ path, env }) => spawnSync(binary, argv, {
    encoding: "utf8", cwd: pkg, timeout: 180000,
    env: { ...env, HOME: path, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1" },
  }));
  actions.push({ binary, argv, status: r.status, stdout: r.stdout, stderr: r.stderr });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
async function drive({ path: scratch }) {
  const dir = join(scratch, "study");
  const db = join(dir, "league");
  const learn = JSON.parse(await run(process.execPath, ["eval/learn.ts", dir]));
  assert.deepEqual(learn.decisions.map(d => d.next.generation), [0, 1, 2, 3]);
  assert.deepEqual(learn.decisions[0].failures, ["ledger", "reconcile"]);
  const status = JSON.parse(await run(process.execPath, ["eval/league.ts", "status", db]));
  assert.equal(status.pricing, "synthetic");
  assert.equal(status.spentMicroUsd, 60000);
  assert.equal(status.events, 4);
  const plan = JSON.parse(await run(process.execPath, ["eval/league.ts", "release", db, "unseen-model"]));
  assert.equal(plan.jobs.length, 6);
  assert.equal(plan.parent, status.parent);
  assert.ok(!JSON.stringify(plan).includes("holdout"));
  assert.deepEqual(JSON.parse(await run(process.execPath, ["eval/league.ts", "status", db])), status);
  const source = join(dir, "source");
  assert.equal(await run("git", ["-C", source, "status", "--porcelain"]), "");
  assert.equal(await run("git", ["-C", source, "remote"]), "");
  assert.equal((await run("git", ["-C", source, "branch", "--format=%(refname:short)"])).trim(), "main");
  const receipts = await Promise.all(learn.decisions.map(async d =>
    JSON.parse(await readFile(join(db, d.parent + ".json"), "utf8"))));
  assert.deepEqual(receipts.map(r => r.verdict.challenger.verified), [1, 3, 3, 3]);
  const ledger = receipt => receipt.after.find(row => row.id === "0/ledger").candidate;
  const files = ["shortcut", "accepted"].map(arm => join(scratch, arm + ".jsonl"));
  for (const [i, arm] of ["shortcut", "accepted"].entries()) {
    await run(process.execPath, ["eval/eval.ts", "score", "--manifest", join(dir, "tasks.json"), "--task", "ledger",
      "--candidate", ledger(receipts[i]), "--arm", arm, "--out", files[i]]);
  }
  const comparison = await run(process.execPath, ["eval/eval.ts", "compare", "--baseline", files[0], "--candidate", files[1]]);
  assert.match(comparison, /Verified outcomes \(all gates\) \| 0\/1 \| 1\/1/);
  await writeFile(join(output, "receipts.json"), JSON.stringify(receipts), { mode: 0o600 });
}
try {
  await withScratch("drive", drive);
} finally {
  await writeFile(join(output, "actions.json"), JSON.stringify({ runtime, actions }), { mode: 0o600 });
}
assert.ok((await readFile(join(output, "receipts.json"))).length);
console.log("Verified trial, ledger and release event. Evidence saved in " + output);
