import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { idPattern, objectId, runGit, sha256, stableJson } from "./git.ts";
import { withScratch } from "./scratch.ts";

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

export function validChecks(checks: readonly ApprovedCheck[] | undefined): checks is readonly ApprovedCheck[] {
  return checks !== undefined && checks.length >= 1 && checks.length <= 8 &&
    new Set(checks.map((check) => check.id)).size === checks.length &&
    checks.every(({ id, argv }) => idPattern.test(id) && argv.length >= 1 && argv.length <= 32 &&
      argv[0].trim() !== "" && argv.every((arg) => arg.length <= 1024 && arg.isWellFormed() && !arg.includes("\0"))) &&
    Buffer.byteLength(JSON.stringify(checks)) <= 16 * 1024;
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
  return withScratch("check", ({ env }) => new Promise<CheckOutcome>((resolve) => {
    execFile(check.argv[0], check.argv.slice(1), {
      cwd, env: { ...cleanCheckEnvironment(), ...env }, encoding: "buffer", shell: false,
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
  }));
}

const bind = (commit: string, status: "pass" | "false" | "unknown", checks: readonly CheckOutcome[]) =>
  sha256(stableJson({ commit, status, checks: checks.map(({ id, argv, exitCode, status: s, stdoutSha256, stderrSha256 }) => ({ id, argv, exitCode, status: s, stdoutSha256, stderrSha256 })) }));

export function matchesChecks(commit: string, approved: readonly ApprovedCheck[], result: ApprovedChecksResult) {
  return result.bindingSha256 === bind(commit, result.status, result.checks) &&
    (result.status !== "pass" || result.checks.length === approved.length) &&
    result.checks.every(({ id, argv, status, exitCode }, i) => id === approved[i]?.id &&
      stableJson(argv) === stableJson(approved[i].argv) &&
      (result.status !== "pass" || (status === "pass" && exitCode === 0)));
}

export async function runApprovedChecks(
  repo: string, commit: string, checks: readonly ApprovedCheck[], options: { timeoutMs?: number; failFast?: boolean } = {},
): Promise<ApprovedChecksResult> {
  if (!isAbsolute(repo) || !objectId.test(commit) || !validChecks(checks)) throw new TypeError("Invalid repository, commit, or approved checks.");
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("Invalid check timeout.");
  return withScratch<ApprovedChecksResult>("checkout", async ({ path: worktree, present }) => {
    const added = await runGit(repo, ["worktree", "add", "--detach", worktree, commit], { timeoutMs: 30_000 });
    if (added.exitCode !== 0) return { status: "unknown", checks: [], bindingSha256: bind(commit, "unknown", []), reason: "worktree-add-failed" };
    try {
      if (!await isCleanAt(worktree, commit)) return { status: "unknown", checks: [], bindingSha256: bind(commit, "unknown", []), reason: "worktree-not-clean-before-checks" };
      const outcomes: CheckOutcome[] = [];
      for (const check of checks) {
        const outcome = await runSingleCheck(worktree, check, timeoutMs);
        outcomes.push(outcome);
        if (!await present()) throw new Error("Check removed its checkout.");
        if (outcome.status === "unknown" || (options.failFast && outcome.status === "false")) break;
      }
      if (!await isCleanAt(worktree, commit)) return { status: "unknown", checks: outcomes, bindingSha256: bind(commit, "unknown", outcomes), reason: "worktree-mutated-by-checks" };
      const unknownOutcome = outcomes.find(item => item.status === "unknown");
      if (unknownOutcome) return { status: "unknown", checks: outcomes, bindingSha256: bind(commit, "unknown", outcomes), reason: `${unknownOutcome.id}: ${unknownOutcome.reason ?? "unknown"}` };
      const failedOutcome = outcomes.find(item => item.status === "false");
      if (failedOutcome) {
        return { status: "false", checks: outcomes, bindingSha256: bind(commit, "false", outcomes), reason: `${failedOutcome.id} exited ${failedOutcome.exitCode}${failedOutcome.outputExcerpt ? ": " + failedOutcome.outputExcerpt : ""}` };
      }
      return { status: "pass", checks: outcomes, bindingSha256: bind(commit, "pass", outcomes) };
    } finally {
      if (await present()) {
        const removed = await runGit(repo, ["worktree", "remove", "--force", worktree], { timeoutMs: 15_000 });
        if (removed.exitCode !== 0) throw new Error("Could not unregister the check worktree.");
      }
    }
  });
}
