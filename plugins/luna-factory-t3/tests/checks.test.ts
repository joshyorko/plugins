import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runApprovedChecks } from "../workflows/lib/checks.ts";
import { withScratch } from "../workflows/lib/scratch.ts";

const git = (repo: string, ...args: string[]) => execFileSync("git", [
  "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false",
  "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

async function repoFixture(t: TestContext) {
  const repo = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-checks-test-")));
  t.after(() => rm(repo, { recursive: true, force: true }));
  git(repo, "init", "-qb", "main", "--template=");
  await writeFile(join(repo, "math.mjs"), "export const add = (a, b) => a + b;\n");
  await writeFile(join(repo, "pass.test.mjs"), [
    "import assert from 'node:assert/strict';",
    "import { add } from './math.mjs';",
    "assert.equal(add(2, 3), 5);",
    "console.log('ok:5');",
    "",
  ].join("\n"));
  await writeFile(join(repo, "fail.test.mjs"), [
    "import assert from 'node:assert/strict';",
    "import { add } from './math.mjs';",
    "assert.equal(add(2, 3), 99);",
    "",
  ].join("\n"));
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "fixture");
  const commit = git(repo, "rev-parse", "HEAD");
  return { repo, commit };
}

test("cleanup preserves a sibling worktree that is temporarily offline", async t => {
  const { repo, commit } = await repoFixture(t);
  const sibling = join(repo, ".git", "sibling");
  git(repo, "worktree", "add", "-q", "--detach", sibling, commit);
  await rename(sibling, sibling + ".offline");
  const receipt = await runApprovedChecks(repo, commit, [{ id: "pass", argv: [process.execPath, "pass.test.mjs"] }]);
  assert.equal(receipt.status, "pass");
  await rename(sibling + ".offline", sibling);
  assert.equal(git(sibling, "rev-parse", "HEAD"), commit);
  assert.equal(git(repo, "worktree", "list", "--porcelain").split("worktree ").length - 1, 2);
});

function worktreeCount(repo: string): number {
  return git(repo, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .length;
}

async function temporaryParent(t: TestContext) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "luna-parent-")));
  const keys = ["TMPDIR", "TEMP", "TMP", "TEMPDIR"];
  const previous = keys.map(key => process.env[key]);
  for (const key of keys) process.env[key] = parent;
  t.after(async () => {
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
    await rm(parent, { recursive: true, force: true });
  });
  assert.equal(tmpdir(), parent);
  await writeFile(join(parent, "evidence"), "retained");
  return parent;
}

test("parallel checkouts and sequential commands never lend their parent's scratch to a worker", async t => {
  const { repo, commit } = await repoFixture(t);
  const parent = await temporaryParent(t);
  const probe = `
    const fs = require("node:fs"), path = require("node:path");
    const dir = require("node:os").tmpdir();
    const assert = require("node:assert/strict");
    assert.equal(path.dirname(dir), process.argv[1]);
    assert.notEqual(dir, process.cwd());
    for (const key of ["TMPDIR", "TEMP", "TMP", "TEMPDIR"]) assert.equal(process.env[key], dir);
    assert.equal(fs.statSync(dir).mode & 0o077, 0);
    assert.deepEqual(fs.readdirSync(dir), []);
    fs.writeFileSync(path.join(dir, "my-work"), "only me", { flag: "wx" });
    if (process.argv[2] === "remove") fs.rmSync(dir, { recursive: true });
    console.log(dir);
  `;
  const run = () => runApprovedChecks(repo, commit, ["remove", "leave"].map(id =>
    ({ id, argv: [process.execPath, "-e", probe, parent, id] })));
  const receipts = await Promise.all([run(), run()]);
  for (const receipt of receipts) assert.equal(receipt.status, "pass", receipt.reason);
  assert.equal(new Set(receipts.flatMap(r => r.checks.map(c => c.outputExcerpt))).size, 4);
  assert.equal(process.env.TMPDIR, parent);
  assert.equal(await readFile(join(parent, "evidence"), "utf8"), "retained");
  assert.deepEqual(await readdir(parent), ["evidence"]);
  assert.equal(worktreeCount(repo), 1);
});

test("a failure, timeout, missing executable or invalid commit leaves only parent evidence", async t => {
  const { repo, commit } = await repoFixture(t);
  const parent = await temporaryParent(t);
  const cases = [
    { argv: [process.execPath, "fail.test.mjs"], status: "false" },
    { argv: [process.execPath, "-e", "setInterval(()=>{}, 10000)"], status: "unknown", timeoutMs: 100 },
    { argv: ["luna-test-no-such-program"], status: "unknown" },
    { argv: [process.execPath, "pass.test.mjs"], status: "unknown", pin: "0".repeat(40) },
  ];
  for (const { argv, status, timeoutMs, pin } of cases) {
    const receipt = await runApprovedChecks(repo, pin ?? commit, [{ id: "probe", argv }], { timeoutMs });
    assert.equal(receipt.status, status, receipt.reason);
    assert.deepEqual(await readdir(parent), ["evidence"]);
    assert.equal(worktreeCount(repo), 1);
  }
});

