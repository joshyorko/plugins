import { decideAdmission, type AttemptReceipt, type CandidateTask, type FrozenObjective } from "../v2/convergence.ts";
import { planBatches, type Batch } from "../v2/repository.ts";
import { requireCondition, sha256, stableJson } from "../v2/git.ts";
import type { ApprovedChecksResult } from "../v2/checks.ts";

export type Task = Batch & { criterion: string; instruction: string };
export type Approach = { hypothesis: string; tasks: readonly Task[] };
export type Metric = { direction: "min" | "max"; target: number; minimumGain: number };
export type Usage = { tokens: number | null; costUsd: number | null };
export type Charge = Usage & { step: string; model: string };

// Alternative solutions own separate worktrees. Overlap is forbidden inside each solution.
export function validatePlan(objective: FrozenObjective, approaches: readonly Approach[], count: number) {
  requireCondition(approaches.length === count && [1, 2].includes(count), "Unexpected candidate count.");
  const unique = new Set<string>();
  for (const approach of approaches) {
    const key = approach.hypothesis.trim().toLowerCase();
    requireCondition(key.length > 0 && key.length <= 1200 && !unique.has(key), "Expected distinct hypotheses.");
    unique.add(key);
    planBatches(objective.authorizedWritePaths, approach.tasks);
    for (const task of approach.tasks) {
      requireCondition(objective.criterionIds.includes(task.criterion) && task.instruction.trim().length > 0 &&
        task.instruction.length <= 1600, "Invalid criterion or task.");
    }
  }
}

// Only receiver-verified disjoint batches may advance the cumulative snapshot.
// The receiver proves that later batches have not modified any earlier batch's paths.
export function admitBatch(objective: FrozenObjective, tasks: readonly Task[], index: number, subject: string) {
  const makeTask = (item: Task, position: number): CandidateTask => ({
    candidateId: item.id, logicalKey: item.id, criterionId: item.criterion, generation: objective.generation,
    subject, wave: position + 1, attempt: 1, mode: "initial", dependsOn: item.dependsOn,
    necessary: true, writePaths: item.paths, approach: item.instruction,
  });
  const prior: AttemptReceipt[] = tasks.slice(0, index).map((item, position) => ({
    ...makeTask(item, position), status: "verified", progress: true,
  }));
  const admission = decideAdmission({
    objective, subject, generation: objective.generation, evidence: [], attempts: prior, lastAdmittedWave: index,
    obligations: [], stopped: false, cancelled: false,
  }, [makeTask(tasks[index], index)]);
  requireCondition(admission.admitted.length === 1, admission.rejected[0]?.reason ?? "Batch admission blocked.");
}

// Check output is an excerpt. Accept only one complete, digest-matched JSON number.
export function measurement(result: ApprovedChecksResult): number {
  const [item] = result.checks;
  requireCondition(result.status === "pass" && result.checks.length === 1 && item.status === "pass" &&
    item.exitCode === 0 && item.stderrSha256 === sha256("") &&
    [item.outputExcerpt, item.outputExcerpt + "\n", item.outputExcerpt + "\r\n"].some(s => sha256(s) === item.stdoutSha256),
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

// Ignore commit hashes and log timestamps when recognizing a repeated failing check.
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

export function checkSummary(result: ApprovedChecksResult) {
  return {
    status: result.status, binding: result.bindingSha256,
    checks: result.checks.map(({ id, status, exitCode, stdoutSha256, stderrSha256 }) =>
      ({ id, status, exitCode, stdoutSha256, stderrSha256 })),
  };
}

export type Decision = {
  hypothesis: string;
  status: "rejected" | "blocked" | "verified";
  reason: string;
  tree?: string;
  commit?: string;
  failure?: string;
  score?: number;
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
