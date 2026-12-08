import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { digestPattern, idPattern, isLiteralPath, objectId, runGit, sha256, stableJson, type GitResult } from "./git.ts";

const FORMAT = "luna-factory-proof/v2";
const PRODUCER = "luna-factory-t3/workflows/v2/proof.ts";
const MAX_PREDICATES = 8;
const criterionPattern = /^A[1-9][0-9]*$/;
const operationPattern = /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/;
const forbiddenKeys = new Set(["argv", "command", "exec", "executable", "program", "shell"]);

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type PredicateSpec = Readonly<Record<string, JsonValue> & { id: string; criterion: string; kind: string }>;
export type ProofStatus = "pass" | "false" | "unknown" | "stale";
export type PredicateScope = "tree" | "path";
export type GitSubject = Readonly<{ commit: string; tree: string }>;
export type PolicyBinding = Readonly<{ id: string; sha256: string }>;
export type ProofContract = Readonly<{ generation: string; policy: PolicyBinding }>;
export type CommandArtifact = Readonly<{ operation: string; exitCode: number | null; stdoutSha256: string; stderrSha256: string; sha256: string }>;
export type ProofEvidence = Readonly<{
  format: typeof FORMAT; status: Exclude<ProofStatus, "stale">; predicatePassed: boolean | null;
  generation: string; criterion: string; predicate: PredicateSpec; scope: PredicateScope;
  subject: Readonly<{ commit: string; tree: string | null }>; inputFingerprint: string | null;
  policy: PolicyBinding; toolchain: Readonly<{ node: string; git: string | null }>;
  producer: typeof PRODUCER; artifacts: readonly CommandArtifact[]; reason?: string; bindingSha256: string;
}>;
export type ProofAssessment = Readonly<{ status: ProofStatus; subject: GitSubject | null; reason?: string; evidence?: ProofEvidence }>;

function artifact(operation: string, result: GitResult): CommandArtifact {
  const body = { operation, exitCode: result.exitCode, stdoutSha256: sha256(result.stdout), stderrSha256: sha256(result.stderr) };
  return Object.freeze({ ...body, sha256: sha256(stableJson(body)) });
}

