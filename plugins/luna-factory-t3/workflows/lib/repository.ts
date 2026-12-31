import { join } from "node:path";
import { realpath } from "node:fs/promises";
import { withScratch } from "./scratch.ts";
import { pinCandidateProgress, type CandidateCheck } from "./candidate.ts";
import {
  digestPattern,
  freezeSource,
  gitBuffer,
  gitLine,
  isLiteralPath,
  objectId,
  requireCondition,
} from "./git.ts";
import { executeProofs, type PredicateSpec } from "./proof.ts";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const MAX_PATHS = 128;
const MAX_BATCHES = 8;
const batchId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export interface Batch {
  id: string;
  paths: readonly string[];
  dependsOn: readonly string[];
}

function validateAuthorizedPaths(paths: readonly string[]): Set<string> {
  requireCondition(paths.length > 0 && paths.length <= MAX_PATHS && paths.every(isLiteralPath),
    "Authorize between 1 and 128 literal paths for a candidate.");
  const allowed = new Set(paths);
  requireCondition(allowed.size === paths.length && paths.every((path) =>
    !paths.some((other) => other.startsWith(path + "/"))), "Authorized paths cannot overlap.");
  return allowed;
}

export function planBatches(paths: readonly string[], batches?: readonly Batch[]): readonly Batch[] {
  const allowed = validateAuthorizedPaths(paths);
  const plan = batches ?? [{ id: "candidate", paths, dependsOn: [] }];
  requireCondition(plan.length > 0 && plan.length <= MAX_BATCHES, "Use between one and eight ordered batches.");
  const ids = new Set<string>();
  const assigned = new Set<string>();
  for (const batch of plan) {
    requireCondition(batchId.test(batch.id) && !ids.has(batch.id), "Use unique batch IDs.");
    requireCondition(batch.dependsOn.length <= MAX_BATCHES && new Set(batch.dependsOn).size === batch.dependsOn.length &&
      batch.dependsOn.every((id) => ids.has(id)), "Batch dependencies must refer to unique earlier batches.");
    requireCondition(batch.paths.length > 0 && batch.paths.length <= MAX_PATHS, "Every batch needs authorized paths.");
    for (const path of batch.paths) {
      requireCondition(allowed.has(path) && !assigned.has(path), "Every batch path must be authorized and assigned once.");
      assigned.add(path);
    }
    ids.add(batch.id);
  }
  requireCondition(assigned.size === allowed.size, "Batches must cover every authorized path.");
  return plan;
}

interface RepositoryInput {
  project: string;
  base: string;
  paths: readonly string[];
  generation: number;
  authority: string;
}

export async function freezeRepository(input: RepositoryInput) {
  requireCondition(objectId.test(input.base) && digestPattern.test(input.authority) &&
    Number.isSafeInteger(input.generation) && input.generation > 0, "Invalid candidate authority.");
  validateAuthorizedPaths(input.paths);
  return { ...input, sourceRef: await freezeSource(input.project, input.base, { requireBranch: true }) };
}

interface Change {
  path: string;
  mode: string;
  blob: string;
}

async function changes(repo: string, base: string, commit: string, paths: readonly string[]): Promise<Change[]> {
  const output = await gitBuffer(repo, ["diff-tree", "--raw", "-r", "-z", "--no-commit-id", "--no-abbrev",
    "--no-renames", "--no-ext-diff", "--no-textconv", base, commit]);
  const fields = decoder.decode(output).split("\0");
  requireCondition(fields.pop() === "" && fields.length > 0 && fields.length % 2 === 0, "Expected a nonempty Git change.");
  const allowed = new Set(paths);
  const result: Change[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1];
    requireCondition(allowed.has(path), "Candidate changed a path outside its batch: " + JSON.stringify(path));
    const entry = /^:(000000|100644|100755) (000000|100644|100755) [0-9a-f]+ ([0-9a-f]+) [AMD]$/.exec(fields[i]);
    requireCondition(entry && objectId.test(entry[3]), "Only regular file additions, modifications and deletions are supported.");
    result.push({ path, mode: entry[2] === "000000" ? "0" : entry[2], blob: entry[3] });
  }
  return result;
}

