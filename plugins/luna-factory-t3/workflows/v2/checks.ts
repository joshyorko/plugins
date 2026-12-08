import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { idPattern, objectId, runGit, sha256, stableJson } from "./git.ts";

const DEFAULT_CHECK_TIMEOUT_MS = 120_000;
const MAX_CHECK_BUFFER = 2 * 1024 * 1024;
const MAX_EXCERPT_CHARS = 1_500;

export type ApprovedCheck = Readonly<{ id: string; argv: readonly string[] }>;
export type CheckOutcome = Readonly<{
  id: string; argv: readonly string[]; exitCode: number | null; status: "pass" | "false" | "unknown";
  stdoutSha256: string; stderrSha256: string; outputExcerpt: string; reason?: string;
}>;
export type ApprovedChecksResult = Readonly<{
  status: "pass" | "false" | "unknown"; checks: readonly CheckOutcome[]; bindingSha256: string; reason?: string;
}>;
export type CriterionJudgment = Readonly<{ id: string; subject: string; result: "pass" | "fail" | "unproved"; evidence?: string }>;
export type CriteriaSummary = Readonly<{
  disposition: "converged" | "semantic-failure" | "infrastructure-unknown" | "quiescent";
  criteria: readonly { readonly id: string; readonly truth: "true" | "false" | "unknown"; readonly reason?: string }[];
  remainingObligations: readonly string[];
}>;

export function validChecks(checks: readonly ApprovedCheck[] | undefined): checks is readonly ApprovedCheck[] {
  return checks !== undefined && checks.length >= 1 && checks.length <= 8 &&
    new Set(checks.map((check) => check.id)).size === checks.length &&
    checks.every(({ id, argv }) => idPattern.test(id) && argv.length >= 1 && argv.length <= 32 &&
      argv[0].trim() !== "" && argv.every((arg) => arg.length <= 1024 && arg.isWellFormed() && !arg.includes("\0"))) &&
    Buffer.byteLength(JSON.stringify(checks)) <= 16 * 1024;
}

export function summarizeCriteria(
  criterionIds: readonly string[], subject: string, judgments: readonly CriterionJudgment[], openObligations: readonly string[] = [],
): CriteriaSummary {
  const validSubject = objectId.test(subject);
  const validContract = validSubject && criterionIds.length > 0 &&
    criterionIds.every((id) => id.trim().length > 0) && new Set(criterionIds).size === criterionIds.length;
  const criteria = criterionIds.map((id) => {
    if (!validSubject) return { id, truth: "unknown" as const, reason: "stale-subject" };
    const matching = judgments.filter((item) => item.id === id && item.subject === subject);
    if (matching.length > 1) return { id, truth: "unknown" as const, reason: "conflicting-evidence" };
    const hit = matching[0];
    if (!hit) return { id, truth: "unknown" as const, reason: judgments.some((item) => item.id === id) ? "stale-subject" : "missing-proof" };
    if (hit.result === "pass") return hit.evidence?.trim() ? { id, truth: "true" as const } : { id, truth: "unknown" as const, reason: "missing-proof" };
    return hit.result === "fail" ? { id, truth: "false" as const, reason: "semantic-failure" } : { id, truth: "unknown" as const, reason: "missing-proof" };
  });
  const remainingObligations = [...new Set([
    ...criteria.filter((item) => item.truth !== "true").map((item) => item.id),
    ...openObligations.filter((item) => item.trim().length > 0),
    ...(!validContract ? ["objective-contract"] : []),
  ])];
  const disposition = validContract && criteria.every((item) => item.truth === "true") && remainingObligations.length === 0 ? "converged"
    : criteria.some((item) => item.reason === "semantic-failure") ? "semantic-failure"
      : criteria.some((item) => item.reason === "conflicting-evidence") ? "infrastructure-unknown" : "quiescent";
  return { disposition, criteria, remainingObligations };
}

function cleanCheckEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(
    ([key, value]) => value !== undefined && !key.toUpperCase().startsWith("GIT_") && key !== "NODE_TEST_CONTEXT",
  ));
}

function excerpt(stdout: Buffer, stderr: Buffer): string {
  const combined = [stderr.toString("utf8").trim(), stdout.toString("utf8").trim()].filter(Boolean).join("\n");
  return combined.length <= MAX_EXCERPT_CHARS ? combined : combined.slice(0, MAX_EXCERPT_CHARS) + "...[truncated]";
}

