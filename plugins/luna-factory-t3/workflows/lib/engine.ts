import { decideAdmission, type AttemptReceipt, type CandidateTask, type FrozenObjective } from "./convergence.ts";
import { planBatches, type Batch } from "./repository.ts";
import { requireCondition, sha256, stableJson } from "./git.ts";
import type { ApprovedChecksResult } from "./checks.ts";

export type Task = Batch & { criterion: string; instruction: string };
export type Approach = { hypothesis: string; tasks: readonly Task[] };
export type Metric = { direction: "min" | "max"; target: number; minimumGain: number };
export type Usage = { tokens: number | null; costUsd: number | null };
export type Charge = Usage & { step: string; model: string };

export const taskLimit = 1600;
export const defaultInstruction = "Apply the hypothesis to this task's criterion and assigned paths.";
export const summaryLimit = 1200;
export class PlanFormatError extends Error {}

// Alternative solutions own separate worktrees. Overlap is forbidden inside each solution.
export function validatePlan(objective: FrozenObjective, approaches: readonly Approach[], count: number) {
  requireCondition(approaches.length === count && [1, 2].includes(count), "Unexpected candidate count.");
  const unique = new Set<string>();
  for (const approach of approaches) {
    if (approach.tasks.length < 1 || approach.tasks.length > 8) {
      throw new PlanFormatError("Supply 1–8 tasks per approach.");
    }
    const key = approach.hypothesis.trim().toLowerCase();
    if (key.length > summaryLimit) throw new PlanFormatError("Shorten each hypothesis to 1200 characters.");
    requireCondition(key.length > 0 && !unique.has(key), "Expected distinct hypotheses.");
    unique.add(key);
    planBatches(objective.authorizedWritePaths, approach.tasks);
    for (const task of approach.tasks) {
      if (!objective.criterionIds.includes(task.criterion)) throw new PlanFormatError("Use a listed criterion ID.");
      if (!task.instruction.trim() || task.instruction.length > taskLimit) {
        throw new PlanFormatError("Use 1–1600 characters per task instruction.");
      }
    }
  }
}

// Only receiver-verified disjoint batches may advance the cumulative snapshot.
// The receiver proves that later batches have not modified any earlier batch's paths.
export function admitBatch(objective: FrozenObjective, item: Task, prior: readonly AttemptReceipt[], subject: string) {
  const task: CandidateTask = {
    candidateId: item.id, logicalKey: item.id, criterionId: item.criterion, generation: objective.generation,
    subject, wave: prior.length + 1, attempt: 1, mode: "initial", dependsOn: item.dependsOn,
    necessary: true, writePaths: item.paths, approach: item.instruction,
  };
  const admission = decideAdmission({
    objective, subject, generation: objective.generation, evidence: [],
    attempts: prior.map(receipt => ({ ...receipt, subject })), lastAdmittedWave: prior.length,
    obligations: [], stopped: false, cancelled: false,
  }, [task]);
  requireCondition(admission.admitted.length === 1, admission.rejected[0]?.reason ?? "Batch admission blocked.");
  return task;
}

export function completeOutput(item: ApprovedChecksResult["checks"][number]) {
  return item.status === "pass" && item.exitCode === 0 && item.stderrSha256 === sha256("") &&
    [item.outputExcerpt, item.outputExcerpt + "\n", item.outputExcerpt + "\r\n"].some(s => sha256(s) === item.stdoutSha256);
}

// The caller separately authorizes each diagnostic source. Never forward an
// unbound excerpt, mixed streams, terminal control sequences or path-bearing lines.
export function repairDiagnostic(item: ApprovedChecksResult["checks"][number]) {
  if (item.status !== "false" || !item.outputExcerpt) return undefined;
  const empty = sha256("");
  const digest = item.stdoutSha256 === empty ? item.stderrSha256 : item.stderrSha256 === empty ? item.stdoutSha256 : null;
  if (!["", "\n", "\r\n"].some(end => sha256(item.outputExcerpt + end) === digest)) return undefined;
  const lines = item.outputExcerpt.split(/\r?\n/).filter(line => line.trim() &&
    !/[\/\\@\x00-\x1f\x7f]|(?:token|secret|password|credential|authorization|bearer|api[-_ ]?key)|[\w-]{40,}/i.test(line));
  const headline = lines.find(line => /\b(?:panic(?:ked)?|fatal|error|exception|missing|invalid)\b/i.test(line)) ??
    lines.find(line => /\b(?:failed|failure)\b/i.test(line));
  const selected = [...new Set([headline ?? lines[0], ...lines.slice(-3)])].filter(Boolean);
  if (!selected.length) return undefined;
  const limit = Math.floor((601 - selected.length) / selected.length);
  return selected.map(line => line.slice(0, limit)).join("\n");
}

export function measurement(result: ApprovedChecksResult): number {
  const [item] = result.checks;
  requireCondition(result.status === "pass" && result.checks.length === 1 && completeOutput(item),
    "Incomplete measurement output.");
  const value: unknown = JSON.parse(item.outputExcerpt);
  requireCondition(typeof value === "number" && Number.isFinite(value), "Expected one finite measurement.");
  return value;
}

export function beats(metric: Metric, current: number, proposed: number) {
  const delta = metric.direction === "min" ? current - proposed : proposed - current;
  return delta > 0 && delta >= metric.minimumGain;
}

export function reached(metric: Metric, value: number) {
  return metric.direction === "min" ? value <= metric.target : value >= metric.target;
}

// Ignore commit hashes when recognizing a repeated failing check.
export function checkFailure(result: ApprovedChecksResult) {
  const failure = result.checks.find(c => c.status === "false");
  requireCondition(result.status === "false" && failure !== undefined, "No definite check failure.");
  return sha256(stableJson([failure.id, failure.exitCode, failure.stdoutSha256, failure.stderrSha256]));
}

function numberOrNull(value: unknown, integer = false): number | null {
  return typeof value === "number" && value >= 0 && Number.isFinite(value) &&
    (!integer || Number.isSafeInteger(value)) ? value : null;
}

// Never take self-reported usage from agent output. Missing measurements stay unknown.
export function charge(step: string, model: string, receipt: unknown): Charge {
  const usage = (receipt as { usage?: Partial<Usage> } | null)?.usage;
  return { step, model, tokens: numberOrNull(usage?.tokens, true), costUsd: numberOrNull(usage?.costUsd) };
}

export function total(charges: readonly Usage[]): Usage {
  const sum = (field: keyof Usage) => charges.every(row => row[field] !== null)
    ? charges.reduce((n, row) => n + row[field]!, 0) : null;
  return { tokens: sum("tokens"), costUsd: sum("costUsd") };
}

export type Decision = {
  hypothesis: string;
  status: "rejected" | "blocked" | "verified";
  reason: string;
  tree?: string;
  commit?: string;
  failure?: string;
  score?: number;
  patch?: string;
  verification?: string;
};

export function select(decisions: readonly Decision[], metric?: Metric): number {
  if (decisions.some(row => row.status === "blocked")) return -1;
  let selected = -1;
  for (const [index, row] of decisions.entries()) {
    if (row.status !== "verified" || !row.verification || !row.commit || !row.tree) continue;
    if (metric && !Number.isFinite(row.score)) continue;
    if (selected < 0 || (metric && (metric.direction === "max"
      ? row.score! > decisions[selected].score! : row.score! < decisions[selected].score!))) selected = index;
  }
  return selected;
}
