// Receiver-only experiment. No provider, production entrypoint, keep ref or approval signal.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { executeProofs, type PredicateSpec, type ProofEvidence } from "../workflows/v2/proof.ts";

import { approvalRef, baseRef, cancelReview, grantRef, keepRef, receiptRef, retainReviewed } from "./fixtures/retain-reviewed.ts";

const path = "notice.txt";
const limit = 4096;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// All repo paths refer to fresh receiver-created bare repositories. Only fixture code supplies argv.
function git(repo: string, args: string[], input: string | Buffer = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("/usr/bin/git", [
      "--no-replace-objects", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args,
    ], {
      cwd: repo, timeout: 5000, killSignal: "SIGKILL", maxBuffer: 65536,
      env: {
        PATH: "/usr/bin", LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Fixture", GIT_COMMITTER_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
        GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
      },
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin!.on("error", () => { /* execFile reports the command failure. */ });
    child.stdin!.end(input);
  });
}

async function blob(repo: string, data: string | Buffer) {
  return (await git(repo, ["hash-object", "-w", "--no-filters", "--stdin"], data)).trim();
}

function proposalText(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.keys(value).length !== 1 || !Object.hasOwn(value, "text") ||
      !("text" in value) || typeof value.text !== "string") throw new Error("expected only text");
  const text = value.text;
  if (Buffer.byteLength(text) > limit || text.includes("\0") || !text.isWellFormed()) {
    throw new Error("invalid proposal text");
  }
  return text;
}

