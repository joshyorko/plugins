import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeProofs, type PredicateSpec } from "./proof.ts";

export const MAX_TEXT_BYTES = 4096;
export const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const runIdPattern = /^[0-9a-f]{32}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function literalCandidatePath(path: string): boolean {
  return path.length <= 1024 && path.isWellFormed() && !/[\\\u0000-\u001f\u007f*?\[\]]/.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

export function boundedText(text: string): boolean {
  return text.isWellFormed() && !text.includes("\0") && Buffer.byteLength(text) <= MAX_TEXT_BYTES;
}

export function git(repo: string, args: readonly string[], input?: string, index?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", [
      "--no-replace-objects", "--no-pager", "--literal-pathspecs",
      "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgSign=false", ...args,
    ], {
      cwd: repo, encoding: "buffer", timeout: 5000, killSignal: "SIGKILL", maxBuffer: 2 * 1024 * 1024,
      env: {
        PATH: process.env.PATH, LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
        GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: "Luna Factory", GIT_COMMITTER_NAME: "Luna Factory",
        GIT_AUTHOR_EMAIL: "luna-factory@example.invalid", GIT_COMMITTER_EMAIL: "luna-factory@example.invalid",
        GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
        ...(index === undefined ? {} : { GIT_INDEX_FILE: index }),
      },
    }, (error, stdout) => {
      if (error) reject(new Error(`Git ${args[0]} failed: ${error.code ?? error.signal ?? "unknown"}`, { cause: error }));
      else resolve(stdout);
    });
    child.stdin?.on("error", () => { /* execFile reports process failure. */ });
    child.stdin?.end(input);
  });
}

export const line = async (repo: string, args: readonly string[], input?: string, index?: string) =>
  (await git(repo, args, input, index)).toString("utf8").trimEnd();

export function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function isSourceRef(value: string): boolean {
  return value.startsWith("refs/heads/") && value.length <= 1024 && !/[\s\u0000-\u001f\u007f]/.test(value) &&
    !value.startsWith("refs/heads/luna-factory/");
}

interface CandidateInput {
  project: string;
  base: string;
  path: string;
  generation: number;
  authority: string;
}

export interface FrozenFile extends CandidateInput {
  sourceRef: string;
  originalBlob: string;
  original: string;
}

