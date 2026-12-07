import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile, mkdir, symlink, chmod, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { boundedText, decideReview, digest, freezeFile, stageReview, verifyProposal } from "../workflows/v2/candidate.ts";

import { freezeRepository, receiveBatch, finishRepository, planBatches } from "../workflows/v2/repository.ts";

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

async function fixture(
  t: TestContext, contents: string | Buffer = original, mode?: "symlink" | "executable", file = path,
) {
  const repo = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-test-")));
  t.after(() => rm(repo, { recursive: true, force: true }));
  git(repo, "init", "-qb", "main", "--template=");
  await mkdir(join(repo, dirname(file)), { recursive: true });
  if (mode === "symlink") await symlink("../other.txt", join(repo, file));
  else await writeFile(join(repo, file), contents);
  if (mode === "executable") await chmod(join(repo, file), 0o755);
  await writeFile(join(repo, "other.txt"), "keep this sibling\n");
  git(repo, "add", "--", file, "other.txt");
  git(repo, "commit", "-qm", "Create maintenance notice");
  const base = git(repo, "rev-parse", "HEAD");
  const input = { project: repo, base, path: file, generation: 1, authority: digest("fixture authority") };
  const predicate = { id: "notice-exact", criterion: "A1", kind: "git.file-sha256", path: file, sha256: digest(expected) };
  return { repo, base, input, predicate };
}

async function reviewed(t: TestContext) {
  const f = await fixture(t);
  const file = await freezeFile(f.input);
  const result = await verifyProposal(file, expected, [f.predicate]);
  assert.equal(result.status, "pass");
  const review = await stageReview(file, runId, result);
  const keep = { kind: "keep" as const, completedReview: review.record };
  return { ...f, file, result, review, keep };
}

test("receiver verifies the exact nested file and leaves the source index, branch and checkout alone", async t => {
  const f = await reviewed(t);
  assert.equal(f.file.original, original);
  assert.equal(git(f.repo, "rev-parse", "HEAD"), f.base);
  assert.equal(git(f.repo, "status", "--porcelain=v1"), "");
  assert.equal(git(f.repo, "show", `${f.result.commit}:${path}`), expected.trimEnd());
  assert.equal(git(f.repo, "show", `${f.result.commit}:other.txt`), "keep this sibling");
  assert.equal(git(f.repo, "diff", "--name-only", f.base, f.result.commit), path);
  assert.equal(git(f.repo, "rev-parse", candidateRef), f.result.commit);
  assert.equal(git(f.repo, "rev-parse", reviewRef), f.review.id);
  assert.equal(git(f.repo, "for-each-ref", keepRef, receiptRef), "");
  assert.deepEqual(await verifyProposal(f.file, expected, [f.predicate]), f.result);
  assert.deepEqual(await stageReview(f.file, runId, f.result), f.review);
  const wrong = { ...f.result, proofs: [digest("different proof"), ...f.result.proofs.slice(1)] };
  await assert.rejects(stageReview(f.file, runId, wrong));
});

test("fixed checks reject the first proposal and accept a corrected replacement", async t => {
  const f = await fixture(t);
  const file = await freezeFile(f.input);
  const diffCheck = { id: "layout", criterion: "A1", kind: "git.diff-check", baseCommit: f.base };
  assert.equal((await verifyProposal(file, "Save your work.  \n", [diffCheck])).status, "false");
  assert.equal((await verifyProposal(file, original, [f.predicate])).status, "false");
  assert.equal((await verifyProposal(file, "The wrong notice.\n", [f.predicate])).status, "false");
  assert.equal((await verifyProposal(file, expected, [f.predicate])).status, "pass");
  const literal = '$(printf example); echo "$HOME"\n';
  const result = await verifyProposal(file, literal, [diffCheck]);
  assert.equal(result.status, "pass");
  assert.equal(git(f.repo, "show", `${result.commit}:${path}`), literal.trimEnd());
  assert.equal(git(f.repo, "for-each-ref", "refs/luna-factory"), "");
});

