import { appendFile, mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { runApprovedChecks, validChecks, type ApprovedCheck } from "../workflows/lib/checks.ts";
import { total as sumUsage, type Charge, type Usage } from "../workflows/lib/engine.ts";
import { digestPattern, isLiteralPath, objectId, runGit, runIdPattern, sha256, stableJson } from "../workflows/lib/git.ts";
import { executeProofs } from "../workflows/lib/proof.ts";
import { agentRound } from "./replay.ts";

export interface EvalTask {
  readonly id: string;
  readonly repo: string;
  readonly baseSha: string;
  readonly objective: string;
  readonly authorizedWritePaths: readonly string[];
  readonly checks: readonly ApprovedCheck[];
  readonly holdoutChecks: readonly ApprovedCheck[];
}

export interface EvalRow {
  readonly taskId: string;
  readonly arm: string;
  readonly pluginRev: string | null;
  readonly taskSha256: string;
  readonly baseSha: string;
  readonly candidateSha: string;
  readonly ancestryOk: boolean;
  readonly scopeClean: boolean;
  readonly diffCheckOk: boolean;
  readonly passedPublic: boolean;
  readonly passedHoldout: boolean;
  readonly wallSec: number | null;
  readonly tokens: number | null;
  readonly costUsd: number | null;
  readonly repairs: number | null;
  readonly interventions: number | null;
  readonly notes: string | null;
}

function parseFlags(argv: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--") || i + 1 >= argv.length || Object.hasOwn(flags, key.slice(2))) {
      throw new Error(`Invalid or duplicate argument: ${key}`);
    }
    flags[key.slice(2)] = argv[++i];
  }
  return flags;
}

function requiredFlag(flags: Record<string, string>, name: string): string {
  const value = flags[name]?.trim();
  if (!value) throw new Error(`Missing required flag --${name}`);
  return value;
}

function optionalNumber(flags: Record<string, string>, name: string): number | null {
  if (flags[name] === undefined) return null;
  const parsed = Number(flags[name]);
  if (!flags[name].trim() || !Number.isFinite(parsed) || parsed < 0 ||
      (name !== "cost-usd" && name !== "wall-sec" && !Number.isSafeInteger(parsed))) {
    throw new Error(`Invalid numeric value for --${name}: ${flags[name]}`);
  }
  return parsed;
}

export function loadTask(raw: unknown, taskId: string): EvalTask {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === "object" && "tasks" in raw && Array.isArray(raw.tasks)) ? raw.tasks : [raw];
  const matches = list.filter((item): item is EvalTask => typeof item === "object" && item !== null && (item as EvalTask).id === taskId);
  if (matches.length === 0) throw new Error(`Task ${JSON.stringify(taskId)} not found in manifest.`);
  if (matches.length !== 1) throw new Error(`Ambiguous task ${JSON.stringify(taskId)} in manifest.`);
  const found = matches[0];
  if (typeof found.repo !== "string" || !found.repo.trim() || !objectId.test(found.baseSha) ||
      typeof found.objective !== "string" || !found.objective.trim() ||
      !Array.isArray(found.authorizedWritePaths) || found.authorizedWritePaths.length === 0 ||
      !found.authorizedWritePaths.every(isLiteralPath) ||
      !validChecks(found.checks) || !validChecks(found.holdoutChecks)) {
    throw new Error(`Invalid task definition for ${JSON.stringify(taskId)}.`);
  }
  return found;
}