async function rebuild(input: RepositoryInput, base: string, proposed: string, paths: readonly string[]) {
  const { project, authority } = input;
  const edits = await changes(project, base, proposed, paths);
  return withScratch("index", async ({ path: directory }) => {
    const index = join(directory, "index");
    await gitLine(project, ["read-tree", base], { index });
    const entries = edits.map(({ mode, blob, path }) => `${mode} ${blob}\t${path}\0`).join("");
    await gitLine(project, ["update-index", "-z", "--index-info"], { input: entries, index });
    const tree = await gitLine(project, ["write-tree"], { index });
    requireCondition(tree === await gitLine(project, ["rev-parse", "--verify", proposed + "^{tree}"]),
      "Receiver tree did not match the proposed tree.");
    const commit = await gitLine(project, ["commit-tree", tree, "-p", base, "-m", `Luna Factory candidate ${authority}`]);
    return { commit, tree, paths: edits.map(({ path }) => path).sort() };
  });
}

// Writers own their files. Only the receiver needs write access to Git metadata.
export async function preparedCommit(input: RepositoryInput, base: string, checkout: string, paths: readonly string[]) {
  const common = (dir: string) => gitLine(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  requireCondition(await realpath(checkout) === checkout && checkout !== input.project &&
    await gitLine(checkout, ["rev-parse", "--show-toplevel"]) === checkout &&
    await common(checkout) === await common(input.project) &&
    await gitLine(checkout, ["rev-parse", "HEAD"]) === base, "Writer checkout or base changed.");
  return withScratch("writer", async ({ path }) => {
    const index = join(path, "index");
    const git = (...args: string[]) => gitLine(checkout, args, { index });
    await git("read-tree", base);
    const names = (await git("ls-files", "-z", "--modified", "--deleted", "--others", "--exclude-standard"))
      .split("\0").filter(Boolean);
    requireCondition(names.length && names.every(name => paths.includes(name) && input.paths.includes(name)),
      "Prepared writer changed an unauthorized path or made no change.");
    await git("add", "--all", "--", ...new Set(names));
    const tree = await git("write-tree");
    requireCondition(await git("rev-parse", "HEAD") === base, "Writer checkout moved.");
    return git("commit-tree", tree, "-p", base, "-m", "Luna Factory prepared change");
  });
}

export async function receiveBatch(
  input: RepositoryInput, base: string, proposed: string, paths: readonly string[], runId: string, checkpoint: string,
) {
  requireCondition(objectId.test(base) && objectId.test(proposed) &&
    await gitLine(input.project, ["cat-file", "-t", proposed]) === "commit", "Expected an exact proposed commit.");
  requireCondition(await gitLine(input.project, ["rev-list", "--parents", "-n1", proposed]) === `${proposed} ${base}`,
    "Proposed commit must have the exact pinned batch base as its sole parent.");
  requireCondition(paths.every((path) => input.paths.includes(path)), "Batch exceeds frozen authority.");
  const { commit } = await rebuild(input, base, proposed, paths);
  await pinCandidateProgress(input.project, runId, checkpoint, commit);
  return commit;
}

// Authenticate the entire receiver edge, including the parent and the assigned
// paths. A pin alone does not show that the receiver built the commit.
export async function verifyBatch(input: RepositoryInput, base: string, commit: string,
  paths: readonly string[], owner: string, step: string) {
  const { project } = input;
  const ref = "refs/luna-factory/progress/" + owner + "/" + step;
  requireCondition(objectId.test(commit) && await gitLine(project, ["rev-parse", "--verify", ref]) === commit &&
    await gitLine(project, ["rev-list", "--parents", "-n1", commit]) === commit + " " + base &&
    (await rebuild(input, base, commit, paths)).commit === commit, "Received batch lineage changed.");
}

export async function reuseBatch(input: RepositoryInput, base: string, commit: string,
  paths: readonly string[], run: string, step: string, prior: { runId: string; authority: string; round: number; parent: string }) {
  const oldStep = "r" + prior.round + step.slice(step.indexOf("-"));
  await verifyBatch({ ...input, authority: prior.authority }, prior.parent, commit, paths, prior.runId, oldStep);
  const tree = (oid: string) => gitLine(input.project, ["rev-parse", "--verify", oid + "^{tree}"]);
  requireCondition(await tree(base) === await tree(prior.parent), "Rebuilt batch parent changed.");
  const next = await rebuild(input, base, commit, paths);
  await pinCandidateProgress(input.project, run, step, next.commit, { owner: prior.runId, step: oldStep, commit });
  return next.commit;
}

async function repositoryProofs(input: RepositoryInput, commit: string, predicates: readonly PredicateSpec[]) {
  const { project, base, generation, authority } = input;
  const contract = { generation: `${generation}:${authority}`, policy: { id: "luna-factory-t3-repository", sha256: authority } };
  const layout: PredicateSpec = { id: "candidate-whitespace", criterion: "A9", kind: "git.diff-check", baseCommit: base };
  return [
    ...await executeProofs(project, contract, commit, [layout]),
    ...(predicates.length ? await executeProofs(project, contract, commit, predicates) : []),
  ];
}

export async function reproveSubject(
  input: RepositoryInput & { sourceRef: string }, subject: Extract<CandidateCheck, { status: "pass" }> & { paths: readonly string[] },
  predicates: readonly PredicateSpec[],
) {
  const { project, base } = input;
  requireCondition(await freezeSource(project, base, { requireBranch: true }) === input.sourceRef &&
    objectId.test(subject.commit) &&
    await gitLine(project, ["show", "-s", "--format=%T %P", subject.commit]) === subject.tree + " " + base,
  "Source or verified tree changed.");
  const edits = await changes(project, base, subject.commit, input.paths);
  requireCondition(JSON.stringify(edits.map(edit => edit.path).sort()) === JSON.stringify(subject.paths),
    "Reviewed paths changed.");
  const proofs = await repositoryProofs(input, subject.commit, predicates);
  requireCondition(proofs.every(proof => proof.status === "pass"), "Verified Git proof changed.");
  return { ...subject, proofs: proofs.map(proof => proof.bindingSha256) };
}

export async function revalidateSubject(...args: Parameters<typeof reproveSubject>) {
  const { proofs } = await reproveSubject(...args);
  requireCondition(proofs.length === args[1].proofs.length && proofs.every((proof, i) =>
    proof === args[1].proofs[i]), "Verified Git proof changed.");
}

export async function finishRepository(
  input: RepositoryInput, tip: string, predicates: readonly PredicateSpec[], runId: string, checkpoint: string,
): Promise<Exclude<CandidateCheck, { status: "pass" }> | (Extract<CandidateCheck, { status: "pass" }> & { paths: string[] })> {
  const { project, base } = input;
  requireCondition(objectId.test(tip), "Expected an exact receiver commit.");
  const subject = await rebuild(input, base, tip, input.paths);
  const proofs = await repositoryProofs(input, subject.commit, predicates);
  const failure = proofs.find((proof) => proof.status === "unknown") ?? proofs.find((proof) => proof.status === "false");
  if (failure) return {
    status: failure.status === "unknown" ? "unknown" : "false",
    reason: `${failure.criterion}: ${failure.reason ?? failure.status}`,
  };
  await pinCandidateProgress(project, runId, checkpoint, subject.commit);
  return { status: "pass", ...subject, proofs: proofs.map((proof) => proof.bindingSha256) };
}
