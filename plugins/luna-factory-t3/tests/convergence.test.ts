import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeCriteria } from "../workflows/v2/checks.ts";

const subject = "a".repeat(40);
const otherSubject = "b".repeat(40);

test("summarizeCriteria converges only when every criterion passes for the exact subject with no obligations", () => {
  const pass = summarizeCriteria(["A1", "A2"], subject, [
    { id: "A1", subject, result: "pass", evidence: "verified diff" },
    { id: "A2", subject, result: "pass", evidence: "verified tests" },
  ]);
  assert.equal(pass.disposition, "converged");
  assert.deepEqual(pass.remainingObligations, []);
  assert.deepEqual(pass.criteria.map((c) => c.truth), ["true", "true"]);
});

test("summarizeCriteria reports semantic-failure when any criterion fails", () => {
  const failed = summarizeCriteria(["A1", "A2"], subject, [
    { id: "A1", subject, result: "fail", evidence: "deadline was 17:00" },
    { id: "A2", subject, result: "pass", evidence: "ok" },
  ]);
  assert.equal(failed.disposition, "semantic-failure");
  assert.deepEqual(failed.remainingObligations, ["A1"]);
  assert.equal(failed.criteria[0].truth, "false");
  assert.equal(failed.criteria[0].reason, "semantic-failure");
});

test("summarizeCriteria keeps unproved, blank-evidence, and missing criteria quiescent", () => {
  const unproved = summarizeCriteria(["A1", "A2", "A3"], subject, [
    { id: "A1", subject, result: "pass", evidence: "   " },
    { id: "A2", subject, result: "unproved", evidence: "not checked" },
  ]);
  assert.equal(unproved.disposition, "quiescent");
  assert.deepEqual(unproved.remainingObligations, ["A1", "A2", "A3"]);
  assert.deepEqual(unproved.criteria.map((c) => c.reason), ["missing-proof", "missing-proof", "missing-proof"]);
});

test("summarizeCriteria detects stale-subject and invalid subjects", () => {
  const stale = summarizeCriteria(["A1"], subject, [
    { id: "A1", subject: otherSubject, result: "pass", evidence: "old commit" },
  ]);
  assert.equal(stale.disposition, "quiescent");
  assert.equal(stale.criteria[0].reason, "stale-subject");
  assert.deepEqual(stale.remainingObligations, ["A1"]);

  const invalid = summarizeCriteria(["A1"], "HEAD", [
    { id: "A1", subject: "HEAD", result: "pass", evidence: "ref" },
  ]);
  assert.equal(invalid.disposition, "quiescent");
  assert.deepEqual(invalid.remainingObligations, ["A1", "objective-contract"]);
});

test("summarizeCriteria keeps open obligations unconverged and flags conflicting evidence", () => {
  const open = summarizeCriteria(["A1"], subject, [
    { id: "A1", subject, result: "pass", evidence: "ok" },
  ], ["operator-check"]);
  assert.equal(open.disposition, "quiescent");
  assert.deepEqual(open.remainingObligations, ["operator-check"]);

  const conflict = summarizeCriteria(["A1"], subject, [
    { id: "A1", subject, result: "pass", evidence: "first" },
    { id: "A1", subject, result: "pass", evidence: "second" },
  ]);
  assert.equal(conflict.disposition, "infrastructure-unknown");
  assert.equal(conflict.criteria[0].reason, "conflicting-evidence");
  assert.deepEqual(conflict.remainingObligations, ["A1"]);
});