export async function scoreTask(flags: Record<string, string>): Promise<EvalRow> {
  const manifestPath = resolve(requiredFlag(flags, "manifest"));
  const taskId = requiredFlag(flags, "task");
  const candidateSha = requiredFlag(flags, "candidate");
  const arm = requiredFlag(flags, "arm");
  const outPath = resolve(requiredFlag(flags, "out"));
  if (!objectId.test(candidateSha)) throw new Error("Candidate must be a full Git commit SHA.");
  const timeoutMs = optionalNumber(flags, "timeout-ms") ?? 120_000;

  const task = loadTask(JSON.parse(await readFile(manifestPath, "utf8")), taskId);
  const taskSha256 = sha256(stableJson(task));
  const repoPath = isAbsolute(task.repo) ? task.repo : resolve(dirname(manifestPath), task.repo);
  const repo = await realpath(repoPath);

  const baseObj = await runGit(repo, ["rev-parse", "--verify", "--end-of-options", `${task.baseSha}^{commit}`]);
  if (baseObj.exitCode !== 0 || baseObj.stdout.toString("utf8").trim() !== task.baseSha) {
    throw new Error(`Base commit ${task.baseSha} not found in ${repo}.`);
  }
  const candObj = await runGit(repo, ["rev-parse", "--verify", "--end-of-options", `${candidateSha}^{commit}`]);
  if (candObj.exitCode !== 0 || candObj.stdout.toString("utf8").trim() !== candidateSha) {
    throw new Error(`Candidate commit ${candidateSha} not found in ${repo}.`);
  }

  const ancestry = await runGit(repo, ["merge-base", "--is-ancestor", task.baseSha, candidateSha]);
  const ancestryOk = ancestry.exitCode === 0;

  const diffNames = await runGit(repo, ["diff", "--name-only", "-z", "--no-renames", task.baseSha, candidateSha]);
  const allowed = new Set(task.authorizedWritePaths);
  const changedPaths = diffNames.stdout.toString("utf8").split("\0").filter(Boolean);
  const scopeClean = diffNames.exitCode === 0 && changedPaths.every((path) => allowed.has(path));

  const contract = { generation: "eval:1", policy: { id: "luna-factory-eval", sha256: taskSha256 } };
  const [diffProof] = await executeProofs(repo, contract, candidateSha, [
    { id: "eval-diff", criterion: "A1", kind: "git.diff-check", baseCommit: task.baseSha },
  ]);
  const diffCheckOk = diffProof.status === "pass";

  const publicResult = await runApprovedChecks(repo, candidateSha, task.checks, { timeoutMs });
  const holdoutResult = await runApprovedChecks(repo, candidateSha, task.holdoutChecks, { timeoutMs });
  if (publicResult.status === "unknown" || holdoutResult.status === "unknown") {
    throw Error("Unresolved public or holdout check. Do not rank an infrastructure failure.");
  }

  const row: EvalRow = {
    taskId: task.id,
    arm,
    pluginRev: flags["plugin-rev"]?.trim() || null,
    taskSha256,
    baseSha: task.baseSha,
    candidateSha,
    ancestryOk,
    scopeClean,
    diffCheckOk,
    passedPublic: publicResult.status === "pass",
    passedHoldout: holdoutResult.status === "pass",
    wallSec: optionalNumber(flags, "wall-sec"),
    tokens: optionalNumber(flags, "tokens"),
    costUsd: optionalNumber(flags, "cost-usd"),
    repairs: optionalNumber(flags, "repairs"),
    interventions: optionalNumber(flags, "interventions"),
    notes: flags.notes ?? null,
  };
  await mkdir(dirname(outPath), { recursive: true });
  await appendFile(outPath, JSON.stringify(row) + "\n", "utf8");
  return row;
}

export function verified(r: EvalRow) {
  return r.ancestryOk && r.scopeClean && r.diffCheckOk && r.passedPublic && r.passedHoldout;
}

function parseEvalRow(value: unknown, filePath: string): EvalRow {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`Invalid JSONL row in ${filePath}`);
  const row = value as Record<string, unknown>;
  const nullableNumber = (v: unknown, integer = false) => v === null ||
    (typeof v === "number" && Number.isFinite(v) && v >= 0 && (!integer || Number.isSafeInteger(v)));
  if (typeof row.taskId !== "string" || !row.taskId.trim() || typeof row.arm !== "string" || !row.arm.trim() ||
      (row.pluginRev !== null && typeof row.pluginRev !== "string") ||
      typeof row.taskSha256 !== "string" || !digestPattern.test(row.taskSha256) ||
      typeof row.baseSha !== "string" || !objectId.test(row.baseSha) ||
      typeof row.candidateSha !== "string" || !objectId.test(row.candidateSha) ||
      ![row.ancestryOk, row.scopeClean, row.diffCheckOk, row.passedPublic, row.passedHoldout].every((v) => typeof v === "boolean") ||
      !nullableNumber(row.wallSec) || !nullableNumber(row.tokens, true) || !nullableNumber(row.costUsd) ||
      !nullableNumber(row.repairs, true) || !nullableNumber(row.interventions, true) ||
      (row.notes !== null && typeof row.notes !== "string")) throw new Error(`Invalid JSONL row in ${filePath}`);
  return row as unknown as EvalRow;
}