test("input rejects invalid text, missing files, links, executable files and dirty bases", async t => {
  for (const text of ["\0", "\ud800", "é".repeat(2049)]) assert.equal(boundedText(text), false);
  assert.equal(boundedText("é".repeat(2048)), true);
  for (const mode of ["symlink", "executable"] as const) {
    const f = await fixture(t, original, mode);
    await assert.rejects(freezeFile(f.input), /regular non-executable/);
  }
  const bad = await fixture(t, Buffer.from([255]));
  await assert.rejects(freezeFile(bad.input), /UTF-8/);
  const f = await fixture(t);
  await assert.rejects(freezeFile({ ...f.input, path: "docs" }), /regular/);
  await assert.rejects(freezeFile({ ...f.input, path: "docs/new.txt" }), /regular/);
  await assert.rejects(freezeFile({ ...f.input, path: "../elsewhere" }), /authority/);
  await writeFile(join(f.repo, path), "dirty");
  await assert.rejects(freezeFile(f.input), /must be clean/);
});

test("keep rejects stale authority and a preexisting branch, then atomically records exact keep and replay", async t => {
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

test("discard and keep compete in Git and only one can commit", async t => {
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

test("receiver rebuilds dependent add, modify and delete batches into one exact review", async t => {
  const sourcePath = "src/notice.mjs";
  const f = await fixture(t, "export const deadline = 17;\n", undefined, sourcePath);
  const writer = await realpath(await mkdtemp(join(tmpdir(), "luna-factory-writer-")));
  t.after(() => rm(writer, { recursive: true, force: true }));
  git(f.repo, "worktree", "add", "--detach", writer, f.base);
  const files = [sourcePath, "test/notice.test.mjs", "other.txt"];
  const { path: _legacyPath, ...authority } = f.input;
  const frozen = await freezeRepository({ ...authority, paths: files });
  const content = "// Acceptance fixture for the maintenance notice.\n".repeat(130);
  const large = content + "export const deadline = 18;\n";
  assert.ok(Buffer.byteLength(large) > 4096);
  await writeFile(join(writer, sourcePath), content + "export const deadline = 17;\n");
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
  const tip = await receiveBatch(frozen, failedTip, repair, files, runId, "repair");
  const fixed = { ...f.predicate, sha256: digest(large) };
  assert.equal((await finishRepository(frozen, tip, [f.predicate], runId, "verify-1")).status, "false");
  const checked = await finishRepository(frozen, tip, [fixed], runId, "verify-2");
  assert.equal(checked.status, "pass");
  assert.equal(git(f.repo, "rev-parse", `${progress}/verify-2`), checked.commit);
  git(f.repo, "prune", "--expire=now");
  assert.equal(git(f.repo, "rev-list", "--parents", "-n1", checked.commit), checked.commit + " " + f.base);
  assert.equal(git(f.repo, "rev-parse", checked.commit + "^{tree}"), git(writer, "rev-parse", "HEAD^{tree}"));
  assert.deepEqual(checked.paths, [...files].sort());
  assert.equal(git(f.repo, "status", "--porcelain=v1"), "");
  git(writer, "checkout", "-q", "--detach", checked.commit);
  assert.match(runTests(), /deadline is 18 UTC/);
  const review = await stageReview({ ...frozen, paths: checked.paths, verification: digest("test evidence") }, runId, checked);
  assert.equal(git(f.repo, "for-each-ref", progress), "");
  assert.deepEqual(review.record.paths, [...files].sort());
  assert.equal("path" in review.record, false);
  assert.equal(review.record.verification, digest("test evidence"));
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
  const paths = batches.flatMap(batch => batch.paths);
  assert.deepEqual(planBatches(paths, batches), batches);
  assert.throws(() => planBatches(paths, [...batches].reverse()), /earlier/);
  assert.throws(() => planBatches(paths, [batches[0]]), /cover/);
  assert.throws(() => planBatches(paths, [batches[0], { ...batches[1], paths }]), /assigned/);
  assert.throws(() => planBatches(["src", "src/notice.ts"]), /overlap/);
});
