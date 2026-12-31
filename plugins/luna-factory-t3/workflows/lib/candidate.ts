import { realpath } from "node:fs/promises";
import {
  digestPattern,
  gitBuffer,
  gitLine,
  isLiteralPath,
  isSourceRef,
  objectId,
  requireCondition,
  runIdPattern,
} from "./git.ts";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type CandidateCheck =
  | { status: "pass"; commit: string; tree: string; proofs: string[] }
  | { status: "false" | "unknown"; reason: string };

interface ReviewSubject {
  project: string;
  sourceRef: string;
  base: string;
  generation: number;
  authority: string;
}

type ReviewScope = { paths: string[]; verification: string };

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
  const scope = { paths: review.paths, verification: review.verification };
  return JSON.stringify({ project, runId, sourceRef, base, ...scope, generation, authority, commit, tree, proofs });
}

function transaction(repo: string, commands: readonly string[]) {
  return gitBuffer(repo, ["update-ref", "--no-deref", "--stdin"], { input: commands.join("\n") + "\n" });
}

export async function pinCandidateProgress(project: string, runId: string, checkpoint: string, commit: string,
  prior?: { owner: string; step: string; commit: string }) {
  requireCondition(/^(?:batch-[1-8]|verify-[1-3]|repair(?:-[12])?|r[1-9][0-9]*-[12]-(?:batch-[1-8]|verify))$/.test(checkpoint) && objectId.test(commit),
    "Invalid candidate checkpoint.");
  const refs = reviewRefs(runId);
  const ref = `${refs.progress}/${checkpoint}`;
  if (prior) requireCondition(/^r[1-9]\d*-1-batch-[1-8]$/.test(prior.step) && objectId.test(prior.commit),
    "Invalid predecessor checkpoint.");
  const guards = [`verify ${refs.review} ${"0".repeat(commit.length)}`];
  if (prior) guards.push(`verify ${reviewRefs(prior.owner).progress}/${prior.step} ${prior.commit}`);
  try {
    await transaction(project, [...guards, `create ${ref} ${commit}`]);
  } catch {
    await transaction(project, [...guards, `verify ${ref} ${commit}`]);
  }
}

type Origin = { owner: string; round: number; commits: readonly string[] } | { owner: string; disputed: string };

function originGuards(origin: Origin, base: string) {
  const refs = reviewRefs(origin.owner);
  const absent = [refs.review, refs.staged, refs.receipt, refs.discarded, refs.branch]
    .map(ref => `verify ${ref} ${"0".repeat(base.length)}`);
  if ("disputed" in origin) {
    requireCondition(objectId.test(origin.disputed), "Invalid disputed commit.");
    return [...absent, `verify ${refs.progress}/r1-1-verify ${origin.disputed}`];
  }
  requireCondition(Number.isSafeInteger(origin.round) && origin.round > 0 && origin.commits.length <= 8 &&
    origin.commits.every(commit => objectId.test(commit)), "Invalid predecessor checkpoints.");
  return [...absent, ...origin.commits.map((commit, i) =>
    `verify ${refs.progress}/r${origin.round}-1-batch-${i + 1} ${commit}`)];
}

export function verifyOrigin(project: string, base: string, origin: Origin) {
  return transaction(project, originGuards(origin, base));
}

export async function stageReview(file: ReviewSubject & ReviewScope, runId: string,
  checked: Extract<CandidateCheck, { status: "pass" }>, checkpoint?: string, origin?: Origin) {
  const { project, sourceRef, base, generation, authority } = file;
  const scope = { paths: file.paths, verification: file.verification };
  const record = {
    project, runId, sourceRef, base, ...scope, generation, authority,
    commit: checked.commit, tree: checked.tree, proofs: checked.proofs,
  };
  const refs = reviewRefs(runId);
  const id = await gitLine(project, ["hash-object", "-w", "--no-filters", "--stdin"], { input: reviewJSON(record) });
  const progress = await gitLine(project, ["for-each-ref", "--format=%(refname) %(objectname)", refs.progress]);
  const pins = new Map(progress ? progress.split("\n").map(line => line.split(" ") as [string, string]) : []);
  if (checkpoint) {
    requireCondition(/^r[1-9][0-9]*-[12]-verify$/.test(checkpoint), "Invalid review checkpoint.");
    pins.set(`${refs.progress}/${checkpoint}`, checked.commit);
  }
  const update = (operation: "create" | "verify") => transaction(project, [
    `verify ${sourceRef} ${base}`, `verify ${refs.discarded} ${"0".repeat(base.length)}`,
    ...(origin ? originGuards(origin, base) : []),
    `${operation} ${refs.review} ${id}`, `${operation} ${refs.staged} ${checked.commit}`,
    ...(operation === "create" ? [...pins].map(([ref, oid]) => `delete ${ref} ${oid}`) : []),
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
  const validScope = !("path" in value) && "paths" in value && Array.isArray(value.paths) && value.paths.length > 0 && value.paths.length <= 128 &&
      value.paths.every((path, index, paths) => typeof path === "string" && isLiteralPath(path) &&
        (index === 0 || paths[index - 1] < path)) &&
      "verification" in value && typeof value.verification === "string" && digestPattern.test(value.verification);
  return validScope && typeof value.project === "string" && typeof value.runId === "string" && runIdPattern.test(value.runId) &&
    typeof value.sourceRef === "string" && isSourceRef(value.sourceRef) &&
    typeof value.base === "string" && objectId.test(value.base) &&
    typeof value.generation === "number" && Number.isSafeInteger(value.generation) && value.generation > 0 &&
    typeof value.authority === "string" && digestPattern.test(value.authority) &&
    typeof value.commit === "string" && objectId.test(value.commit) && typeof value.tree === "string" && objectId.test(value.tree) &&
    Array.isArray(value.proofs) && value.proofs.length >= 1 && value.proofs.length <= 9 &&
    value.proofs.every((proof: unknown) => typeof proof === "string" && digestPattern.test(proof));
}

export async function decideReview(project: string, runId: string, id: string, decision:
  { kind: "keep"; completedReview: Review } | { kind: "discard" }) {
  requireCondition(objectId.test(id), "Use the full review object ID.");
  const refs = reviewRefs(runId);
  requireCondition(await realpath(project) === project &&
    await gitLine(project, ["rev-parse", "--show-toplevel"]) === project, "Use the canonical Git project root.");
  requireCondition(Number(await gitLine(project, ["cat-file", "-s", id])) <= 1024 * 1024, "Invalid review object size.");
  const contents = decoder.decode(await gitBuffer(project, ["cat-file", "blob", id]));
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