function sanitizeJson(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(sanitizeJson);
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError("Predicate data must be plain JSON.");
    const out: Record<string, JsonValue> = {};
    for (const key of Object.keys(value).sort()) {
      if (forbiddenKeys.has(key.toLowerCase())) throw new TypeError("Agent-supplied commands are not predicates.");
      out[key] = sanitizeJson((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  throw new TypeError("Predicate data must be plain JSON.");
}

function hasExactKeys(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((k) => keys.includes(k)) && keys.every((k) => allowed.has(k));
}

function validateContract(contract: ProofContract): void {
  if (!contract || typeof contract.generation !== "string" || !contract.generation.trim() || contract.generation.length > 200 ||
      !contract.policy || !idPattern.test(contract.policy.id) || !digestPattern.test(contract.policy.sha256)) {
    throw new TypeError("Contract generation, policy id, and SHA-256 digest are required.");
  }
}

const predicateScope = (kind: string): PredicateScope | null =>
  kind === "git.diff-check" ? "tree" : kind === "git.file-sha256" ? "path" : null;

function normalizePredicate(value: PredicateSpec): PredicateSpec {
  const normalized = sanitizeJson(value);
  if (!normalized || Array.isArray(normalized) || typeof normalized !== "object") throw new TypeError("Predicate declaration must be an object.");
  const pred = normalized as PredicateSpec;
  if (!idPattern.test(String(pred.id ?? "")) || !criterionPattern.test(String(pred.criterion ?? "")) || !idPattern.test(String(pred.kind ?? ""))) {
    throw new TypeError("Predicate id, criterion, or kind is invalid.");
  }
  if (Buffer.byteLength(stableJson(pred), "utf8") > 8_192) throw new TypeError("Predicate declaration is too large.");
  if (pred.kind === "git.diff-check") {
    if (!hasExactKeys(pred, ["id", "criterion", "kind", "baseCommit"]) || typeof pred.baseCommit !== "string") {
      throw new TypeError("git.diff-check requires only an exact baseCommit object id.");
    }
    if (!objectId.test(pred.baseCommit)) throw new TypeError("Expected a full immutable Git object id.");
  } else if (pred.kind === "git.file-sha256") {
    if (!hasExactKeys(pred, ["id", "criterion", "kind", "path", "sha256"]) ||
        typeof pred.path !== "string" || typeof pred.sha256 !== "string" || !digestPattern.test(pred.sha256)) {
      throw new TypeError("git.file-sha256 requires a literal path and expected SHA-256 digest.");
    }
    if (!isLiteralPath(pred.path)) throw new TypeError("Predicate path must be a literal tracked repository path.");
  } else throw new TypeError("Predicate kind is not registered.");
  return pred;
}

async function resolveSubject(repo: string, commit: string) {
  if (!objectId.test(commit)) throw new TypeError("Expected a full immutable Git object id.");
  const commitRes = await runGit(repo, ["rev-parse", "--verify", "--end-of-options", `${commit}^{commit}`]);
  const artifacts = [artifact("git.rev-parse.commit", commitRes)];
  if (commitRes.exitCode === null) return { subject: null, artifacts, reason: commitRes.failure ?? "commit-resolution-incomplete" };
  if (commitRes.exitCode !== 0 || commitRes.stdout.toString("utf8").trim() !== commit) throw new TypeError("Commit object id is invalid or unavailable.");
  const treeRes = await runGit(repo, ["rev-parse", "--verify", "--end-of-options", `${commit}^{tree}`]);
  artifacts.push(artifact("git.rev-parse.tree", treeRes));
  if (treeRes.exitCode === null) return { subject: null, artifacts, reason: treeRes.failure ?? "tree-resolution-incomplete" };
  const tree = treeRes.stdout.toString("utf8").trim();
  if (treeRes.exitCode !== 0 || !objectId.test(tree)) throw new TypeError("Commit tree is invalid or unavailable.");
  return { subject: { commit, tree } as GitSubject, artifacts };
}

async function executeDiffCheck(repo: string, subject: GitSubject, baseCommit: string) {
  const base = await resolveSubject(repo, baseCommit);
  if (!base.subject) return { passed: null, fingerprint: null, artifacts: base.artifacts, reason: base.reason };
  const fingerprint = sha256(stableJson({ base: base.subject, subject, attributes: "candidate-index" }));
  const gitDir = await runGit(repo, ["rev-parse", "--absolute-git-dir"]);
  const directory = gitDir.stdout.toString("utf8").replace(/\r?\n$/, "");
  const artifacts = [...base.artifacts, artifact("git.rev-parse.git-dir", gitDir)];
  if (gitDir.exitCode !== 0 || !isAbsolute(directory)) return { passed: null, fingerprint, artifacts, reason: "diff-check-git-directory-unavailable" };
  const scratch = await mkdtemp(join(tmpdir(), "luna-factory-attributes-"));
  try {
    const worktree = join(scratch, "worktree");
    const index = join(scratch, "index");
    await mkdir(worktree);
    const loc = [`--git-dir=${directory}`, `--work-tree=${worktree}`];
    const loaded = await runGit(worktree, [...loc, "read-tree", subject.commit], { index });
    artifacts.push(artifact("git.read-tree.diff-subject", loaded));
    if (loaded.exitCode !== 0) return { passed: null, fingerprint, artifacts, reason: "diff-check-candidate-index-unavailable" };
    const diff = await runGit(worktree, [
      ...loc, "diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "--check", baseCommit, "--",
    ], { index });
    artifacts.push(artifact("git.diff.check", diff));
    const passed = diff.exitCode === 0 ? true : diff.exitCode === 2 ? false : null;
    return { passed, fingerprint, artifacts, ...(passed === true ? {} : { reason: passed === false ? "git-diff-check-failed" : "diff-check-incomplete" }) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function executeFileSha256(repo: string, subject: GitSubject, path: string, expectedSha256: string) {
  const listed = await runGit(repo, ["ls-tree", "-rz", "--full-tree", subject.commit, "--", path]);
  const artifacts = [artifact("git.ls-tree.path", listed)];
  if (listed.exitCode !== 0) return { passed: null, fingerprint: null, artifacts, reason: listed.failure ?? "path-lookup-incomplete" };
  let entry: { mode: string; type: string; oid: string } | null = null;
  for (const row of listed.stdout.toString("utf8").split("\0").filter(Boolean)) {
    const tab = row.indexOf("\t");
    if (tab < 0 || row.slice(tab + 1) !== path) continue;
    const [mode, type, oid] = row.slice(0, tab).split(" ");
    if (mode && type && oid && objectId.test(oid)) entry = { mode, type, oid };
    break;
  }
  const regular = entry?.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
  const fingerprint = sha256(stableJson({
    path, tracked: entry !== null, content: regular ? entry!.oid : null,
    kind: entry === null ? "missing" : regular ? "regular-file" : "unsupported",
  }));
  if (!regular || !entry) return { passed: false, fingerprint, artifacts, reason: "tracked-regular-file-missing" };
  const blob = await runGit(repo, ["cat-file", "blob", entry.oid]);
  artifacts.push(artifact("git.cat-file.blob", blob));
  if (blob.exitCode !== 0) return { passed: null, fingerprint, artifacts, reason: blob.failure ?? "blob-read-incomplete" };
  const actual = sha256(blob.stdout);
  return { passed: actual === expectedSha256, fingerprint, artifacts, ...(actual === expectedSha256 ? {} : { reason: "tracked-file-digest-mismatch" }) };
}

export async function executeProofs(
  repo: string, contract: ProofContract, commit: string, predicates: readonly PredicateSpec[],
): Promise<ProofEvidence[]> {
  validateContract(contract);
  if (!isAbsolute(repo)) throw new TypeError("Repository path must be absolute.");
  if (!predicates.length || predicates.length > MAX_PREDICATES) throw new TypeError(`Provide between one and ${MAX_PREDICATES} predicates.`);
  const normalized = predicates.map(normalizePredicate);
  if (new Set(normalized.map((p) => p.id)).size !== normalized.length || new Set(normalized.map((p) => p.criterion)).size !== normalized.length) {
    throw new TypeError("Predicate ids and criteria must be unique.");
  }
  const resolved = await resolveSubject(repo, commit);
  const gitVer = await runGit(repo, ["--version"]);
  const gitVersion = gitVer.exitCode === 0 ? gitVer.stdout.toString("utf8").trim() || null : null;
  const verArtifact = artifact("git.version", gitVer);
  const results: ProofEvidence[] = [];
  for (const pred of normalized) {
    const scope = predicateScope(pred.kind)!;
    const artifacts = [...resolved.artifacts, verArtifact];
    let fingerprint: string | null = null;
    let passed: boolean | null = null;
    let reason = resolved.reason ?? (gitVersion ? undefined : "git-toolchain-unavailable");
    if (resolved.subject && gitVersion) {
      const outcome = pred.kind === "git.diff-check"
        ? await executeDiffCheck(repo, resolved.subject, pred.baseCommit as string)
        : await executeFileSha256(repo, resolved.subject, pred.path as string, pred.sha256 as string);
      artifacts.push(...outcome.artifacts);
      fingerprint = outcome.fingerprint;
      passed = outcome.passed;
      reason = outcome.reason;
    }
    const body = {
      format: FORMAT, status: passed === true ? "pass" as const : passed === false ? "false" as const : "unknown" as const,
      predicatePassed: passed, generation: contract.generation, criterion: pred.criterion, predicate: pred, scope,
      subject: { commit: resolved.subject?.commit ?? commit, tree: resolved.subject?.tree ?? null },
      inputFingerprint: fingerprint, policy: contract.policy, toolchain: { node: process.version, git: gitVersion },
      producer: PRODUCER, artifacts, ...(reason ? { reason } : {}),
    };
    results.push(Object.freeze({ ...body, bindingSha256: sha256(stableJson(body)) }));
  }
  return results;
}

function isArtifact(value: unknown): value is CommandArtifact {
  if (!hasExactKeys(value, ["operation", "exitCode", "stdoutSha256", "stderrSha256", "sha256"])) return false;
  const item = value as CommandArtifact;
  return typeof item.operation === "string" && operationPattern.test(item.operation) &&
    (item.exitCode === null || (Number.isInteger(item.exitCode) && item.exitCode >= 0)) &&
    digestPattern.test(item.stdoutSha256) && digestPattern.test(item.stderrSha256) && digestPattern.test(item.sha256) &&
    sha256(stableJson({ operation: item.operation, exitCode: item.exitCode, stdoutSha256: item.stdoutSha256, stderrSha256: item.stderrSha256 })) === item.sha256;
}

export function restoreProofEvidence(value: unknown): ProofEvidence | null {
  try {
    const serialized = sanitizeJson(value);
    if (!hasExactKeys(serialized, [
      "format", "status", "predicatePassed", "generation", "criterion", "predicate", "scope", "subject",
      "inputFingerprint", "policy", "toolchain", "producer", "artifacts", "bindingSha256",
    ], ["reason"])) return null;
    const item = serialized as unknown as ProofEvidence;
    if (item.format !== FORMAT || !["pass", "false", "unknown"].includes(item.status) || item.producer !== PRODUCER ||
        typeof item.criterion !== "string" || !criterionPattern.test(item.criterion) ||
        typeof item.generation !== "string" || !item.generation.trim() || item.generation.length > 200 ||
        !hasExactKeys(item.subject, ["commit", "tree"]) || typeof item.subject.commit !== "string" || !objectId.test(item.subject.commit) ||
        (item.subject.tree !== null && (typeof item.subject.tree !== "string" || !objectId.test(item.subject.tree))) ||
        !hasExactKeys(item.policy, ["id", "sha256"]) || typeof item.policy.id !== "string" || !idPattern.test(item.policy.id) ||
        typeof item.policy.sha256 !== "string" || !digestPattern.test(item.policy.sha256) ||
        !hasExactKeys(item.toolchain, ["node", "git"]) || typeof item.toolchain.node !== "string" || !item.toolchain.node ||
        (item.toolchain.git !== null && typeof item.toolchain.git !== "string") ||
        !Array.isArray(item.artifacts) || item.artifacts.length > 64 || !item.artifacts.every(isArtifact) ||
        (item.reason !== undefined && (typeof item.reason !== "string" || !item.reason || item.reason.length > 200))) return null;
    const pred = normalizePredicate(item.predicate);
    if (pred.criterion !== item.criterion || item.scope !== predicateScope(pred.kind)) return null;
    if (item.inputFingerprint !== null && (typeof item.inputFingerprint !== "string" || !digestPattern.test(item.inputFingerprint))) return null;
    if (item.status === "pass" && (item.predicatePassed !== true || !item.subject.tree || !item.inputFingerprint || !item.artifacts.length ||
        item.artifacts.some((a) => a.exitCode !== 0))) return null;
    if (item.status === "false" && (item.predicatePassed !== false || !item.subject.tree || !item.inputFingerprint || !item.artifacts.length)) return null;
    if (item.status === "unknown" && item.predicatePassed !== null) return null;
    const { bindingSha256, ...body } = item;
    return digestPattern.test(bindingSha256) && sha256(stableJson(body)) === bindingSha256 ? Object.freeze(item) : null;
  } catch {
    return null;
  }
}

export async function assessProof(
  repo: string, evidence: unknown, contract: ProofContract, currentCommit: string, expectedPredicate: PredicateSpec,
): Promise<ProofAssessment> {
  validateContract(contract);
  if (!isAbsolute(repo)) throw new TypeError("Repository path must be absolute.");
  const currentPredicate = normalizePredicate(expectedPredicate);
  const resolved = await resolveSubject(repo, currentCommit);
  if (!resolved.subject) return { status: "unknown", subject: null, reason: resolved.reason ?? "subject-resolution-incomplete" };
  const proof = restoreProofEvidence(evidence);
  if (!proof) return { status: "unknown", subject: resolved.subject, reason: "missing-or-invalid-execution-proof" };
  if (proof.generation !== contract.generation || proof.policy.id !== contract.policy.id || proof.policy.sha256 !== contract.policy.sha256) {
    return { status: "stale", subject: resolved.subject, reason: "generation-or-policy-changed", evidence: proof };
  }
  if (stableJson(proof.predicate) !== stableJson(currentPredicate)) {
    return { status: "stale", subject: resolved.subject, reason: "predicate-changed", evidence: proof };
  }
  if (proof.status === "unknown") return { status: "unknown", subject: resolved.subject, reason: proof.reason ?? "execution-proof-incomplete" };
  const gitVer = await runGit(repo, ["--version"]);
  const gitVersion = gitVer.exitCode === 0 ? gitVer.stdout.toString("utf8").trim() || null : null;
  if (!gitVersion) return { status: "unknown", subject: resolved.subject, reason: "git-toolchain-unavailable" };
  if (proof.toolchain.node !== process.version || proof.toolchain.git !== gitVersion) {
    return { status: "stale", subject: resolved.subject, reason: "toolchain-changed", evidence: proof };
  }
  if (proof.subject.commit !== resolved.subject.commit || proof.subject.tree !== resolved.subject.tree) {
    return { status: "stale", subject: resolved.subject, reason: "subject-changed", evidence: proof };
  }
  return { status: proof.status, subject: resolved.subject, evidence: proof };
}
