import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const FORMAT = "luna-factory-proof/v2";
const PRODUCER = "luna-factory-t3/workflows/v2/proof.ts";
const PROCESS_TIMEOUT_MS = 5_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_PREDICATES = 8;
const objectIdPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const digestPattern = /^[0-9a-f]{64}$/;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const criterionPattern = /^A[1-9][0-9]*$/;
const issuedProofs = new WeakSet<object>();

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type PredicateSpec = Readonly<Record<string, JsonValue> & {
  id: string;
  criterion: string;
  kind: string;
}>;
export type ProofStatus = "pass" | "false" | "unknown" | "stale";
export type PredicateScope = "tree" | "path";
export type GitSubject = Readonly<{ commit: string; tree: string }>;
export type PolicyBinding = Readonly<{ id: string; sha256: string }>;
export type ProofContract = Readonly<{ generation: string; policy: PolicyBinding }>;

export type CommandArtifact = Readonly<{
  operation: string;
  exitCode: number | null;
  stdoutSha256: string;
  stderrSha256: string;
  sha256: string;
}>;

export type ProofEvidence = Readonly<{
  format: typeof FORMAT;
  status: Exclude<ProofStatus, "stale">;
  predicatePassed: boolean | null;
  generation: string;
  criterion: string;
  predicate: PredicateSpec;
  scope: PredicateScope;
  subject: Readonly<{ commit: string; tree: string | null }>;
  inputFingerprint: string | null;
  policy: PolicyBinding;
  toolchain: Readonly<{ node: string; git: string | null }>;
  producer: typeof PRODUCER;
  artifacts: readonly CommandArtifact[];
  reason?: string;
  bindingSha256: string;
}>;

export type AdapterSnapshot = Readonly<{
  fingerprint: string | null;
  artifacts: readonly CommandArtifact[];
  reason?: string;
}>;
export type AdapterExecution = Readonly<{
  passed: boolean | null;
  artifacts: readonly CommandArtifact[];
  reason?: string;
}>;

/** Adapters are trusted integration code; predicate JSON never supplies commands or argv. */
export interface PredicateAdapter {
  readonly kind: string;
  readonly scope: PredicateScope;
  validate(predicate: PredicateSpec): void;
  snapshot(repo: string, subject: GitSubject, predicate: PredicateSpec): Promise<AdapterSnapshot>;
  execute(repo: string, subject: GitSubject, predicate: PredicateSpec): Promise<AdapterExecution>;
}

export type PredicateRegistry = ReadonlyMap<string, PredicateAdapter>;
export type ProofAssessment = Readonly<{
  status: ProofStatus;
  subject: GitSubject | null;
  reason?: string;
  reuse?: "exact" | "same-path-inputs";
  evidence?: ProofEvidence;
}>;

type GitResult = Readonly<{
  exitCode: number | null;
  stdout: Buffer;
  stderr: Buffer;
  failure?: string;
}>;

const gitPrefix = [
  "--no-replace-objects",
  "--no-pager",
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.pager=cat",
  "-c", "core.fsmonitor=false",
  "-c", "diff.external=",
];

