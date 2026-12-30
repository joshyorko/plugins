import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { decideReview, stageReview } from "../workflows/lib/candidate.ts";
import { isLiteralPath, sha256 } from "../workflows/lib/git.ts";
import { finishRepository, freezeRepository, planBatches, preparedCommit, receiveBatch } from "../workflows/lib/repository.ts";

const path = "docs/notice.txt";
const original = "Action may be required.\n";
const expected = "Save your work before 18:00 UTC.\n";
const runId = "1".repeat(32);
const candidateRef = "refs/luna-factory/candidates/" + runId;
const keepRef = "refs/heads/luna-factory/" + runId;
const receiptRef = "refs/luna-factory/kept/" + runId;
const discardedRef = "refs/luna-factory/discarded/" + runId;
const reviewRef = "refs/luna-factory/reviews/" + runId;

const git = (repo: string, ...args: string[]) => execFileSync("git", [
  "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false",
  "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

async function fixture(t: TestContext, contents: string | Buffer = original, file = path) {
  const repo = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-test-")));
  t.after(() => rm(repo, { recursive: true, force: true }));
  git(repo, "init", "-qb", "main", "--template=");
  await mkdir(join(repo, dirname(file)), { recursive: true });
  await writeFile(join(repo, file), contents);
  await writeFile(join(repo, "other.txt"), "keep this sibling\n");
  git(repo, "add", "--", file, "other.txt");
  git(repo, "commit", "-qm", "Create maintenance notice");
  const base = git(repo, "rev-parse", "HEAD");
  const authority = { project: repo, base, paths: [file], generation: 1, authority: sha256("fixture authority") };
  const predicate = { id: "notice-exact", criterion: "A1", kind: "git.file-sha256", path: file, sha256: sha256(expected) };
  return { repo, base, authority, predicate };
}

test("receiver commits only scoped edits without the writer staging or committing", async t => {
  const { repo, base, authority } = await fixture(t);
  const tree = join(repo, ".git", "writer");
  git(repo, "worktree", "add", "--detach", tree, base);
  await writeFile(join(tree, path), expected);
  const proposal = await preparedCommit(authority, base, tree, [path]);
  const accepted = await receiveBatch(authority, base, proposal, [path], runId, "r1-1-batch-1");
  assert.equal(git(repo, "show", accepted + ":" + path), expected.trim());
  assert.equal(git(tree, "rev-parse", "HEAD"), base);
  assert.equal(git(tree, "diff", "--cached", "--name-only"), "");
  await writeFile(join(tree, "other.txt"), "outside");
  await assert.rejects(preparedCommit(authority, base, tree, [path]), /unauthorized/);
});

async function commitInWorktree(
  t: TestContext,
  repo: string,
  base: string,
  mutate: (dir: string) => Promise<void>,
): Promise<string> {
  const writer = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-writer-")));
  t.after(async () => {
    try { git(repo, "worktree", "remove", "--force", writer); } catch { /* already gone */ }
    await rm(writer, { recursive: true, force: true });
  });
  git(repo, "worktree", "add", "--detach", writer, base);
  await mutate(writer);
  git(writer, "add", "-A");
  git(writer, "commit", "-qm", "Proposed change");
  return git(writer, "rev-parse", "HEAD");
}

async function reviewed(t: TestContext) {
  const f = await fixture(t);
  const frozen = await freezeRepository(f.authority);
  const proposed = await commitInWorktree(t, f.repo, f.base, async (dir) => {
    await writeFile(join(dir, path), expected);
  });
  const tip = await receiveBatch(frozen, f.base, proposed, [path], runId, "batch-1");
  const result = await finishRepository(frozen, tip, [f.predicate], runId, "verify-1");
  assert.equal(result.status, "pass");
  const review = await stageReview({ ...frozen, paths: result.paths, verification: sha256("verified") }, runId, result);
  const keep = { kind: "keep" as const, completedReview: review.record };
  return { ...f, frozen, result, review, keep };
}

test("receiver verifies the exact nested file and leaves the source index, branch and checkout alone", async (t) => {
  const f = await reviewed(t);
  assert.equal(git(f.repo, "rev-parse", "HEAD"), f.base);
  assert.equal(git(f.repo, "status", "--porcelain=v1"), "");
  assert.equal(git(f.repo, "show", `${f.result.commit}:${path}`), expected.trimEnd());
  assert.equal(git(f.repo, "show", `${f.result.commit}:other.txt`), "keep this sibling");
  assert.equal(git(f.repo, "diff", "--name-only", f.base, f.result.commit), path);
  assert.equal(git(f.repo, "rev-parse", candidateRef), f.result.commit);
  assert.equal(git(f.repo, "rev-parse", reviewRef), f.review.id);
  assert.equal(git(f.repo, "for-each-ref", keepRef, receiptRef), "");
  assert.deepEqual(
    await stageReview({ ...f.frozen, paths: f.result.paths, verification: sha256("verified") }, runId, f.result),
    f.review,
  );
  const wrong = { ...f.result, proofs: [sha256("different proof"), ...f.result.proofs.slice(1)] };
  await assert.rejects(stageReview({ ...f.frozen, paths: f.result.paths, verification: sha256("verified") }, runId, wrong));
});

test("fixed checks reject whitespace or wrong bytes and accept literal shell metacharacters", async (t) => {
  const f = await fixture(t);
  const frozen = await freezeRepository(f.authority);
  const diffCheck = { id: "layout", criterion: "A1", kind: "git.diff-check", baseCommit: f.base };

  const trailing = await commitInWorktree(t, f.repo, f.base, async (dir) => {
    await writeFile(join(dir, path), "Save your work.  \n");
  });
  const trailingTip = await receiveBatch(frozen, f.base, trailing, [path], runId, "batch-1");
  assert.equal((await finishRepository(frozen, trailingTip, [diffCheck], runId, "verify-1")).status, "false");
  assert.equal((await finishRepository(frozen, trailingTip, [], runId, "verify-1")).status, "false");

  const wrong = await commitInWorktree(t, f.repo, f.base, async (dir) => {
    await writeFile(join(dir, path), "The wrong notice.\n");
  });
  const wrongTip = await receiveBatch(frozen, f.base, wrong, [path], runId, "batch-2");
  assert.equal((await finishRepository(frozen, wrongTip, [f.predicate], runId, "verify-1")).status, "false");

  const literal = '$(printf example); echo "$HOME"\n';
  const good = await commitInWorktree(t, f.repo, f.base, async (dir) => {
    await writeFile(join(dir, path), literal);
  });
  const goodTip = await receiveBatch(frozen, f.base, good, [path], runId, "batch-3");
  const result = await finishRepository(frozen, goodTip, [], runId, "verify-2");
  assert.equal(result.status, "pass");
  assert.equal(result.proofs.length, 1);
  assert.equal(git(f.repo, "show", `${result.commit}:${path}`), literal.trimEnd());
  assert.equal(git(f.repo, "for-each-ref", reviewRef, candidateRef), "");
});

test("input rejects unsafe paths, symlinks, detached HEAD, and dirty bases", async (t) => {
  for (const bad of ["", "../elsewhere", "/abs", "a\\b", ".git/config", "docs/*.txt", "a\0b", "bad\ud800", "a".repeat(1025)]) {
    assert.equal(isLiteralPath(bad), false);
  }
  const f = await fixture(t);
  await assert.rejects(freezeRepository({ ...f.authority, paths: ["../elsewhere"] }), /literal paths/);

  const frozen = await freezeRepository(f.authority);
  const linkCommit = await commitInWorktree(t, f.repo, f.base, async (dir) => {
    await unlink(join(dir, path));
    await symlink("../other.txt", join(dir, path));
  });
  await assert.rejects(receiveBatch(frozen, f.base, linkCommit, [path], runId, "batch-1"), /regular file/);

  await writeFile(join(f.repo, path), "dirty");
  await assert.rejects(freezeRepository(f.authority), /must be clean/);
  git(f.repo, "checkout", "--", path);
  git(f.repo, "checkout", "--quiet", "--detach", f.base);
  await assert.rejects(freezeRepository(f.authority), /named source branch/);
});

test("keep rejects stale authority and a preexisting branch, then atomically records exact keep and replay", async (t) => {
  const f = await reviewed(t);
  await assert.rejects(decideReview(f.repo, runId, f.review.id, {
    kind: "keep", completedReview: { ...f.review.record, generation: 2 },
  }), /differs/);
  git(f.repo, "update-ref", keepRef, f.result.commit);
  await assert.rejects(decideReview(f.repo, runId, f.review.id, f.keep));
  assert.equal(git(f.repo, "for-each-ref", receiptRef), "");
  git(f.repo, "update-ref", "-d", keepRef, f.result.commit);
  git(f.repo, "update-ref", "refs/heads/main", f.result.commit, f.base);
  await assert.rejects(decideReview(f.repo, runId, f.review.id, f.keep));
  git(f.repo, "update-ref", "refs/heads/main", f.base, f.result.commit);

  const kept = await decideReview(f.repo, runId, f.review.id, f.keep);
  assert.deepEqual(kept, { result: "kept", review: f.review.id, commit: f.result.commit, branch: keepRef });
  assert.equal(git(f.repo, "rev-parse", keepRef), f.result.commit);
  assert.equal(git(f.repo, "rev-parse", receiptRef), f.review.id);
  assert.equal(git(f.repo, "for-each-ref", candidateRef), "");
  git(f.repo, "update-ref", "refs/heads/main", f.result.commit, f.base);
  assert.deepEqual(await decideReview(f.repo, runId, f.review.id, f.keep), kept);
  await assert.rejects(decideReview(f.repo, runId, f.review.id, { kind: "discard" }));
});

test("discard and keep compete in Git and only one can commit", async (t) => {
  const f = await reviewed(t);
  const discard = { kind: "discard" as const };
  const [kept, discarded] = await Promise.allSettled([
    decideReview(f.repo, runId, f.review.id, f.keep),
    decideReview(f.repo, runId, f.review.id, discard),
  ]);
  assert.notEqual(kept.status, discarded.status);
  assert.equal(git(f.repo, "for-each-ref", candidateRef), "");
  if (discarded.status === "fulfilled") {
    assert.equal(git(f.repo, "rev-parse", discardedRef), f.review.id);
    assert.equal(git(f.repo, "for-each-ref", keepRef, receiptRef), "");
    assert.deepEqual(await decideReview(f.repo, runId, f.review.id, discard), discarded.value);
    await assert.rejects(decideReview(f.repo, runId, f.review.id, f.keep));
  } else {
    assert.equal(git(f.repo, "rev-parse", keepRef), f.result.commit);
    assert.equal(git(f.repo, "rev-parse", receiptRef), f.review.id);
    assert.equal(git(f.repo, "for-each-ref", discardedRef), "");
  }
});

test("receiver rebuilds dependent add, modify and delete batches into one exact review", async (t) => {
  const sourcePath = "src/notice.mjs";
  const f = await fixture(t, "export const deadline = 17;\n", sourcePath);
  const writer = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-writer-")));
  t.after(async () => {
    try { git(f.repo, "worktree", "remove", "--force", writer); } catch { /* already gone */ }
    await rm(writer, { recursive: true, force: true });
  });
  git(f.repo, "worktree", "add", "--detach", writer, f.base);
  const files = [sourcePath, "test/notice.test.mjs", "other.txt"];
  const frozen = await freezeRepository({ ...f.authority, paths: files });
  const content = "// Acceptance fixture for the maintenance notice.\n".repeat(130);
  const large = content + "export const deadline = 18;\n";
  assert.ok(Buffer.byteLength(large) > 4096);
  await writeFile(join(writer, sourcePath), content + "export const deadline = 17;\n");
  await chmod(join(writer, sourcePath), 0o755);
  git(writer, "add", "--", sourcePath);
  git(writer, "commit", "-qm", "Update notice implementation");
  const first = git(writer, "rev-parse", "HEAD");
  const progress = `refs/luna-factory/progress/${runId}`;
  const receivedFirst = await receiveBatch(frozen, f.base, first, [sourcePath], runId, "batch-1");
  assert.equal(git(f.repo, "rev-parse", `${progress}/batch-1`), receivedFirst);
  assert.equal(await receiveBatch(frozen, f.base, first, [sourcePath], runId, "batch-1"), receivedFirst);
  git(f.repo, "prune", "--expire=now");
  await assert.rejects(receiveBatch(frozen, f.base, first, ["other.txt"], runId, "batch-1"), /outside/);
  await assert.rejects(receiveBatch(frozen, receivedFirst, first, [sourcePath], runId, "batch-2"), /parent/);
  git(writer, "checkout", "-q", "--detach", receivedFirst);
  await mkdir(join(writer, "test"));
  await writeFile(join(writer, files[1]), [
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { deadline } from '../src/notice.mjs';",
    "test('deadline is 18 UTC', () => {",
    "  assert.equal(deadline, 18);",
    "});",
    "",
  ].join("\n"));
  await unlink(join(writer, "other.txt"));
  git(writer, "add", "-A");
  git(writer, "commit", "-qm", "Update tests and remove obsolete file");
  const second = git(writer, "rev-parse", "HEAD");
  const failedTip = await receiveBatch(frozen, receivedFirst, second, files.slice(1), runId, "batch-2");
  git(writer, "checkout", "-q", "--detach", failedTip);
  const { NODE_TEST_CONTEXT: _testContext, ...env } = process.env;
  const runTests = () => execFileSync(process.execPath, ["--test", files[1]], {
    cwd: writer, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  assert.throws(runTests, (error: Error & { status?: number; stdout?: string }) =>
    error.status === 1 && !!error.stdout?.includes("17 !== 18"));
  await writeFile(join(writer, sourcePath), large);
  git(writer, "add", "--", sourcePath);
  git(writer, "commit", "-qm", "Correct deadline after test failure");
  const repair = git(writer, "rev-parse", "HEAD");
  const tip = await receiveBatch(frozen, failedTip, repair, files, runId, "repair-2");
  const fixed = { ...f.predicate, sha256: sha256(large) };
  assert.equal((await finishRepository(frozen, tip, [f.predicate], runId, "verify-1")).status, "false");
  const checked = await finishRepository(frozen, tip, [fixed], runId, "verify-3");
  assert.equal(checked.status, "pass");
  assert.equal(git(f.repo, "rev-parse", `${progress}/verify-3`), checked.commit);
  git(f.repo, "prune", "--expire=now");
  assert.equal(git(f.repo, "rev-list", "--parents", "-n1", checked.commit), checked.commit + " " + f.base);
  assert.equal(git(f.repo, "rev-parse", checked.commit + "^{tree}"), git(writer, "rev-parse", "HEAD^{tree}"));
  assert.deepEqual(checked.paths, [...files].sort());
  assert.equal(git(f.repo, "status", "--porcelain=v1"), "");
  git(writer, "checkout", "-q", "--detach", checked.commit);
  assert.match(runTests(), /deadline is 18 UTC/);
  const review = await stageReview({ ...frozen, paths: checked.paths, verification: sha256("test evidence") }, runId, checked);
  assert.equal(git(f.repo, "for-each-ref", progress), "");
  assert.deepEqual(review.record.paths, [...files].sort());
  assert.equal("path" in review.record, false);
  assert.equal(review.record.verification, sha256("test evidence"));
  const keep = { kind: "keep" as const, completedReview: review.record };
  const result = await decideReview(f.repo, runId, review.id, keep);
  assert.equal(git(f.repo, "rev-parse", keepRef), checked.commit);
  assert.deepEqual(await decideReview(f.repo, runId, review.id, keep), result);
});

test("batches must partition literal authority in dependency order", () => {
  const batches = [
    { id: "implementation", paths: ["src/notice.ts"], dependsOn: [] },
    { id: "tests", paths: ["test/notice.test.ts"], dependsOn: ["implementation"] },
  ];
  const paths = batches.flatMap((batch) => batch.paths);
  assert.deepEqual(planBatches(paths, batches), batches);
  assert.throws(() => planBatches(paths, [...batches].reverse()), /earlier/);
  assert.throws(() => planBatches(paths, [batches[0]]), /cover/);
  assert.throws(() => planBatches(paths, [batches[0], { ...batches[1], paths }]), /assigned/);
  assert.throws(() => planBatches(["src", "src/notice.ts"]), /overlap/);
});
