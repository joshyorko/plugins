import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  assessProof,
  commandArtifact,
  executeProofs,
  extendPredicateRegistry,
  restoreProofEvidence,
  type PredicateAdapter,
  type PredicateSpec,
  type ProofContract,
} from "../workflows/v2/proof.ts";

let scratchRoot: string | undefined;
const contract: ProofContract = {
  generation: "generation-1",
  policy: { id: "canonical-policy", sha256: createHash("sha256").update("policy-v1").digest("hex") },
};

function git(repo: string, ...args: string[]): string {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.toUpperCase().startsWith("GIT_")) env[key] = value;
  }
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_NOSYSTEM = "1";
  return execFileSync("git", args, { cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function repository(): Promise<{ root: string; base: string; clean: string }> {
  scratchRoot ??= await mkdtemp(join(process.cwd(), `codex-luna-v2-proof-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-`));
  const root = await mkdtemp(join(scratchRoot, "repo-"));
  git(root, "init", "--quiet", "--initial-branch=main");
  git(root, "config", "user.name", "Luna Fixture");
  git(root, "config", "user.email", "luna-fixture@example.invalid");
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs/keep.txt"), "unchanged\n");
  await writeFile(join(root, "docs/change.md"), "initial\n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "fixture base");
  const base = git(root, "rev-parse", "HEAD");
  await writeFile(join(root, "docs/change.md"), "clean update\n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "clean subject");
  return { root, base, clean: git(root, "rev-parse", "HEAD") };
}

function pathPredicate(expected: string): PredicateSpec {
  return { id: "keep-file", criterion: "A3", kind: "git.file-sha256", path: "docs/keep.txt", sha256: expected };
}

function diffPredicate(baseCommit: string): PredicateSpec {
  return { id: "diff-check", criterion: "A1", kind: "git.diff-check", baseCommit };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function digestJson(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function rebindProof(value: Record<string, unknown>): Record<string, unknown> {
  const body = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "bindingSha256"));
  return { ...body, bindingSha256: digestJson(body) };
}

test.after(async () => {
  if (scratchRoot) await rm(scratchRoot, { recursive: true, force: true });
});

test("executes fixed Git predicates and records actual subject, inputs, producer, toolchain, and artifacts", async () => {
  const { root, base, clean } = await repository();
  const expected = createHash("sha256").update("unchanged\n").digest("hex");
  const previousGitDir = process.env.GIT_DIR;
  process.env.GIT_DIR = join(root, ".git", "missing-external-dir");
  let evidence;
  try {
    evidence = await executeProofs(root, contract, clean, [diffPredicate(base), pathPredicate(expected)]);
  } finally {
    if (previousGitDir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previousGitDir;
  }

  assert.deepEqual(evidence.map(({ status }) => status), ["pass", "pass"]);
  assert.equal(evidence[0].subject.commit, clean);
  assert.match(evidence[0].subject.tree ?? "", /^[0-9a-f]{40,64}$/);
  assert.equal(evidence[0].generation, contract.generation);
  assert.deepEqual(evidence[0].policy, contract.policy);
  assert.equal(evidence[0].producer, "luna-factory-t3/workflows/v2/proof.ts");
  assert.equal(evidence[0].toolchain.git?.startsWith("git version "), true);
  assert.ok(evidence[0].artifacts.some((item) => item.operation === "git.diff.check" && item.exitCode === 0));
  assert.ok(evidence[1].artifacts.some((item) => item.operation === "git.cat-file.blob" && item.exitCode === 0));

  const exact = await assessProof(root, evidence[1], contract, clean, pathPredicate(expected));
  assert.equal(exact.status, "pass");
  assert.equal(exact.reuse, "exact");
  const narratedCopy = structuredClone(evidence[1]);
  assert.equal((await assessProof(root, narratedCopy, contract, clean, pathPredicate(expected))).status, "unknown");

  const serialized = JSON.parse(JSON.stringify(evidence[0])) as Record<string, unknown>;
  assert.equal((await assessProof(root, serialized, contract, clean, diffPredicate(base))).status, "unknown");
  assert.equal(restoreProofEvidence("trusted"), null);
  assert.equal(restoreProofEvidence(true), null);
  const restored = restoreProofEvidence(serialized);
  assert.ok(restored);
  const restoredAssessment = await assessProof(root, restored, contract, clean, diffPredicate(base));
  assert.equal(restoredAssessment.status, "pass");
  assert.equal(restoredAssessment.reuse, "exact");

  const modifiedArtifact = JSON.parse(JSON.stringify(evidence[0])) as Record<string, unknown>;
  const modifiedArtifacts = modifiedArtifact.artifacts as Array<Record<string, unknown>>;
  modifiedArtifacts[modifiedArtifacts.length - 1].stdoutSha256 = "0".repeat(64);
  assert.equal(restoreProofEvidence(modifiedArtifact), null);

  const badCheck = JSON.parse(JSON.stringify(evidence[0])) as Record<string, unknown>;
  const badCheckArtifacts = badCheck.artifacts as Array<Record<string, unknown>>;
  const lastArtifact = badCheckArtifacts[badCheckArtifacts.length - 1];
  const invalidCheck = {
    operation: "git.status",
    exitCode: lastArtifact.exitCode,
    stdoutSha256: lastArtifact.stdoutSha256,
    stderrSha256: lastArtifact.stderrSha256,
  };
  badCheckArtifacts[badCheckArtifacts.length - 1] = {
    ...invalidCheck,
    sha256: digestJson(invalidCheck),
  };
  Object.assign(badCheck, rebindProof(badCheck));
  assert.equal(restoreProofEvidence(badCheck), null);

  const badProducer = JSON.parse(JSON.stringify(evidence[0])) as Record<string, unknown>;
  badProducer.producer = "agent-report";
  Object.assign(badProducer, rebindProof(badProducer));
  assert.equal(restoreProofEvidence(badProducer), null);

  const contradiction = JSON.parse(JSON.stringify(evidence[0])) as Record<string, unknown>;
  contradiction.status = "false";
  contradiction.predicatePassed = false;
  Object.assign(contradiction, rebindProof(contradiction));
  assert.equal(restoreProofEvidence(contradiction), null);
});

test("receipt narration is unknown while a real failed diff check is false", async () => {
  const { root, base, clean } = await repository();
  await writeFile(join(root, "docs/change.md"), "trailing whitespace \n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "whitespace failure");
  const failed = git(root, "rev-parse", "HEAD");

  const narration = { result: "pass", summary: "The check passed in my report." };
  const reported = await assessProof(root, narration, contract, failed, diffPredicate(base));
  assert.equal(reported.status, "unknown");
  assert.equal(reported.reason, "missing-or-invalid-execution-proof");
  assert.equal((await assessProof(root, undefined, contract, clean, diffPredicate(base))).status, "unknown");

  const [actual] = await executeProofs(root, contract, failed, [diffPredicate(base)]);
  assert.equal(actual.status, "false");
  assert.equal(actual.predicatePassed, false);
  assert.ok(actual.artifacts.some((item) => item.operation === "git.diff.check" && (item.exitCode ?? 0) !== 0));
  assert.equal((await assessProof(root, actual, contract, failed, diffPredicate(base))).status, "false");
});

test("diff proof uses committed candidate attributes from a different checkout", async () => {
  const { root } = await repository();
  await writeFile(join(root, ".gitattributes"), "*.md -whitespace\n");
  git(root, "add", ".gitattributes");
  git(root, "commit", "-qm", "allow whitespace at source");
  const base = git(root, "rev-parse", "HEAD");

  await writeFile(join(root, ".gitattributes"), "*.md whitespace=trailing-space\n");
  await writeFile(join(root, "docs/change.md"), "candidate with trailing space \n");
  git(root, "add", "--all");
  git(root, "commit", "-qm", "require clean whitespace in candidate");
  const candidate = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "--quiet", "--detach", base);

  assert.equal(git(root, "diff", "--check", base, candidate), "");
  const [proof] = await executeProofs(root, contract, candidate, [diffPredicate(base)]);
  assert.equal(proof.status, "false");
  assert.equal(git(root, "status", "--porcelain"), "");
});

test("selectively retains unchanged path proof and invalidates changed paths and complete-tree checks", async () => {
  const { root, base, clean } = await repository();
  const expected = createHash("sha256").update("unchanged\n").digest("hex");
  const [pathProof, treeProof] = await executeProofs(root, contract, clean, [pathPredicate(expected), diffPredicate(base)]);

  await writeFile(join(root, "docs/change.md"), "another clean update\n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "move another path");
  const otherPathMoved = git(root, "rev-parse", "HEAD");
  const retained = await assessProof(root, pathProof, contract, otherPathMoved, pathPredicate(expected));
  assert.equal(retained.status, "pass");
  assert.equal(retained.reuse, "same-path-inputs");
  assert.equal((await assessProof(root, treeProof, contract, otherPathMoved, diffPredicate(base))).status, "stale");

  await writeFile(join(root, "docs/keep.txt"), "changed\n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "move declared path");
  const declaredPathMoved = git(root, "rev-parse", "HEAD");
  const invalidated = await assessProof(root, pathProof, contract, declaredPathMoved, pathPredicate(expected));
  assert.equal(invalidated.status, "stale");
  assert.equal(invalidated.reason, "declared-input-changed");

  const changedGeneration = await assessProof(root, pathProof, { ...contract, generation: "generation-2" }, clean, pathPredicate(expected));
  assert.equal(changedGeneration.status, "stale");
  assert.equal(changedGeneration.reason, "generation-or-policy-changed");

  const changedPolicy = await assessProof(root, pathProof, {
    ...contract,
    policy: { ...contract.policy, sha256: "d".repeat(64) },
  }, clean, pathPredicate(expected));
  assert.equal(changedPolicy.status, "stale");
  assert.equal(changedPolicy.reason, "generation-or-policy-changed");

  const changedPredicate = await assessProof(root, pathProof, contract, clean, pathPredicate("b".repeat(64)));
  assert.equal(changedPredicate.status, "stale");
  assert.equal(changedPredicate.reason, "predicate-changed");
});

test("rejects refs, unsafe paths, and command-shaped predicate data", async () => {
  const { root, clean } = await repository();
  await assert.rejects(executeProofs(root, contract, "HEAD", [diffPredicate(clean)]), /full immutable Git object id/);
  await assert.rejects(executeProofs(root, contract, clean, [diffPredicate("HEAD")]), /full immutable Git object id/);
  await assert.rejects(executeProofs(root, contract, clean, [{
    id: "bad-path", criterion: "A1", kind: "git.file-sha256", path: "../outside", sha256: "a".repeat(64),
  }]), /literal tracked repository path|traverse outside/);
  await assert.rejects(executeProofs(root, contract, clean, [{
    ...diffPredicate(clean), command: "agent-supplied command",
  }]), /Agent-supplied commands/);
});

test("integration code can register another fixed predicate without changing the V1 workflow", async () => {
  const { root, clean } = await repository();
  const adapter: PredicateAdapter = {
    kind: "fixture.tree-marker",
    scope: "tree",
    validate(predicate) {
      if (Object.keys(predicate).sort().join(",") !== "criterion,id,kind,marker" || typeof predicate.marker !== "string") {
        throw new TypeError("invalid fixture predicate");
      }
    },
    async snapshot(_repo, subject) {
      return { fingerprint: createHash("sha256").update(subject.tree).digest("hex"), artifacts: [] };
    },
    async execute(_repo, subject, predicate) {
      const output = Buffer.from(`${subject.tree}:${predicate.marker}`);
      return { passed: true, artifacts: [commandArtifact("fixture.tree-marker", 0, output)] };
    },
  };
  const registry = extendPredicateRegistry(adapter);
  const predicate: PredicateSpec = {
    id: "fixture-marker", criterion: "A4", kind: "fixture.tree-marker", marker: "dogfood",
  };
  const [proof] = await executeProofs(root, contract, clean, [predicate], registry);
  assert.equal(proof.status, "pass");
  assert.equal((await assessProof(root, proof, contract, clean, predicate, registry)).status, "pass");
});