export async function freezeSource(project: string, base: string): Promise<string> {
  requireCondition(await realpath(project) === project &&
    await line(project, ["rev-parse", "--show-toplevel"]) === project, "Use the canonical Git project root.");
  const sourceRef = await line(project, ["symbolic-ref", "--quiet", "HEAD"]);
  requireCondition(isSourceRef(sourceRef) && await line(project, ["rev-parse", "HEAD"]) === base &&
    await line(project, ["cat-file", "-t", base]) === "commit", "Use a named source branch at the exact base.");
  const status = await git(project, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  requireCondition(status.length === 0, "The source worktree must be clean.");
  return sourceRef;
}

export async function freezeFile(input: CandidateInput): Promise<FrozenFile> {
  const { project, base, path, generation, authority } = input;
  requireCondition(objectId.test(base) && literalCandidatePath(path) && digestPattern.test(authority) &&
    Number.isSafeInteger(generation) && generation > 0, "Invalid candidate authority.");
  const sourceRef = await freezeSource(project, base);
  const entry = decoder.decode(await git(project, ["ls-tree", "-z", base, "--", path]));
  const originalBlob = /^100644 blob ([0-9a-f]+)\t/.exec(entry)?.[1];
  requireCondition(originalBlob && objectId.test(originalBlob) &&
    entry === `100644 blob ${originalBlob}\t${path}\0`, "Authorize one existing regular non-executable file.");
  const size = Number(await line(project, ["cat-file", "-s", originalBlob]));
  requireCondition(size <= MAX_TEXT_BYTES, "The base file exceeds 4096 bytes.");
  const originalBytes = await git(project, ["cat-file", "blob", originalBlob]);
  requireCondition(isUtf8(originalBytes), "The base file must be UTF-8 text.");
  const original = decoder.decode(originalBytes);
  requireCondition(boundedText(original), "The base file must be NUL-free UTF-8 text.");
  return { ...input, sourceRef, originalBlob, original };
}

export type CandidateCheck =
  | { status: "pass"; commit: string; tree: string; proofs: string[] }
  | { status: "false" | "unknown"; reason: string };

export async function verifyProposal(file: FrozenFile, text: string, predicates: readonly PredicateSpec[]): Promise<CandidateCheck> {
  if (!boundedText(text)) return { status: "false", reason: "Replacement must be NUL-free UTF-8 and at most 4096 bytes." };
  if (text === file.original) return { status: "false", reason: "Replacement did not change the file." };
  const { project, base, path, originalBlob, generation, authority } = file;
  const directory = await mkdtemp(join(tmpdir(), "luna-factory-index-"));
  try {
    const index = join(directory, "index");
    const blob = await line(project, ["hash-object", "-w", "--no-filters", "--stdin"], text);
    await line(project, ["read-tree", base], undefined, index);
    await line(project, ["update-index", "-z", "--index-info"], `100644 ${blob}\t${path}\0`, index);
    const tree = await line(project, ["write-tree"], undefined, index);
    const commit = await line(project, ["commit-tree", tree, "-p", base, "-m", `Luna Factory candidate ${authority}`]);
    const diff = await git(project, ["diff-tree", "-r", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", base, commit]);
    requireCondition(decoder.decode(diff) === `:100644 100644 ${originalBlob} ${blob} M\0${path}\0`,
      "Candidate diff did not match the authorized file and mode.");
    const contract = { generation: `${generation}:${authority}`, policy: { id: "luna-factory-t3-literal", sha256: authority } };
    const layout: PredicateSpec = { id: "candidate-whitespace", criterion: "A9", kind: "git.diff-check", baseCommit: base };
    const proofs = await executeProofs(project, contract, commit, [layout]);
    const required = await executeProofs(project, contract, commit, predicates);
    const observed = [...proofs, ...required];
    const failure = observed.find((proof) => proof.status === "unknown") ?? observed.find((proof) => proof.status === "false");
    if (failure) return { status: failure.status === "unknown" ? "unknown" : "false",
      reason: `${failure.criterion}: ${failure.reason ?? failure.status}` };
    return { status: "pass", commit, tree, proofs: observed.map((proof) => proof.bindingSha256) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

interface ReviewSubject {
  project: string;
  sourceRef: string;
  base: string;
  generation: number;
  authority: string;
}

type ReviewScope = { path: string } | { paths: string[]; verification: string };

export type Review = ReviewSubject & ReviewScope & {
  runId: string;
  commit: string;
  tree: string;
  proofs: string[];
};

function reviewRefs(runId: string) {
  requireCondition(runIdPattern.test(runId), "Invalid T3 run ID.");
  const root = "refs/luna-factory";
  return {
    review: `${root}/reviews/${runId}`, staged: `${root}/candidates/${runId}`,
    receipt: `${root}/kept/${runId}`, discarded: `${root}/discarded/${runId}`,
    branch: `refs/heads/luna-factory/${runId}`, progress: `${root}/progress/${runId}`,
  };
}

function reviewJSON(review: Review): string {
  const { project, runId, sourceRef, base, generation, authority, commit, tree, proofs } = review;
  const scope = "path" in review ? { path: review.path } : { paths: review.paths, verification: review.verification };
  return JSON.stringify({ project, runId, sourceRef, base, ...scope, generation, authority, commit, tree, proofs });
}

function transaction(repo: string, commands: readonly string[]) {
  return git(repo, ["update-ref", "--no-deref", "--stdin"], commands.join("\n") + "\n");
}

export async function pinCandidateProgress(project: string, runId: string, checkpoint: string, commit: string) {
  requireCondition(/^(?:batch-[1-8]|verify-[12]|repair)$/.test(checkpoint) && objectId.test(commit),
    "Invalid candidate checkpoint.");
  const ref = `${reviewRefs(runId).progress}/${checkpoint}`;
  try {
    await transaction(project, [`create ${ref} ${commit}`]);
  } catch {
    await transaction(project, [`verify ${ref} ${commit}`]);
  }
}

export async function stageReview(file: ReviewSubject & ReviewScope, runId: string, checked: Extract<CandidateCheck, { status: "pass" }>) {
  const { project, sourceRef, base, generation, authority } = file;
  const scope = "path" in file ? { path: file.path } : { paths: file.paths, verification: file.verification };
  const record = { project, runId, sourceRef, base, ...scope, generation, authority,
    commit: checked.commit, tree: checked.tree, proofs: checked.proofs };
  const refs = reviewRefs(runId);
  const id = await line(project, ["hash-object", "-w", "--no-filters", "--stdin"], reviewJSON(record));
  const progress = await line(project, ["for-each-ref", "--format=%(refname) %(objectname)", refs.progress]);
  const release = progress ? progress.split("\n").map(ref => `delete ${ref}`) : [];
  const update = (operation: "create" | "verify") => transaction(project, [
    `verify ${sourceRef} ${base}`, `verify ${refs.discarded} ${"0".repeat(base.length)}`,
    `${operation} ${refs.review} ${id}`, `${operation} ${refs.staged} ${checked.commit}`, ...release,
  ]);
  try {
    await update("create");
  } catch {
    await update("verify");
  }
  return { id, record };
}

export function isReview(value: unknown): value is Review {
  if (typeof value !== "object" || value === null ||
    !("project" in value && "runId" in value && "sourceRef" in value && "base" in value &&
      "generation" in value && "authority" in value && "commit" in value && "tree" in value && "proofs" in value)) return false;
  const validScope = "path" in value
    ? typeof value.path === "string" && literalCandidatePath(value.path) && !("paths" in value || "verification" in value)
    : "paths" in value && Array.isArray(value.paths) && value.paths.length > 0 && value.paths.length <= 128 &&
      value.paths.every((path, index, paths) => typeof path === "string" && literalCandidatePath(path) &&
        (index === 0 || paths[index - 1] < path)) &&
      "verification" in value && typeof value.verification === "string" && digestPattern.test(value.verification);
  return validScope && typeof value.project === "string" && typeof value.runId === "string" && runIdPattern.test(value.runId) &&
    typeof value.sourceRef === "string" && isSourceRef(value.sourceRef) &&
    typeof value.base === "string" && objectId.test(value.base) &&
    typeof value.generation === "number" && Number.isSafeInteger(value.generation) && value.generation > 0 &&
    typeof value.authority === "string" && digestPattern.test(value.authority) &&
    typeof value.commit === "string" && objectId.test(value.commit) && typeof value.tree === "string" && objectId.test(value.tree) &&
    Array.isArray(value.proofs) && value.proofs.length >= 2 && value.proofs.length <= 9 &&
    value.proofs.every((proof: unknown) => typeof proof === "string" && digestPattern.test(proof));
}

export async function decideReview(project: string, runId: string, id: string, decision:
  { kind: "keep"; completedReview: Review } | { kind: "discard" }) {
  requireCondition(objectId.test(id), "Use the full review object ID.");
  const refs = reviewRefs(runId);
  requireCondition(await realpath(project) === project &&
    await line(project, ["rev-parse", "--show-toplevel"]) === project, "Use the canonical Git project root.");
  requireCondition(Number(await line(project, ["cat-file", "-s", id])) <= 1024 * 1024, "Invalid review object size.");
  const contents = decoder.decode(await git(project, ["cat-file", "blob", id]));
  const review: unknown = JSON.parse(contents);
  requireCondition(isReview(review) && review.project === project && review.runId === runId && reviewJSON(review) === contents,
    "Review does not match this project and run.");

  const absent = "0".repeat(review.base.length);
  const identity = `verify ${refs.review} ${id}`;
  if (decision.kind === "discard") {
    try {
      await transaction(project, [identity, `verify ${refs.receipt} ${absent}`,
        `delete ${refs.staged} ${review.commit}`, `create ${refs.discarded} ${id}`]);
    } catch {
      await transaction(project, [identity, `verify ${refs.receipt} ${absent}`,
        `verify ${refs.staged} ${absent}`, `verify ${refs.discarded} ${id}`]);
    }
    return { result: "discarded", review: id, commit: review.commit };
  }

  requireCondition(reviewJSON(decision.completedReview) === contents, "The completed native review differs from the Git review.");
  const guards = [identity, `verify ${refs.discarded} ${absent}`];
  try {
    await transaction(project, [...guards, `verify ${review.sourceRef} ${review.base}`,
      `delete ${refs.staged} ${review.commit}`,
      `create ${refs.branch} ${review.commit}`, `create ${refs.receipt} ${id}`]);
  } catch {
    await transaction(project, [...guards, `verify ${refs.staged} ${absent}`,
      `verify ${refs.branch} ${review.commit}`, `verify ${refs.receipt} ${id}`]);
  }
  return { result: "kept", review: id, commit: review.commit, branch: refs.branch };
}