function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableValue(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Predicate data must be plain JSON.");
    const result: Record<string, JsonValue> = {};
    for (const key of Object.keys(value).sort()) {
      if (["argv", "command", "exec", "executable", "program", "shell"].includes(key.toLowerCase())) {
        throw new TypeError("Agent-supplied commands are not predicates.");
      }
      result[key] = stableValue((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  throw new TypeError("Predicate data must be plain JSON.");
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function cleanGitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.toUpperCase().startsWith("GIT_")) env[key] = value;
  }
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

function asBuffer(value: string | Buffer | undefined): Buffer {
  if (Buffer.isBuffer(value)) return value;
  return Buffer.from(value ?? "", "utf8");
}

function runGit(repo: string, args: readonly string[], index?: string): Promise<GitResult> {
  if (!isAbsolute(repo)) throw new TypeError("Repository path must be absolute.");
  return new Promise((resolve) => {
    execFile("git", [...gitPrefix, ...args], {
      cwd: repo,
      env: { ...cleanGitEnvironment(), ...(index === undefined ? {} : { GIT_INDEX_FILE: index }) },
      encoding: "buffer",
      timeout: PROCESS_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      killSignal: "SIGKILL",
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const code = error && typeof (error as NodeJS.ErrnoException).code === "number"
        ? (error as NodeJS.ErrnoException).code as number
        : error ? null : 0;
      const errorCode = error ? (error as NodeJS.ErrnoException).code : undefined;
      resolve({
        exitCode: code,
        stdout: asBuffer(stdout),
        stderr: asBuffer(stderr),
        ...(errorCode === undefined ? {} : { failure: String(errorCode) }),
      });
    });
  });
}

/** Build a digest-backed artifact for a fixed operation in trusted integration code. */
export function commandArtifact(
  operation: string,
  exitCode: number | null,
  stdout: Uint8Array,
  stderr: Uint8Array = Buffer.alloc(0),
): CommandArtifact {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/.test(operation)) {
    throw new TypeError("Artifact operation must be a fixed label.");
  }
  if (exitCode !== null && (!Number.isInteger(exitCode) || exitCode < 0)) {
    throw new TypeError("Artifact exit code must be a nonnegative integer or null.");
  }
  const stdoutSha256 = sha256(stdout);
  const stderrSha256 = sha256(stderr);
  const body = { operation, exitCode, stdoutSha256, stderrSha256 };
  return Object.freeze({ ...body, sha256: sha256(stableJson(body)) });
}

function artifact(operation: string, result: GitResult): CommandArtifact {
  return commandArtifact(operation, result.exitCode, result.stdout, result.stderr);
}

function exactKeys(value: PredicateSpec, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]);
}

function hasExactKeys(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => actual.includes(key)) && actual.every((key) => allowed.has(key));
}

function validateCommon(predicate: PredicateSpec): void {
  if (!idPattern.test(predicate.id) || !criterionPattern.test(predicate.criterion) || !idPattern.test(predicate.kind)) {
    throw new TypeError("Predicate id, criterion, or kind is invalid.");
  }
  if (Buffer.byteLength(stableJson(predicate), "utf8") > 8_192) throw new TypeError("Predicate declaration is too large.");
}

function validateContract(contract: ProofContract): void {
  if (!contract || typeof contract.generation !== "string" || !contract.generation.trim() || contract.generation.length > 200) {
    throw new TypeError("Contract generation is required.");
  }
  if (!contract.policy || !idPattern.test(contract.policy.id) || !digestPattern.test(contract.policy.sha256)) {
    throw new TypeError("Policy id and SHA-256 digest are required.");
  }
}

function exactObjectId(value: string): void {
  if (!objectIdPattern.test(value)) throw new TypeError("Expected a full immutable Git object id.");
}

function validatePath(path: string): void {
  if (!path || path.startsWith("/") || path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new TypeError("Predicate path must be a literal tracked repository path.");
  }
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) {
    throw new TypeError("Predicate path must not traverse outside the repository.");
  }
}

async function resolveSubject(repo: string, commit: string): Promise<{
  subject: GitSubject | null;
  artifacts: CommandArtifact[];
  reason?: string;
}> {
  exactObjectId(commit);
  const commitResult = await runGit(repo, ["rev-parse", "--verify", "--end-of-options", `${commit}^{commit}`]);
  const artifacts = [artifact("git.rev-parse.commit", commitResult)];
  if (commitResult.exitCode === null) return { subject: null, artifacts, reason: commitResult.failure ?? "commit-resolution-incomplete" };
  if (commitResult.exitCode !== 0 || commitResult.stdout.toString("utf8").trim() !== commit) {
    throw new TypeError("Commit object id is invalid or unavailable.");
  }
  const treeResult = await runGit(repo, ["rev-parse", "--verify", "--end-of-options", `${commit}^{tree}`]);
  artifacts.push(artifact("git.rev-parse.tree", treeResult));
  if (treeResult.exitCode === null) return { subject: null, artifacts, reason: treeResult.failure ?? "tree-resolution-incomplete" };
  const tree = treeResult.stdout.toString("utf8").trim();
  if (treeResult.exitCode !== 0 || !objectIdPattern.test(tree)) throw new TypeError("Commit tree is invalid or unavailable.");
  return { subject: { commit, tree }, artifacts };
}