test("scratch cleanup cannot claim an existing path or follow a replacement", async t => {
  const parent = await temporaryParent(t);
  await assert.rejects(withScratch("../other", () => assert.fail()), /Invalid scratch purpose/);
  await assert.rejects(withScratch("failed", async ({ path }) => {
    await writeFile(join(path, "partial"), "incomplete");
    throw new Error("interrupted");
  }), /interrupted/);
  assert.deepEqual(await readdir(parent), ["evidence"]);
  for (const kind of ["directory", "link"]) {
    const moved = join(parent, kind);
    let original = "";
    await assert.rejects(withScratch("replace", async ({ path }) => {
      original = path;
      await rename(path, moved);
      if (kind === "link") await symlink(parent, path, "dir");
      else {
        await mkdir(path);
        await writeFile(join(path, "evidence"), "replacement");
      }
    }), /Scratch directory replaced/);
    assert.equal((await lstat(original)).isSymbolicLink(), kind === "link");
    assert.equal(await readFile(join(original, "evidence"), "utf8"), kind === "link" ? "retained" : "replacement");
  }
});

test("a replaced checkout cannot be removed by Git or used for the next command", async t => {
  const { repo, commit } = await repoFixture(t);
  const parent = await temporaryParent(t);
  const swap = `
    const fs = require("node:fs"), path = require("node:path");
    const cwd = process.cwd();
    require("node:assert/strict").equal(path.dirname(cwd), process.argv[1]);
    fs.renameSync(cwd, cwd + ".moved");
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, "evidence"), "replacement");
  `;
  await assert.rejects(runApprovedChecks(repo, commit, [
    { id: "swap", argv: [process.execPath, "-e", swap, parent] },
    { id: "later", argv: [process.execPath, "-e", "require('node:fs').writeFileSync('later', 'ran')"] },
  ]), /Scratch directory replaced/);
  const name = (await readdir(parent)).find(p => p.endsWith(".moved"))!.slice(0, -6);
  assert.deepEqual(await readdir(join(parent, name)), ["evidence"]);
  assert.equal(await readFile(join(parent, name, "evidence"), "utf8"), "replacement");
  assert.equal(await readFile(join(parent, "evidence"), "utf8"), "retained");
});

test("runApprovedChecks passes a clean check with real digests and cleans up temp worktree", async (t) => {
  const { repo, commit } = await repoFixture(t);
  const res = await runApprovedChecks(repo, commit, [
    { id: "unit", argv: [process.execPath, "pass.test.mjs"] },
  ]);
  assert.equal(res.status, "pass");
  assert.equal(res.checks.length, 1);
  assert.equal(res.checks[0].exitCode, 0);
  assert.match(res.checks[0].stdoutSha256, /^[0-9a-f]{64}$/);
  assert.match(res.bindingSha256, /^[0-9a-f]{64}$/);
  assert.equal(worktreeCount(repo), 1);
  assert.equal(git(repo, "status", "--porcelain=v1"), "");
});

test("runApprovedChecks returns false on real non-zero test exit code with output excerpt", async (t) => {
  const { repo, commit } = await repoFixture(t);
  const res = await runApprovedChecks(repo, commit, [
    { id: "failing", argv: [process.execPath, "fail.test.mjs"] },
  ]);
  assert.equal(res.status, "false");
  assert.equal(res.checks[0].exitCode, 1);
  assert.equal(res.checks[0].status, "false");
  assert.match(res.reason ?? "", /failing exited 1/);
  assert.equal(worktreeCount(repo), 1);
});

test("runApprovedChecks returns unknown when a check mutates the worktree", async (t) => {
  const { repo, commit } = await repoFixture(t);
  const res = await runApprovedChecks(repo, commit, [
    { id: "dirty", argv: [process.execPath, "-e", "require('node:fs').writeFileSync('leaked.txt', 'dirty')"] },
  ]);
  assert.equal(res.status, "unknown");
  assert.equal(res.reason, "worktree-mutated-by-checks");
  assert.equal(worktreeCount(repo), 1);
  assert.equal(git(repo, "status", "--porcelain=v1"), "");
});

test("runApprovedChecks returns unknown on missing binary and leaves no leaked worktree", async (t) => {
  const { repo, commit } = await repoFixture(t);
  const res = await runApprovedChecks(repo, commit, [
    { id: "missing-bin", argv: ["definitely-nonexistent-binary-luna-test-xyz"] },
  ]);
  assert.equal(res.status, "unknown");
  assert.equal(res.checks[0].exitCode, null);
  assert.match(res.reason ?? "", /ENOENT/);
  assert.equal(worktreeCount(repo), 1);
});
