import assert from "node:assert/strict";

type Snapshot = { repo: string; base: string; grant: string; generation: number };
type Git = (repo: string, args: string[], input?: string) => Promise<string>;
export const baseRef = "refs/canary/base";
export const grantRef = "refs/canary/grant";

// The receiver owns these refs in a disposable bare repo. Only the synthetic human
// fixture supplies the separate approval ref. A review request alone grants nothing.
export const approvalRef = "refs/canary/human-keep";
export const keepRef = "refs/canary/retained";
export const receiptRef = "refs/canary/retention-request";

export async function retainReviewed(f: Snapshot, id: string, git: Git) {
  assert.match(id, /^[0-9a-f]{40}$/);
  const request = JSON.parse(await git(f.repo, ["cat-file", "blob", id]));
  assert.equal(request.base, f.base);
  assert.equal(request.grant, f.grant);
  assert.equal(request.generation, f.generation);
  assert.match(request.commit, /^[0-9a-f]{40}$/);
  const guards = [
    `verify ${baseRef} ${f.base}`,
    `verify ${grantRef} ${f.grant}`,
    `verify refs/canary/review/${f.grant} ${id}`,
    `verify ${approvalRef} ${id}`,
    `verify refs/canary/cancelled/${id} ${"0".repeat(40)}`,
  ];
  const transaction = (operation: "create" | "verify") => git(f.repo, ["update-ref", "--stdin"], [
    ...guards, `${operation} ${keepRef} ${request.commit}`, `${operation} ${receiptRef} ${id}`, "",
  ].join("\n"));
  try {
    await transaction("create");
  } catch {
    // A lost success acknowledgement is distinguishable from a collision only
    // when BOTH durable refs and the current guards match.
    await transaction("verify");
  }
  return { commit: request.commit, review: id };
}

// Cancellation and retention compete in one Git ref store. Cancellation cannot
// claim it stopped a retention that already committed.
export async function cancelReview(f: Snapshot, id: string, git: Git) {
  assert.match(id, /^[0-9a-f]{40}$/);
  await git(f.repo, ["update-ref", "--stdin"], [
    `verify refs/canary/review/${f.grant} ${id}`,
    `verify ${receiptRef} ${"0".repeat(40)}`,
    `create refs/canary/cancelled/${id} ${id}`, "",
  ].join("\n"));
}