async function readToolchain(repo: string): Promise<{ git: string | null; artifact: CommandArtifact }> {
  const result = await runGit(repo, ["--version"]);
  const version = result.exitCode === 0 ? result.stdout.toString("utf8").trim() : "";
  return {
    git: version ? version : null,
    artifact: artifact("git.version", result),
  };
}

function lookupEntry(result: GitResult, path: string): { mode: string; type: string; oid: string } | null {
  if (result.exitCode !== 0) return null;
  const rows = result.stdout.toString("utf8").split("\0").filter(Boolean);
  for (const row of rows) {
    const tab = row.indexOf("\t");
    if (tab < 0 || row.slice(tab + 1) !== path) continue;
    const fields = row.slice(0, tab).split(" ");
    if (fields.length !== 3 || !objectIdPattern.test(fields[2])) return null;
    return { mode: fields[0], type: fields[1], oid: fields[2] };
  }
  return null;
}

function pathInputFingerprint(path: string, entry: { mode: string; type: string; oid: string } | null): string {
  const regular = entry?.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
  return sha256(stableJson({
    path,
    tracked: entry !== null,
    content: regular ? entry.oid : null,
    kind: entry === null ? "missing" : regular ? "regular-file" : "unsupported",
  }));
}

const diffCheckAdapter: PredicateAdapter = {
  kind: "git.diff-check",
  scope: "tree",
  validate(predicate) {
    if (!exactKeys(predicate, ["id", "criterion", "kind", "baseCommit"]) || typeof predicate.baseCommit !== "string") {
      throw new TypeError("git.diff-check requires only an exact baseCommit object id.");
    }
    exactObjectId(predicate.baseCommit);
  },
  async snapshot(repo, subject, predicate) {
    const base = await resolveSubject(repo, predicate.baseCommit as string);
    if (!base.subject) return { fingerprint: null, artifacts: base.artifacts, reason: base.reason };
    return {
      fingerprint: sha256(stableJson({ base: base.subject, subject, attributes: "candidate-index" })),
      artifacts: base.artifacts,
    };
  },
  async execute(repo, subject, predicate) {
    const gitDir = await runGit(repo, ["rev-parse", "--absolute-git-dir"]);
    const directory = gitDir.stdout.toString("utf8").replace(/\r?\n$/, "");
    const artifacts = [artifact("git.rev-parse.git-dir", gitDir)];
    if (gitDir.exitCode !== 0 || !isAbsolute(directory)) {
      return { passed: null, artifacts, reason: "diff-check-git-directory-unavailable" };
    }

    const scratch = await mkdtemp(join(tmpdir(), "luna-factory-attributes-"));
    try {
      // An empty worktree makes Git read .gitattributes from the candidate's private index.
      const worktree = join(scratch, "worktree");
      const index = join(scratch, "index");
      await mkdir(worktree);
      const location = [`--git-dir=${directory}`, `--work-tree=${worktree}`];
      const loaded = await runGit(worktree, [...location, "read-tree", subject.commit], index);
      artifacts.push(artifact("git.read-tree.diff-subject", loaded));
      if (loaded.exitCode !== 0) return { passed: null, artifacts, reason: "diff-check-candidate-index-unavailable" };
      const result = await runGit(worktree, [
        ...location, "diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "--check",
        predicate.baseCommit as string, "--",
      ], index);
      artifacts.push(artifact("git.diff.check", result));
      return {
        passed: result.exitCode === 0 ? true : result.exitCode === 2 ? false : null,
        artifacts,
        ...(result.exitCode === 0 ? {} : { reason: result.exitCode === 2 ? "git-diff-check-failed" : "diff-check-incomplete" }),
      };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
};

const fileSha256Adapter: PredicateAdapter = {
  kind: "git.file-sha256",
  scope: "path",
  validate(predicate) {
    if (!exactKeys(predicate, ["id", "criterion", "kind", "path", "sha256"]) ||
        typeof predicate.path !== "string" || typeof predicate.sha256 !== "string" ||
        !digestPattern.test(predicate.sha256)) {
      throw new TypeError("git.file-sha256 requires a literal path and expected SHA-256 digest.");
    }
    validatePath(predicate.path);
  },
  async snapshot(repo, subject, predicate) {
    const path = predicate.path as string;
    const result = await runGit(repo, ["ls-tree", "-rz", "--full-tree", "-r", subject.commit, "--", `:(literal)${path}`]);
    const command = artifact("git.ls-tree.path", result);
    if (result.exitCode !== 0) return { fingerprint: null, artifacts: [command], reason: result.failure ?? "path-lookup-incomplete" };
    return { fingerprint: pathInputFingerprint(path, lookupEntry(result, path)), artifacts: [command] };
  },
  async execute(repo, subject, predicate) {
    const path = predicate.path as string;
    const listed = await runGit(repo, ["ls-tree", "-rz", "--full-tree", "-r", subject.commit, "--", `:(literal)${path}`]);
    const artifacts = [artifact("git.ls-tree.path", listed)];
    if (listed.exitCode !== 0) return { passed: null, artifacts, reason: listed.failure ?? "path-lookup-incomplete" };
    const entry = lookupEntry(listed, path);
    if (!entry || entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) {
      return { passed: false, artifacts, reason: "tracked-regular-file-missing" };
    }
    const content = await runGit(repo, ["cat-file", "blob", entry.oid]);
    artifacts.push(artifact("git.cat-file.blob", content));
    if (content.exitCode !== 0) return { passed: null, artifacts, reason: content.failure ?? "blob-read-incomplete" };
    const digest = sha256(content.stdout);
    return {
      passed: digest === predicate.sha256,
      artifacts,
      ...(digest === predicate.sha256 ? {} : { reason: "tracked-file-digest-mismatch" }),
    };
  },
};

const builtIns: PredicateRegistry = new Map([
  [diffCheckAdapter.kind, diffCheckAdapter],
  [fileSha256Adapter.kind, fileSha256Adapter],
]);

/** Add trusted integration code without changing the V1 workflow or accepting payload commands. */
export function extendPredicateRegistry(
  adapter: PredicateAdapter,
  registry: PredicateRegistry = builtIns,
): PredicateRegistry {
  if (!idPattern.test(adapter.kind) || !["tree", "path"].includes(adapter.scope) ||
      typeof adapter.validate !== "function" || typeof adapter.snapshot !== "function" || typeof adapter.execute !== "function") {
    throw new TypeError("Predicate adapter is invalid.");
  }
  if (registry.has(adapter.kind)) throw new TypeError("Predicate adapter kind is already registered.");
  return new Map([...registry, [adapter.kind, adapter]]);
}

function normalizePredicate(value: PredicateSpec, registry: PredicateRegistry): PredicateSpec {
  const normalized = stableValue(value);
  if (normalized === null || Array.isArray(normalized) || typeof normalized !== "object") {
    throw new TypeError("Predicate declaration must be an object.");
  }
  const predicate = normalized as PredicateSpec;
  validateCommon(predicate);
  const adapter = registry.get(predicate.kind);
  if (!adapter) throw new TypeError("Predicate kind is not registered.");
  adapter.validate(predicate);
  return predicate;
}

function makeEvidence(
  contract: ProofContract,
  predicate: PredicateSpec,
  adapter: PredicateAdapter,
  subject: GitSubject | null,
  requestedCommit: string,
  inputFingerprint: string | null,
  gitVersion: string | null,
  artifacts: readonly CommandArtifact[],
  passed: boolean | null,
  reason?: string,
): ProofEvidence {
  const body = {
    format: FORMAT,
    status: passed === true ? "pass" as const : passed === false ? "false" as const : "unknown" as const,
    predicatePassed: passed,
    generation: contract.generation,
    criterion: predicate.criterion,
    predicate,
    scope: adapter.scope,
    subject: { commit: subject?.commit ?? requestedCommit, tree: subject?.tree ?? null },
    inputFingerprint,
    policy: contract.policy,
    toolchain: { node: process.version, git: gitVersion },
    producer: PRODUCER,
    artifacts,
    ...(reason ? { reason } : {}),
  };
  const proof = Object.freeze({ ...body, bindingSha256: sha256(stableJson(body)) });
  issuedProofs.add(proof);
  return proof;
}

/** Execute only registered predicates; the default registry contains two fixed, read-only Git checks. */
export async function executeProofs(
  repo: string,
  contract: ProofContract,
  commit: string,
  predicates: readonly PredicateSpec[],
  registry: PredicateRegistry = builtIns,
): Promise<ProofEvidence[]> {
  validateContract(contract);
  if (!isAbsolute(repo)) throw new TypeError("Repository path must be absolute.");
  if (!predicates.length || predicates.length > MAX_PREDICATES) {
    throw new TypeError(`Provide between one and ${MAX_PREDICATES} predicates.`);
  }
  const normalized = predicates.map((predicate) => normalizePredicate(predicate, registry));
  if (new Set(normalized.map(({ id }) => id)).size !== normalized.length ||
      new Set(normalized.map(({ criterion }) => criterion)).size !== normalized.length) {
    throw new TypeError("Predicate ids and criteria must be unique.");
  }

  const resolved = await resolveSubject(repo, commit);
  const toolchain = await readToolchain(repo);
  const results: ProofEvidence[] = [];
  for (const predicate of normalized) {
    const adapter = registry.get(predicate.kind)!;
    const artifacts = [...resolved.artifacts, toolchain.artifact];
    let fingerprint: string | null = null;
    let passed: boolean | null = null;
    let reason = resolved.reason ?? (toolchain.git ? undefined : toolchain.artifact.exitCode === null
      ? "git-toolchain-deadline-or-spawn-failure" : "git-toolchain-unavailable");

    if (resolved.subject && toolchain.git) {
      try {
        const snapshot = await adapter.snapshot(repo, resolved.subject, predicate);
        artifacts.push(...snapshot.artifacts);
        fingerprint = snapshot.fingerprint && digestPattern.test(snapshot.fingerprint) ? snapshot.fingerprint : null;
        if (!fingerprint || !snapshot.artifacts.every(isArtifact)) {
          reason = snapshot.reason ?? "predicate-input-proof-missing";
        } else {
          const execution = await adapter.execute(repo, resolved.subject, predicate);
          artifacts.push(...execution.artifacts);
          if (!execution.artifacts.length || !execution.artifacts.every(isArtifact) ||
              ![true, false, null].includes(execution.passed)) {
            reason = "execution-artifact-missing-or-invalid";
          } else {
            passed = execution.passed;
            reason = execution.reason;
          }
        }
      } catch {
        reason = "predicate-adapter-incomplete";
      }
    }
    results.push(makeEvidence(contract, predicate, adapter, resolved.subject, commit, fingerprint, toolchain.git, artifacts, passed, reason));
  }
  return results;
}

function isArtifact(value: unknown): value is CommandArtifact {
  if (!hasExactKeys(value, ["operation", "exitCode", "stdoutSha256", "stderrSha256", "sha256"])) return false;
  const item = value as CommandArtifact;
  if (typeof item.operation !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/.test(item.operation) ||
      (item.exitCode !== null && (!Number.isInteger(item.exitCode) || item.exitCode < 0)) ||
      !digestPattern.test(item.stdoutSha256) || !digestPattern.test(item.stderrSha256) || !digestPattern.test(item.sha256)) return false;
  const body = { operation: item.operation, exitCode: item.exitCode, stdoutSha256: item.stdoutSha256, stderrSha256: item.stderrSha256 };
  return sha256(stableJson(body)) === item.sha256;
}

function hasValidArtifactProvenance(item: ProofEvidence): boolean {
  if (item.status === "unknown") return true;
  const operations = item.artifacts.map(({ operation }) => operation);
  const prelude = ["git.rev-parse.commit", "git.rev-parse.tree", "git.version"];
  if (item.predicate.kind === "git.diff-check") {
    const base = [...prelude, "git.rev-parse.commit", "git.rev-parse.tree"];
    const current = [...base, "git.rev-parse.git-dir", "git.read-tree.diff-subject", "git.diff.check"];
    const legacy = [...base, "git.diff.check"];
    return [current, legacy].some(expected => operations.length === expected.length &&
      operations.every((operation, index) => operation === expected[index])) &&
      item.artifacts.slice(0, -1).every(({ exitCode }) => exitCode === 0) &&
      (item.status === "pass" ? item.artifacts.at(-1)?.exitCode === 0 : (item.artifacts.at(-1)?.exitCode ?? 0) > 0);
  }
  if (item.predicate.kind === "git.file-sha256") {
    const listed = [...prelude, "git.ls-tree.path", "git.ls-tree.path"];
    const content = [...listed, "git.cat-file.blob"];
    const artifacts = item.artifacts;
    if (artifacts.slice(0, 3).some(({ exitCode }, index) => operations[index] !== prelude[index] || exitCode !== 0)) return false;
    if (item.status === "pass") {
      return operations.length === content.length && operations.every((operation, index) => operation === content[index]) &&
        artifacts.slice(3).every(({ exitCode }) => exitCode === 0) &&
        artifacts.at(-1)?.stdoutSha256 === item.predicate.sha256;
    }
    if (operations.length === listed.length) {
      return operations.every((operation, index) => operation === listed[index]) &&
        artifacts.slice(3).every(({ exitCode }) => exitCode === 0);
    }
    return operations.length === content.length && operations.every((operation, index) => operation === content[index]) &&
      artifacts.slice(3).every(({ exitCode }) => exitCode === 0) &&
      artifacts.at(-1)?.stdoutSha256 !== item.predicate.sha256;
  }
  return true;
}

function isProofEvidenceShape(value: unknown, registry: PredicateRegistry): value is ProofEvidence {
  if (!hasExactKeys(value, [
    "format", "status", "predicatePassed", "generation", "criterion", "predicate", "scope", "subject",
    "inputFingerprint", "policy", "toolchain", "producer", "artifacts", "bindingSha256",
  ], ["reason"])) return false;
  try {
    const item = value as ProofEvidence;
    if (item.format !== FORMAT || !["pass", "false", "unknown"].includes(item.status) ||
        typeof item.producer !== "string" || item.producer !== PRODUCER ||
        typeof item.criterion !== "string" || !criterionPattern.test(item.criterion) ||
        typeof item.generation !== "string" || !item.generation.trim() || item.generation.length > 200 ||
        !hasExactKeys(item.subject, ["commit", "tree"]) || typeof item.subject.commit !== "string" ||
        !objectIdPattern.test(item.subject.commit) ||
        (item.subject.tree !== null && (typeof item.subject.tree !== "string" || !objectIdPattern.test(item.subject.tree))) ||
        !hasExactKeys(item.policy, ["id", "sha256"]) || typeof item.policy.id !== "string" ||
        !idPattern.test(item.policy.id) || typeof item.policy.sha256 !== "string" || !digestPattern.test(item.policy.sha256) ||
        !hasExactKeys(item.toolchain, ["node", "git"]) || typeof item.toolchain.node !== "string" || !item.toolchain.node ||
        (item.toolchain.git !== null && typeof item.toolchain.git !== "string") ||
        !Array.isArray(item.artifacts) || item.artifacts.length > 64 || !item.artifacts.every(isArtifact) ||
        (item.reason !== undefined && (typeof item.reason !== "string" || !item.reason || item.reason.length > 200))) return false;
    const predicate = normalizePredicate(item.predicate, registry);
    if (item.predicate.criterion !== item.criterion || item.scope !== registry.get(predicate.kind)?.scope ||
        typeof item.predicatePassed !== "boolean" && item.predicatePassed !== null ||
        item.inputFingerprint !== null && (typeof item.inputFingerprint !== "string" || !digestPattern.test(item.inputFingerprint))) return false;
    if (item.status === "pass" && (item.predicatePassed !== true || item.subject.tree === null || item.inputFingerprint === null || !item.artifacts.length)) return false;
    if (item.status === "false" && (item.predicatePassed !== false || item.subject.tree === null || item.inputFingerprint === null || !item.artifacts.length)) return false;
    if (item.status === "unknown" && item.predicatePassed !== null) return false;
    if (!hasValidArtifactProvenance(item)) return false;
    const { bindingSha256, ...body } = item;
    return digestPattern.test(bindingSha256) && sha256(stableJson(body)) === bindingSha256;
  } catch {
    return false;
  }
}

function isProofEvidence(value: unknown, registry: PredicateRegistry): value is ProofEvidence {
  return typeof value === "object" && value !== null && issuedProofs.has(value) && isProofEvidenceShape(value, registry);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

/**
 * Restore evidence only after the trusted runtime has read it from its own trusted checkpoint.
 * This validates its serialized shape, producer, command provenance, and digests; it does not
 * establish checkpoint provenance. Never call it on agent-supplied JSON or based on a string or
 * boolean trust flag. The workflow caller is responsible for that source check.
 */
export function restoreProofEvidence(value: unknown): ProofEvidence | null {
  try {
    const serialized = stableValue(value);
    if (!isProofEvidenceShape(serialized, builtIns)) return null;
    const proof = deepFreeze(serialized) as ProofEvidence;
    issuedProofs.add(proof);
    return proof;
  } catch {
    return null;
  }
}

function samePolicy(left: PolicyBinding, right: PolicyBinding): boolean {
  return left.id === right.id && left.sha256 === right.sha256;
}

function unknown(subject: GitSubject | null, reason: string): ProofAssessment {
  return { status: "unknown", subject, reason };
}

/** Reuse path proof only when its exact declared input fingerprint is unchanged. */
export async function assessProof(
  repo: string,
  evidence: unknown,
  contract: ProofContract,
  currentCommit: string,
  expectedPredicate: PredicateSpec,
  registry: PredicateRegistry = builtIns,
): Promise<ProofAssessment> {
  validateContract(contract);
  if (!isAbsolute(repo)) throw new TypeError("Repository path must be absolute.");
  const currentPredicate = normalizePredicate(expectedPredicate, registry);
  const resolved = await resolveSubject(repo, currentCommit);
  if (!resolved.subject) return unknown(null, resolved.reason ?? "subject-resolution-incomplete");
  if (!isProofEvidence(evidence, registry)) return unknown(resolved.subject, "missing-or-invalid-execution-proof");

  const proof = evidence;
  if (proof.generation !== contract.generation || !samePolicy(proof.policy, contract.policy)) {
    return { status: "stale", subject: resolved.subject, reason: "generation-or-policy-changed", evidence: proof };
  }
  if (stableJson(proof.predicate) !== stableJson(currentPredicate)) {
    return { status: "stale", subject: resolved.subject, reason: "predicate-changed", evidence: proof };
  }
  if (proof.status === "unknown") return unknown(resolved.subject, proof.reason ?? "execution-proof-incomplete");
  const adapter = registry.get(proof.predicate.kind);
  if (!adapter || adapter.scope !== proof.scope) return unknown(resolved.subject, "predicate-adapter-unavailable");
  try {
    adapter.validate(proof.predicate);
  } catch {
    return unknown(resolved.subject, "predicate-declaration-invalid");
  }

  const toolchain = await readToolchain(repo);
  if (!toolchain.git) return unknown(resolved.subject, "git-toolchain-unavailable");
  if (proof.toolchain.node !== process.version || proof.toolchain.git !== toolchain.git) {
    return { status: "stale", subject: resolved.subject, reason: "toolchain-changed", evidence: proof };
  }
  const sameSubject = proof.subject.commit === resolved.subject.commit && proof.subject.tree === resolved.subject.tree;
  if (proof.scope === "tree" && !sameSubject) {
    return { status: "stale", subject: resolved.subject, reason: "complete-tree-subject-changed", evidence: proof };
  }

  try {
    const snapshot = await adapter.snapshot(repo, resolved.subject, proof.predicate);
    if (!snapshot.fingerprint || !digestPattern.test(snapshot.fingerprint)) {
      return unknown(resolved.subject, snapshot.reason ?? "current-input-proof-missing");
    }
    if (snapshot.fingerprint !== proof.inputFingerprint) {
      return { status: "stale", subject: resolved.subject, reason: "declared-input-changed", evidence: proof };
    }
  } catch {
    return unknown(resolved.subject, "current-input-inspection-incomplete");
  }
  return {
    status: proof.status,
    subject: resolved.subject,
    reuse: sameSubject ? "exact" : "same-path-inputs",
    evidence: proof,
  };
}
