import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { stageReview, type Review } from "../workflows/v2/candidate.ts";
import { sha256 as digest } from "../workflows/v2/git.ts";

const runId = "1".repeat(32);
const cli = fileURLToPath(new URL("../workflows/v2/review.ts", import.meta.url));
const git = (repo: string, ...args: string[]) => execFileSync("git", [
  "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

async function fixture(format: "legacy" | "current") {
  const repo = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-review-cli-")));
  git(repo, "init", "-qb", "main", "--template=");
  await writeFile(join(repo, "notice.txt"), "original\n");
  git(repo, "add", "--", "notice.txt");
  git(repo, "commit", "-qm", "base");
  const base = git(repo, "rev-parse", "HEAD");
  await writeFile(join(repo, "notice.txt"), "candidate\n");
  git(repo, "add", "--", "notice.txt");
  git(repo, "commit", "-qm", "candidate");
  const commit = git(repo, "rev-parse", "HEAD");
  const tree = git(repo, "rev-parse", "HEAD^{tree}");
  git(repo, "reset", "--hard", base);
  const review: Review = {
    project: repo, runId, sourceRef: "refs/heads/main", base,
    ...(format === "legacy" ? { path: "notice.txt" } : { paths: ["notice.txt"], verification: digest("verification") }),
    generation: 1, authority: digest("authority"), commit, tree,
    proofs: [digest("proof-1"), digest("proof-2")],
  };
  const staged = await stageReview(review, runId, { status: "pass", commit, tree, proofs: review.proofs });
  const stubDir = await mkdtemp(join(tmpdir(), "luna-factory-t3-stub-"));
  const stub = join(stubDir, "t3");
  await writeFile(stub, `#!/bin/sh
test "$#" = 4 && test "$1" = workflow && test "$2" = show && test "$3" = '${runId}' && test "$4" = --json || exit 2
cat "$T3_FIXTURE_RESPONSE"
`);
  await chmod(stub, 0o755);
  const response = join(stubDir, "response.json");
  const env = { ...process.env, PATH: `${stubDir}:${process.env.PATH}`, T3_FIXTURE_RESPONSE: response };
  return { repo, base, commit, staged, stubDir, response, env };
}

function refs(repo: string) {
  return git(repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/luna-factory", "refs/heads/luna-factory");
}

function nativeRun(reviewId: string, record: Review, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({ run: {
    runId, status: "completed", workflow: "luna-factory", version: 2,
    result: { result: "review", review: { id: reviewId, record } }, ...overrides,
  } });
}

for (const [format, version] of [["legacy", 2], ["current", 2], ["current", 3]] as const) {
  test(`review CLI keeps V${version} ${format} completed native reviews and writes exact Git refs`, async t => {
    const f = await fixture(format);
    t.after(async () => { await rm(f.repo, { recursive: true, force: true }); await rm(f.stubDir, { recursive: true, force: true }); });
    await writeFile(f.response, nativeRun(f.staged.id, f.staged.record,
      version === 3 ? { workflow: "luna-factory-v3", version } : {}));
    const result = spawnSync(process.execPath, [cli, "keep", runId, f.staged.id], { cwd: f.repo, env: f.env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      result: "kept", review: f.staged.id, commit: f.commit, branch: `refs/heads/luna-factory/${runId}`,
    });
    assert.equal(git(f.repo, "rev-parse", `refs/heads/luna-factory/${runId}`), f.commit);
    assert.equal(git(f.repo, "rev-parse", `refs/luna-factory/kept/${runId}`), f.staged.id);
    assert.equal(git(f.repo, "rev-parse", "HEAD"), f.base);
    const replay = spawnSync(process.execPath, [cli, "keep", runId, f.staged.id], { cwd: f.repo, env: f.env, encoding: "utf8" });
    assert.equal(replay.status, 0, replay.stderr);
    assert.equal(replay.stdout, result.stdout);
    assert.equal(git(f.repo, "status", "--porcelain=v1"), "");
  });
}

test("review CLI rejects incomplete and mismatched native reviews before Git writes", async t => {
  const f = await fixture("current");
  t.after(async () => { await rm(f.repo, { recursive: true, force: true }); await rm(f.stubDir, { recursive: true, force: true }); });
  const before = refs(f.repo);
  const head = git(f.repo, "rev-parse", "HEAD");
  const cases = [
    nativeRun(f.staged.id, f.staged.record, { status: "running" }),
    nativeRun(f.staged.id, f.staged.record, { workflow: "luna-factory-v3" }),
    nativeRun(f.staged.id, f.staged.record, { version: 3 }),
    nativeRun("2".repeat(40), f.staged.record),
    nativeRun(f.staged.id, { ...f.staged.record, generation: 2 }),
  ];
  for (const response of cases) {
    await writeFile(f.response, response);
    const result = spawnSync(process.execPath, [cli, "keep", runId, f.staged.id], { cwd: f.repo, env: f.env, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.equal(refs(f.repo), before);
    assert.equal(git(f.repo, "rev-parse", "HEAD"), head);
    assert.equal(git(f.repo, "status", "--porcelain=v1"), "");
  }
});