async function isCleanAt(worktree: string, commit: string): Promise<boolean> {
  const head = await runGit(worktree, ["rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"]);
  if (head.exitCode !== 0 || head.stdout.toString("utf8").trim() !== commit) return false;
  const status = await runGit(worktree, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  return status.exitCode === 0 && status.stdout.length === 0;
}

function runSingleCheck(cwd: string, check: ApprovedCheck, timeoutMs: number): Promise<CheckOutcome> {
  return new Promise((resolve) => {
    execFile(check.argv[0], check.argv.slice(1), {
      cwd, env: cleanCheckEnvironment(), encoding: "buffer", shell: false,
      timeout: timeoutMs, maxBuffer: MAX_CHECK_BUFFER, killSignal: "SIGKILL", windowsHide: true,
    }, (error, stdout, stderr) => {
      const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? "", "utf8");
      const errBuf = Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr ?? "", "utf8");
      const err = error as (NodeJS.ErrnoException & { killed?: boolean; signal?: string | null }) | null;
      const isNonZeroExit = err !== null && !err.killed && !err.signal && typeof err.code === "number";
      const exitCode = err === null ? 0 : isNonZeroExit ? (err.code as number) : null;
      const status = exitCode === 0 ? "pass" as const : exitCode !== null ? "false" as const : "unknown" as const;
      const reason = status === "pass" ? undefined : status === "false" ? `exit-${exitCode}` : err?.signal ? `signal:${err.signal}` : String(err?.code ?? "exec-failed");
      resolve({
        id: check.id, argv: [...check.argv], exitCode, status,
        stdoutSha256: sha256(out), stderrSha256: sha256(errBuf), outputExcerpt: excerpt(out, errBuf), ...(reason ? { reason } : {}),
      });
    });
  });
}

const bind = (commit: string, status: "pass" | "false" | "unknown", checks: readonly CheckOutcome[]) =>
  sha256(stableJson({ commit, status, checks: checks.map(({ id, argv, exitCode, status: s, stdoutSha256, stderrSha256 }) => ({ id, argv, exitCode, status: s, stdoutSha256, stderrSha256 })) }));

export async function runApprovedChecks(
  repo: string, commit: string, checks: readonly ApprovedCheck[], options: { timeoutMs?: number } = {},
): Promise<ApprovedChecksResult> {
  if (!isAbsolute(repo) || !objectId.test(commit) || !validChecks(checks)) throw new TypeError("Invalid repository, commit, or approved checks.");
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("Invalid check timeout.");
  const scratch = await mkdtemp(join(tmpdir(), "luna-factory-checks-"));
  const worktree = join(scratch, "worktree");
  try {
    const added = await runGit(repo, ["worktree", "add", "--detach", worktree, commit], { timeoutMs: 30_000 });
    if (added.exitCode !== 0) return { status: "unknown", checks: [], bindingSha256: bind(commit, "unknown", []), reason: "worktree-add-failed" };
    if (!await isCleanAt(worktree, commit)) return { status: "unknown", checks: [], bindingSha256: bind(commit, "unknown", []), reason: "worktree-not-clean-before-checks" };
    const outcomes: CheckOutcome[] = [];
    for (const check of checks) {
      const outcome = await runSingleCheck(worktree, check, timeoutMs);
      outcomes.push(outcome);
      if (outcome.status === "unknown") break;
    }
    if (!await isCleanAt(worktree, commit)) return { status: "unknown", checks: outcomes, bindingSha256: bind(commit, "unknown", outcomes), reason: "worktree-mutated-by-checks" };
    const unknownOutcome = outcomes.find((item) => item.status === "unknown");
    if (unknownOutcome) return { status: "unknown", checks: outcomes, bindingSha256: bind(commit, "unknown", outcomes), reason: `${unknownOutcome.id}: ${unknownOutcome.reason ?? "unknown"}` };
    const failedOutcome = outcomes.find((item) => item.status === "false");
    if (failedOutcome) {
      return { status: "false", checks: outcomes, bindingSha256: bind(commit, "false", outcomes), reason: `${failedOutcome.id} exited ${failedOutcome.exitCode}${failedOutcome.outputExcerpt ? ": " + failedOutcome.outputExcerpt : ""}` };
    }
    return { status: "pass", checks: outcomes, bindingSha256: bind(commit, "pass", outcomes) };
  } finally {
    await runGit(repo, ["worktree", "remove", "--force", worktree], { timeoutMs: 15_000 }).catch(() => undefined);
    await rm(scratch, { recursive: true, force: true });
    await runGit(repo, ["worktree", "prune"], { timeoutMs: 15_000 }).catch(() => undefined);
  }
}
