import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_BUFFER = 2 * 1024 * 1024;

export const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const digestPattern = /^[0-9a-f]{64}$/;
export const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
export const runIdPattern = /^[0-9a-f]{32}$/;

export interface GitResult {
  readonly exitCode: number | null;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
  readonly failure?: string;
}

export interface GitOptions {
  readonly input?: string;
  readonly index?: string;
  readonly timeoutMs?: number;
  readonly maxBuffer?: number;
}

const gitPrefix = [
  "--no-replace-objects",
  "--no-pager",
  "--literal-pathspecs",
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.pager=cat",
  "-c", "core.fsmonitor=false",
  "-c", "diff.external=",
  "-c", "commit.gpgSign=false",
];

export function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function isLiteralPath(path: string): boolean {
  return typeof path === "string" &&
    path.length > 0 &&
    path.length <= 1024 &&
    path.isWellFormed() &&
    !path.startsWith("/") &&
    !/[\\\u0000-\u001f\u007f*?\[\]]/.test(path) &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

export function isSourceRef(value: string): boolean {
  return value.startsWith("refs/heads/") && value.length <= 1024 &&
    !/[\s\u0000-\u001f\u007f]/.test(value) &&
    !value.startsWith("refs/heads/luna-factory/");
}

export function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cleanGitEnvironment(index?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.toUpperCase().startsWith("GIT_")) env[key] = value;
  }
  env.LC_ALL = "C";
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_AUTHOR_NAME = "Luna Factory";
  env.GIT_COMMITTER_NAME = "Luna Factory";
  env.GIT_AUTHOR_EMAIL = "luna-factory@example.invalid";
  env.GIT_COMMITTER_EMAIL = "luna-factory@example.invalid";
  env.GIT_AUTHOR_DATE = "2000-01-01T00:00:00Z";
  env.GIT_COMMITTER_DATE = "2000-01-01T00:00:00Z";
  if (index !== undefined) env.GIT_INDEX_FILE = index;
  return env;
}

function asBuffer(value: string | Buffer | undefined): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(value ?? "", "utf8");
}

export function runGit(repo: string, args: readonly string[], options: GitOptions = {}): Promise<GitResult> {
  if (!isAbsolute(repo)) throw new TypeError("Repository path must be absolute.");
  return new Promise((resolve) => {
    const child = execFile("git", [...gitPrefix, ...args], {
      cwd: repo,
      env: cleanGitEnvironment(options.index),
      encoding: "buffer",
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
      killSignal: "SIGKILL",
      shell: false,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { signal?: string | null }) | null;
      const exitCode = err && typeof err.code === "number" ? err.code : err ? null : 0;
      const failure = err ? String(err.signal ?? err.code ?? err.message) : undefined;
      resolve({
        exitCode,
        stdout: asBuffer(stdout),
        stderr: asBuffer(stderr),
        ...(failure === undefined ? {} : { failure }),
      });
    });
    child.stdin?.on("error", () => { /* execFile reports process failure. */ });
    if (options.input !== undefined) child.stdin?.end(options.input);
    else child.stdin?.end();
  });
}

export async function gitBuffer(repo: string, args: readonly string[], options: GitOptions = {}): Promise<Buffer> {
  const result = await runGit(repo, args, options);
  if (result.exitCode !== 0) {
    throw new Error(`Git ${args[0] ?? "command"} failed: ${result.exitCode ?? result.failure ?? "unknown"}`);
  }
  return result.stdout;
}

export async function gitLine(repo: string, args: readonly string[], options: GitOptions = {}): Promise<string> {
  return (await gitBuffer(repo, args, options)).toString("utf8").trimEnd();
}

export async function freezeSource(
  project: string,
  base: string,
  options: { requireBranch?: boolean } = {},
): Promise<string> {
  const requireBranch = options.requireBranch ?? true;
  requireCondition(isAbsolute(project) && objectId.test(base), "Invalid project root or base commit.");
  let canonical: string;
  try {
    canonical = await realpath(project);
  } catch {
    throw new Error("project-root-unavailable");
  }
  requireCondition(canonical === project, "Use the canonical Git project root.");
  const root = await runGit(project, ["rev-parse", "--show-toplevel"]);
  requireCondition(root.exitCode === 0 && root.stdout.toString("utf8").trim() === project, "project-is-not-git-root");
  const head = await runGit(project, ["rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"]);
  const pinned = await runGit(project, ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`]);
  requireCondition(
    head.exitCode === 0 && head.stdout.toString("utf8").trim() === base &&
    pinned.exitCode === 0 && pinned.stdout.toString("utf8").trim() === base,
    "current-head-does-not-match-exact-base",
  );
  const status = await runGit(project, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  requireCondition(status.exitCode === 0 && status.stdout.length === 0, "The source worktree must be clean.");
  if (!requireBranch) return "";
  const ref = await runGit(project, ["symbolic-ref", "--quiet", "HEAD"]);
  const sourceRef = ref.stdout.toString("utf8").trim();
  requireCondition(ref.exitCode === 0 && isSourceRef(sourceRef), "Use a named source branch at the exact base.");
  return sourceRef;
}