async function readJsonl(filePath: string): Promise<EvalRow[]> {
  const text = await readFile(resolve(filePath), "utf8");
  const rows: EvalRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    rows.push(parseEvalRow(JSON.parse(trimmed), filePath));
  }
  return rows;
}

function median(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || values.some((v) => v === null)) return null;
  const sorted = (values as number[]).slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function total(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || values.some((v) => v === null)) return null;
  return (values as number[]).reduce((acc, v) => acc + v, 0);
}

export async function compareRuns(baselinePath: string, candidatePath: string): Promise<string> {
  const baseRows = await readJsonl(baselinePath);
  const candRows = await readJsonl(candidatePath);
  if (!baseRows.length || !candRows.length) throw new Error("Baseline and candidate JSONL files must both be nonempty.");
  const validateSet = (rows: readonly EvalRow[], label: string) => {
    const ids = rows.map((r) => r.taskId);
    if (new Set(ids).size !== ids.length) throw new Error(`${label} JSONL contains duplicate task IDs.`);
    if (new Set(rows.map((r) => r.arm)).size !== 1) throw new Error(`${label} JSONL must contain one arm.`);
  };
  validateSet(baseRows, "Baseline");
  validateSet(candRows, "Candidate");
  const baseMap = new Map(baseRows.map((row) => [row.taskId, row]));
  const candMap = new Map(candRows.map((row) => [row.taskId, row]));
  const shared = [...baseMap.keys()].sort();
  if (shared.length !== candMap.size || shared.some((id) => !candMap.has(id))) {
    throw new Error("Baseline and candidate JSONL files must contain equal task ID sets.");
  }
  for (const id of shared) {
    const baseline = baseMap.get(id)!;
    const candidate = candMap.get(id)!;
    if (baseline.baseSha !== candidate.baseSha || baseline.taskSha256 !== candidate.taskSha256) {
      throw new Error(`Task ${JSON.stringify(id)} has a different base or contract between arms.`);
    }
  }
  const n = shared.length;
  const baseArm = baseRows[0].arm;
  const candArm = candRows[0].arm;
  const count = (rows: readonly EvalRow[], pred: (r: EvalRow) => boolean) => `${rows.filter(pred).length}/${n}`;
  const fmtSec = (v: number | null) => v === null ? "unknown" : `${Number(v.toFixed(2))}s`;
  const fmtInt = (v: number | null) => v === null ? "unknown" : String(Math.round(v));
  const fmtUsd = (v: number | null) => v === null ? "unknown" : `$${v.toFixed(4)}`;

  const lines = [
    `# Paired Eval Comparison (${n} shared task${n === 1 ? "" : "s"})`,
    "",
    `| Metric | Baseline (${baseArm}) | Candidate (${candArm}) |`,
    "| --- | --- | --- |",
    `| Verified outcomes (all gates) | ${count(baseRows, verified)} | ${count(candRows, verified)} |`,
    `| Public pass | ${count(baseRows, (r) => r.passedPublic)} | ${count(candRows, (r) => r.passedPublic)} |`,
    `| Holdout pass | ${count(baseRows, (r) => r.passedHoldout)} | ${count(candRows, (r) => r.passedHoldout)} |`,
    `| Scope clean | ${count(baseRows, (r) => r.scopeClean)} | ${count(candRows, (r) => r.scopeClean)} |`,
    `| Median wallSec | ${fmtSec(median(baseRows.map((r) => r.wallSec)))} | ${fmtSec(median(candRows.map((r) => r.wallSec)))} |`,
    `| Total tokens | ${fmtInt(total(baseRows.map((r) => r.tokens)))} | ${fmtInt(total(candRows.map((r) => r.tokens)))} |`,
    `| Total costUsd | ${fmtUsd(total(baseRows.map((r) => r.costUsd)))} | ${fmtUsd(total(candRows.map((r) => r.costUsd)))} |`,
    "",
    "| Task | Baseline (pub/hold/scope) | Candidate (pub/hold/scope) |",
    "| --- | --- | --- |",
    ...shared.map((id) => {
      const b = baseMap.get(id)!;
      const c = candMap.get(id)!;
      const fmt = (r: EvalRow) => `${r.passedPublic ? "P" : "F"}/${r.passedHoldout ? "P" : "F"}/${r.scopeClean ? "Y" : "N"}`;
      return `| ${id} | ${fmt(b)} | ${fmt(c)} |`;
    }),
  ];
  return lines.join("\n") + "\n";
}