async function fixture(t: TestContext, mode = "100644", original: string | Buffer = "Action may be required.\n") {
  const repo = await mkdtemp(join(tmpdir(), "luna-literal-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await git(repo, ["init", "--quiet", "--bare", "--template="]);
  const oldBlob = await blob(repo, original);
  const other = await blob(repo, "untouched\n");
  const tree = (await git(repo, ["mktree"], `${mode} blob ${oldBlob}\t${path}\n100644 blob ${other}\tother.txt\n`)).trim();
  const base = (await git(repo, ["commit-tree", tree, "-m", "base"])).trim();
  await git(repo, ["update-ref", baseRef, base]);
  return { repo, base, oldBlob };
}

async function freeze(f: Awaited<ReturnType<typeof fixture>>, generation = 1, expected?: string) {
  const entry = `100644 blob ${f.oldBlob}\t${path}\0`;
  assert.equal(await git(f.repo, ["ls-tree", "-z", f.base, "--", path]), entry, "requires frozen regular 100644 blob");
  const size = Number(await git(f.repo, ["cat-file", "-s", f.oldBlob]));
  assert.ok(size <= limit, "frozen file too large");
  const original = proposalText({ text: await git(f.repo, ["cat-file", "blob", f.oldBlob]) });
  assert.equal((await git(f.repo, ["hash-object", "--no-filters", "--stdin"], original)).trim(), f.oldBlob, "base is not UTF-8");
  const predicate: PredicateSpec = expected === undefined
    ? { id: "layout", criterion: "A1", kind: "git.diff-check", baseCommit: f.base }
    : { id: "known", criterion: "A1", kind: "git.file-sha256", path, sha256: digest(expected) };
  const criterion = expected === undefined ? "Say which action the reader should take and when." : "Match the frozen control.";
  const grant = await blob(f.repo, JSON.stringify({ generation, base: f.base, entry, criterion, predicate, limit, finish: "request-review" }));
  await git(f.repo, ["update-ref", grantRef, grant]); // Trusted fixture owner only.
  return { ...f, generation, grant, predicate, criterion, entry, original };
}
type Frozen = Awaited<ReturnType<typeof freeze>>;

// Git verifies current authority and the base in the same transaction as each fixture checkpoint.
// Identical replay only verifies the existing ref. A competing value cannot replace the winner.
async function record(f: Frozen, ref: string, oid: string) {
  const guard = `verify ${grantRef} ${f.grant}\nverify ${baseRef} ${f.base}\n`;
  try {
    await git(f.repo, ["update-ref", "--stdin"], guard + `create ${ref} ${oid}\n`);
  } catch {
    await git(f.repo, ["update-ref", "--stdin"], guard + `verify ${ref} ${oid}\n`);
  }
}

async function receive(f: Frozen, value: unknown, attempt: number) {
  const text = proposalText(value);
  const oid = await blob(f.repo, text);
  assert.notEqual(oid, f.oldBlob, "proposal must change the file");
  // This fixture owns a flat two-file tree. Read the sibling entry from the exact base.
  const entries = (await git(f.repo, ["ls-tree", "-z", f.base])).split("\0");
  const index = entries.indexOf(f.entry.slice(0, -1));
  assert.ok(index >= 0, "base entry mismatch");
  entries[index] = `100644 blob ${oid}\t${path}`;
  const tree = (await git(f.repo, ["mktree", "-z"], entries.join("\0"))).trim();
  const commit = (await git(f.repo, ["commit-tree", tree, "-p", f.base, "-m", `proposal ${f.grant} ${attempt}`])).trim();
  assert.equal(await git(f.repo, ["diff-tree", "-r", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", f.base, commit]),
    `:100644 100644 ${f.oldBlob} ${oid} M\0${path}\0`);
  await record(f, `refs/canary/attempts/${f.grant}/${attempt}`, commit);
  const contract = { generation: String(f.generation), policy: { id: "literal", sha256: digest(f.grant) } };
  const [proof] = await executeProofs(f.repo, contract, commit, [f.predicate]);
  return { tree, commit, proof };
}

async function run(f: Frozen, propose: (brief: { original: string; criterion: string }, failed?: ProofEvidence) => unknown) {
  let failed: ProofEvidence | undefined;
  for (const attempt of [1, 2]) {
    const { tree, commit, proof } = await receive(f, propose({ original: f.original, criterion: f.criterion }, failed), attempt);
    if (proof.status === "pass") {
      const request = { generation: f.generation, grant: f.grant, base: f.base, tree, commit, proof: proof.bindingSha256 };
      const id = await blob(f.repo, JSON.stringify(request));
      await record(f, `refs/canary/review/${f.grant}`, id);
      return { status: "awaiting-human" as const, id, request };
    }
    failed = proof;
    if (proof.status !== "false") break;
  }
  return { status: "stopped" as const, lastProof: failed };
}

test("semantic edit: one evidence-driven repair reaches review; lost acknowledgement replays one request", async t => {
  const f = await freeze(await fixture(t));
  const propose = (brief: { original: string; criterion: string }, failed?: ProofEvidence) => {
    assert.equal(brief.original, "Action may be required.\n");
    assert.match(brief.criterion, /reader/);
    if (!failed) return { text: "Restart after saving your work.  \n" };
    assert.equal(failed.status, "false");
    assert.equal(failed.predicate.kind, "git.diff-check");
    assert.ok(failed.artifacts.length);
    return { text: "Save your work, then restart.\n" };
  };
  await assert.rejects(async () => {
    await run(f, propose);
    throw new Error("simulated lost acknowledgement after recording review request");
  }, /lost acknowledgement/);
  const recorded = (await git(f.repo, ["rev-parse", `refs/canary/review/${f.grant}`])).trim();
  const first = await run(f, propose);
  assert.equal(first.status, "awaiting-human");
  assert.equal(first.id, recorded);
  assert.equal((await git(f.repo, ["for-each-ref", "--format=%(refname)", "refs/canary/review"])).trim().split("\n").length, 1);
  assert.equal(await git(f.repo, ["rev-parse", baseRef]), f.base + "\n");
});

test("known-answer control treats shell-looking bytes literally; two false proofs exhaust repair", async t => {
  const data = '$(printf example); echo "$HOME"\n';
  const f = await freeze(await fixture(t), 1, data);
  let attempts = 0;
  const stopped = await run(f, () => ({ text: `wrong ${++attempts}\n` }));
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.lastProof?.reason, "tracked-file-digest-mismatch");
  assert.equal(attempts, 2);
  assert.equal(await git(f.repo, ["for-each-ref", "refs/canary/review"]), "");
  const next = await freeze(f, 2, data);
  assert.equal((await run(next, () => ({ text: data }))).status, "awaiting-human");
});

test("malformed proposals and unsafe file modes are rejected", async t => {
  for (const value of [{ text: "x", path: "../elsewhere" }, { text: "\0" }, { text: "\ud800" }, { text: "é".repeat(2049) }, null, []]) {
    assert.throws(() => proposalText(value));
  }
  await assert.rejects(freeze(await fixture(t, "120000")), /regular/);
  await assert.rejects(freeze(await fixture(t, "100644", Buffer.from([255]))), /UTF-8/);
});

test("overlapping proposals yield one winner; changed authority or base blocks even exact replay", async t => {
  const f = await freeze(await fixture(t));
  const outcomes = await Promise.allSettled(["Save, then restart.\n", "Restart after saving.\n"].map(text => run(f, () => ({ text }))));
  assert.equal(outcomes.filter(r => r.status === "fulfilled" && r.value.status === "awaiting-human").length, 1);
  assert.equal(outcomes.filter(r => r.status === "rejected").length, 1);
  const winningText = outcomes[0].status === "fulfilled" ? "Save, then restart.\n" : "Restart after saving.\n";
  const next = await freeze(f, 2);
  await assert.rejects(run(f, () => ({ text: winningText })));
  await git(f.repo, ["update-ref", "-d", baseRef, f.base]);
  await assert.rejects(run(next, () => ({ text: winningText })));
  assert.equal(await git(f.repo, ["for-each-ref", "refs/heads"]), "");
});

async function submittedNotice(t: TestContext) {
  const f = await freeze(await fixture(t));
  const review = await run(f, () => ({ text: "Please save your work before 18:00 UTC.\n" }));
  assert.equal(review.status, "awaiting-human");
  return { f, review };
}

test("only an exact synthetic human grant retains the native notice; lost ack replays once", async t => {
  const { f, review } = await submittedNotice(t);
  assert.equal(review.request.commit, "198c563dcefbc728325d0dca4ef93b415cee9911");
  assert.throws(() => proposalText({ text: "Saved.", humanKeep: review.id }), /expected only text/);
  await assert.rejects(retainReviewed(f, review.id, git)); // Request is public to proposer.
  assert.equal(await git(f.repo, ["for-each-ref", keepRef, receiptRef]), "");
  await git(f.repo, ["update-ref", approvalRef, review.id]); // Test input, no native signal.
  const substituted = await blob(f.repo, JSON.stringify({ ...review.request, commit: f.base }));
  await assert.rejects(retainReviewed(f, substituted, git));
  assert.equal(await git(f.repo, ["for-each-ref", keepRef, receiptRef]), "");
  await assert.rejects(async () => {
    await retainReviewed(f, review.id, git);
    throw new Error("lost ack after commit");
  }, /lost ack/);
  assert.deepEqual(await retainReviewed(f, review.id, git), { commit: review.request.commit, review: review.id });
  assert.equal((await git(f.repo, ["rev-parse", keepRef])).trim(), review.request.commit);
  assert.equal((await git(f.repo, ["rev-parse", receiptRef])).trim(), review.id);
  await assert.rejects(cancelReview(f, review.id, git));
});

test("stale authority, base, review, generation, approval or cancellation blocks retention", async t => {
  for (const changed of ["grant", "base", "review", "generation", "approval", "cancelled"] as const) {
    await t.test(changed, async t => {
      const { f, review } = await submittedNotice(t);
      await git(f.repo, ["update-ref", approvalRef, review.id]);
      switch (changed) {
        case "grant": await freeze(f, 2); break;
        case "base": await git(f.repo, ["update-ref", baseRef, review.request.commit]); break;
        case "review": await git(f.repo, ["update-ref", `refs/canary/review/${f.grant}`, f.grant]); break;
        case "generation": f.generation++; break;
        case "approval": await git(f.repo, ["update-ref", approvalRef, f.grant]); break;
        case "cancelled": await cancelReview(f, review.id, git); break;
      }
      await assert.rejects(retainReviewed(f, review.id, git));
      assert.equal(await git(f.repo, ["for-each-ref", keepRef, receiptRef]), "");
    });
  }
});

test("a preexisting keep, even the same commit without its receipt, is never adopted", async t => {
  const { f, review } = await submittedNotice(t);
  await git(f.repo, ["update-ref", approvalRef, review.id]);
  for (const head of [f.base, review.request.commit]) {
    await git(f.repo, ["update-ref", keepRef, head]);
    await assert.rejects(retainReviewed(f, review.id, git));
    assert.equal((await git(f.repo, ["rev-parse", keepRef])).trim(), head);
    assert.equal(await git(f.repo, ["for-each-ref", receiptRef]), "");
  }
});

test("cancel and retain race produces exactly one terminal effect", async t => {
  const { f, review } = await submittedNotice(t);
  await git(f.repo, ["update-ref", approvalRef, review.id]);
  const [cancel, keep] = await Promise.allSettled([cancelReview(f, review.id, git), retainReviewed(f, review.id, git)]);
  assert.notEqual(cancel.status, keep.status);
  const refs = await git(f.repo, ["for-each-ref", "--format=%(refname)", keepRef, receiptRef, "refs/canary/cancelled"]);
  assert.deepEqual(refs.trim().split("\n"), keep.status === "fulfilled"
    ? [keepRef, receiptRef] : [`refs/canary/cancelled/${review.id}`]);
});
