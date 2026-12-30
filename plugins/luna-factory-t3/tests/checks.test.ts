import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runApprovedChecks } from "../workflows/v2/checks.ts";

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