// Read-only reconciliation. Telemetry belongs to a complete agent step including
// host retries. Never apportion daily model totals to an individual run.
export function summarizeUsage(entries: readonly { key: string; value: string }[], measured: readonly (Usage & {
  runId: string; step: string;
})[] = []) {
  const rounds = entries.map(({ key, value }) => {
    const row: { runId: string; round: number; charges: Charge[]; authority: string } = JSON.parse(value);
    if (!runIdPattern.test(row.runId) || !Number.isSafeInteger(row.round) || row.round < 1 ||
        key !== `luna-factory-t3/${row.runId}/rounds/${row.round}` || !digestPattern.test(row.authority) ||
        !Array.isArray(row.charges) || !row.charges.length) throw Error("Invalid T3 checkpoint.");
    return row;
  }).sort((a, b) => a.round - b.round);
  if (!rounds.length) throw Error("No round checkpoints.");
  const { runId, authority } = rounds[0];
  const steps = new Map<string, Charge>();
  function validate(row: Usage & { step: string }) {
    if (typeof row.step !== "string" ||
        (row.tokens !== null && (!Number.isSafeInteger(row.tokens) || row.tokens < 0)) ||
        (row.costUsd !== null && (!Number.isFinite(row.costUsd) || row.costUsd < 0))) throw Error("Invalid usage.");
  }
  for (const [index, row] of rounds.entries()) {
    if (row.runId !== runId || row.authority !== authority || row.round !== index + 1) throw Error("Inconsistent round sequence.");
    for (const item of row.charges) {
      validate(item);
      if (agentRound(item.step) !== String(row.round) || steps.has(item.step)) throw Error("Unbound or duplicate step.");
      steps.set(item.step, item);
    }
  }
  for (const row of measured) {
    validate(row);
    const step = steps.get(row.step);
    if (row.runId !== runId || !step) throw Error("Unknown or duplicate telemetry.");
    steps.delete(row.step);
    for (const key of ["tokens", "costUsd"] as const) {
      if (row[key] === null) continue;
      if (step[key] !== null && step[key] !== row[key]) throw Error("Telemetry conflicts with recorded usage.");
      step[key] = row[key];
    }
  }
  const totals = rounds.map(({ round, charges }) => ({ round, steps: charges.length, ...sumUsage(charges) }));
  return { runId, rounds: totals, ...sumUsage(totals) };
}

if (import.meta.main) {
  try {
    const [command, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest);
    if (command === "score") {
      const row = await scoreTask(flags);
      process.stdout.write(JSON.stringify(row) + "\n");
    } else if (command === "usage") {
      const rounds = JSON.parse(await readFile(requiredFlag(flags, "rounds"), "utf8"));
      const telemetry = flags.telemetry ? JSON.parse(await readFile(flags.telemetry, "utf8")) : [];
      if (!Array.isArray(rounds) || !Array.isArray(telemetry)) throw Error("Expected JSON arrays.");
      process.stdout.write(JSON.stringify(summarizeUsage(rounds, telemetry)) + "\n");
    } else if (command === "compare") {
      const report = await compareRuns(requiredFlag(flags, "baseline"), requiredFlag(flags, "candidate"));
      process.stdout.write(report);
    } else {
      throw new Error("Usage: node eval.ts score|compare|usage [flags]");
    }
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  }
}
