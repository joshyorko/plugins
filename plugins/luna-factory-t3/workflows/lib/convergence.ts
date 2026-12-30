import { isLiteralPath, objectId } from "./git.ts";

export type CriterionTruth = "true" | "false" | "unknown";
export type EvidenceReason =
  | "missing-proof" | "semantic-failure" | "infrastructure" | "authority"
  | "stale-subject" | "stale-generation" | "conflicting-evidence";
export type CriterionEvidence =
  | { readonly criterionId: string; readonly generation: number; readonly subject: string; readonly truth: "true"; readonly proof: string }
  | { readonly criterionId: string; readonly generation: number; readonly subject: string; readonly truth: "false"; readonly reason: "semantic-failure" | "infrastructure" | "authority" }
  | { readonly criterionId: string; readonly generation: number; readonly subject: string; readonly truth: "unknown"; readonly reason: Exclude<EvidenceReason, "semantic-failure"> };

export interface FrozenObjective {
  readonly id: string;
  readonly generation: number;
  readonly criterionIds: readonly string[];
  readonly authorizedWritePaths: readonly string[];
  readonly maxWaves: number;
  readonly maxRepairs: number;
}

export type AttemptStatus = "admitted" | "running" | "verified" | "failed" | "unknown" | "cancelled";
export type AttemptReason = "semantic-failure" | "infrastructure" | "authority" | "unknown";

export interface AttemptReceipt {
  readonly candidateId: string;
  readonly logicalKey: string;
  readonly criterionId: string;
  readonly generation: number;
  readonly subject: string;
  readonly wave: number;
  readonly attempt: number;
  readonly status: AttemptStatus;
  readonly progress: boolean;
  readonly reason?: AttemptReason;
  readonly replan?: boolean;
  readonly approach?: string;
  readonly writePaths: readonly string[];
}

export interface ConvergenceState {
  readonly objective: FrozenObjective;
  readonly generation: number;
  readonly subject: string;
  readonly evidence: readonly CriterionEvidence[];
  readonly attempts: readonly AttemptReceipt[];
  readonly obligations: readonly string[];
  readonly lastAdmittedWave: number;
  readonly stopped: boolean;
  readonly cancelled: boolean;
}

export interface CandidateTask {
  readonly candidateId: string;
  readonly logicalKey: string;
  readonly criterionId: string;
  readonly generation: number;
  readonly subject: string;
  readonly wave: number;
  readonly attempt: number;
  readonly mode: "initial" | "repair";
  readonly dependsOn: readonly string[];
  readonly necessary: boolean;
  readonly writePaths: readonly string[];
  readonly replan?: boolean;
  readonly diagnosis?: string;
  readonly approach?: string;
}

export type AdmissionReason =
  | "cancelled" | "stopped" | "invalid-context" | "invalid-identity" | "identity-conflict"
  | "stale-generation" | "stale-subject" | "unknown-criterion" | "criterion-already-proven"
  | "unnecessary" | "duplicate-work" | "duplicate-attempt" | "attempt-order"
  | "task-already-complete" | "task-cancelled" | "authority-blocked"
  | "dependency-unverified" | "dependency-failed" | "dependency-unknown" | "dependency-cancelled" | "dependency-stale"
  | "invalid-write-path" | "unauthorized-write-path" | "overlapping-write-paths"
  | "prior-wave-active" | "wave-order" | "wave-budget-exhausted" | "repair-budget-exhausted"
  | "plateau-diagnosis-required" | "plateau-approach-not-distinct" | "plateau-replan-exhausted";

export interface CandidateRejection {
  readonly candidateId: string;
  readonly attemptId: string;
  readonly reason: AdmissionReason;
}
export interface AdmissionDecision {
  readonly admitted: readonly CandidateTask[];
  readonly rejected: readonly CandidateRejection[];
}

export type Disposition =
  | "converged" | "in-progress" | "stopped" | "cancelled" | "semantic-failure"
  | "infrastructure-unknown" | "authority-blocked" | "exhausted" | "quiescent";
export type OutcomeReason =
  | "all-criteria-proven" | "work-in-flight" | "stop-requested" | "cancel-requested"
  | "semantic-failure" | "infrastructure-unknown" | "authority-missing"
  | "wave-budget-exhausted" | "repair-budget-exhausted" | "plateau-replan-exhausted"
  | "unresolved-obligations" | "missing-or-stale-proof" | "admission-blocked";

export interface CriterionStatus {
  readonly criterionId: string;
  readonly truth: CriterionTruth;
  readonly reason?: EvidenceReason;
}
export interface ConvergenceOutcome {
  readonly generation: number;
  readonly subject: string;
  readonly disposition: Disposition;
  readonly reason: OutcomeReason;
  readonly criteria: readonly CriterionStatus[];
  readonly remainingObligations: readonly string[];
  readonly blockers: readonly AdmissionReason[];
}

const isActive = (status: AttemptStatus) => status === "admitted" || status === "running";
const isFailed = (status: AttemptStatus) => status === "failed" || status === "unknown";
const pathsOverlap = (a: string, b: string) => a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
const hasOverlap = (left: readonly string[], right: readonly string[]) =>
  left.some((a) => right.some((b) => pathsOverlap(a, b)));
const workKey = (criterionId: string, logicalKey: string) => JSON.stringify([criterionId, logicalKey]);

export const candidateIdentity = (generation: number, candidateId: string) =>
  `${generation}:${candidateId.length}:${candidateId}`;
export const attemptIdentity = (generation: number, candidateId: string, attempt: number) =>
  `${candidateIdentity(generation, candidateId)}:${attempt}`;
export const isExactGitSubject = (subject: string) => objectId.test(subject);

interface AttemptIndex {
  readonly byCandidate: Map<string, AttemptReceipt[]>;
  readonly logicalOwners: Map<string, Set<string>>;
  readonly activePriorWave: boolean;
  readonly anyActive: boolean;
  readonly unknownPaths: string[];
  readonly unresolvedWriters: AttemptReceipt[];
}

function indexGenerationAttempts(state: ConvergenceState): AttemptIndex {
  const byCandidate = new Map<string, AttemptReceipt[]>();
  const logicalOwners = new Map<string, Set<string>>();
  const unknownPaths: string[] = [];
  const unresolvedWriters: AttemptReceipt[] = [];
  let activePriorWave = false;
  let anyActive = false;

  for (const item of state.attempts) {
    if (item.generation !== state.generation) continue;
    const list = byCandidate.get(item.candidateId);
    if (list) list.push(item);
    else byCandidate.set(item.candidateId, [item]);

    const key = workKey(item.criterionId, item.logicalKey);
    const owners = logicalOwners.get(key);
    if (owners) owners.add(item.candidateId);
    else logicalOwners.set(key, new Set([item.candidateId]));

    if (isActive(item.status)) {
      anyActive = true;
      if (item.wave <= state.lastAdmittedWave) activePriorWave = true;
    }
    if (item.status === "unknown") {
      unknownPaths.push(...item.writePaths);
      if (item.writePaths.length > 0) unresolvedWriters.push(item);
    }
  }
  for (const list of byCandidate.values()) list.sort((a, b) => b.attempt - a.attempt);
  return { byCandidate, logicalOwners, activePriorWave, anyActive, unknownPaths, unresolvedWriters };
}

function latestOf(index: AttemptIndex, candidateId: string): AttemptReceipt | undefined {
  const list = index.byCandidate.get(candidateId);
  if (!list || list.length === 0) return undefined;
  return list.length > 1 && list[0].attempt === list[1].attempt ? undefined : list[0];
}

function isValidContext(state: ConvergenceState): boolean {
  const { objective: o } = state;
  return o.id.trim().length > 0 && Number.isInteger(o.generation) && o.generation > 0 &&
    o.criterionIds.length > 0 && o.criterionIds.every((id) => id.trim().length > 0) &&
    new Set(o.criterionIds).size === o.criterionIds.length &&
    o.authorizedWritePaths.every(isLiteralPath) && state.generation === o.generation &&
    isExactGitSubject(state.subject) && Number.isInteger(state.lastAdmittedWave) && state.lastAdmittedWave >= 0 &&
    Number.isInteger(o.maxWaves) && o.maxWaves > 0 && Number.isInteger(o.maxRepairs) && o.maxRepairs >= 0;
}

function currentCriterion(state: ConvergenceState, criterionId: string): CriterionStatus {
  if (state.generation !== state.objective.generation) return { criterionId, truth: "unknown", reason: "stale-generation" };
  if (!isExactGitSubject(state.subject)) return { criterionId, truth: "unknown", reason: "stale-subject" };
  const matching = state.evidence.filter((e) => e.criterionId === criterionId && e.generation === state.generation && e.subject === state.subject);
  if (matching.length > 1) return { criterionId, truth: "unknown", reason: "conflicting-evidence" };
  const proof = matching[0];
  if (proof?.truth === "true") return proof.proof.trim() ? { criterionId, truth: "true" } : { criterionId, truth: "unknown", reason: "missing-proof" };
  if (proof) return { criterionId, truth: proof.truth, reason: proof.reason };
  return { criterionId, truth: "unknown", reason: state.evidence.some((e) => e.criterionId === criterionId) ? "stale-subject" : "missing-proof" };
}

function dependencyReason(index: AttemptIndex, subject: string, dependencyId: string): AdmissionReason | undefined {
  const latest = latestOf(index, dependencyId);
  if (!latest) return "dependency-unverified";
  if (latest.subject !== subject) return "dependency-stale";
  if (latest.status === "verified") return undefined;
  if (latest.status === "failed") return "dependency-failed";
  if (latest.status === "unknown") return "dependency-unknown";
  if (latest.status === "cancelled") return "dependency-cancelled";
  return "dependency-unverified";
}

function noProgressStreak(history: readonly AttemptReceipt[], task: CandidateTask): AttemptReceipt[] {
  const streak: AttemptReceipt[] = [];
  for (const item of history) {
    if (item.criterionId !== task.criterionId || item.logicalKey !== task.logicalKey) continue;
    if (!isFailed(item.status) || item.progress) break;
    streak.push(item);
  }
  return streak;
}

function rejectGrouped(
  candidates: readonly CandidateTask[],
  keyOf: (task: CandidateTask) => string,
  shouldReject: (indexes: readonly number[]) => boolean,
  reason: AdmissionReason,
  reject: (index: number, reason: AdmissionReason) => void,
): void {
  const groups = new Map<string, number[]>();
  candidates.forEach((task, index) => {
    const key = keyOf(task);
    const list = groups.get(key);
    if (list) list.push(index);
    else groups.set(key, [index]);
  });
  for (const indexes of groups.values()) {
    if (shouldReject(indexes)) indexes.forEach((index) => reject(index, reason));
  }
}

export function decideAdmission(state: ConvergenceState, candidates: readonly CandidateTask[]): AdmissionDecision {
  const reasons = new Map<number, AdmissionReason>();
  const reject = (index: number, reason: AdmissionReason) => { if (!reasons.has(index)) reasons.set(index, reason); };
  const contextValid = isValidContext(state);

  rejectGrouped(candidates, (t) => JSON.stringify([t.generation, t.criterionId, t.logicalKey]), (i) => i.length > 1, "duplicate-work", reject);
  rejectGrouped(candidates, (t) => JSON.stringify([t.generation, t.candidateId, t.attempt]), (i) => i.length > 1, "duplicate-attempt", reject);
  rejectGrouped(candidates, (t) => candidateIdentity(t.generation, t.candidateId),
    (i) => new Set(i.map((idx) => candidates[idx].logicalKey)).size > 1, "identity-conflict", reject);

  const index = indexGenerationAttempts(state);

  candidates.forEach((task, pos) => {
    if (state.cancelled) return reject(pos, "cancelled");
    if (state.stopped) return reject(pos, "stopped");
    if (!contextValid) return reject(pos, "invalid-context");
    if (reasons.has(pos)) return;
    if (!task.candidateId.trim() || !task.logicalKey.trim() || !Number.isInteger(task.attempt) || task.attempt < 1 ||
        !Number.isInteger(task.wave) || task.wave < 1) return reject(pos, "invalid-identity");
    if (task.generation !== state.generation) return reject(pos, "stale-generation");
    if (task.subject !== state.subject || !isExactGitSubject(task.subject)) return reject(pos, "stale-subject");
    if (!state.objective.criterionIds.includes(task.criterionId)) return reject(pos, "unknown-criterion");
    const criterion = currentCriterion(state, task.criterionId);
    if (criterion.truth === "true") return reject(pos, "criterion-already-proven");
    if (criterion.reason === "authority") return reject(pos, "authority-blocked");
    if (!task.necessary) return reject(pos, "unnecessary");
    if (index.activePriorWave) return reject(pos, "prior-wave-active");
    if (task.wave > state.objective.maxWaves) return reject(pos, "wave-budget-exhausted");
    if (task.wave !== state.lastAdmittedWave + 1) return reject(pos, "wave-order");
    if (task.attempt > state.objective.maxRepairs + 1) return reject(pos, "repair-budget-exhausted");

    const history = index.byCandidate.get(task.candidateId) ?? [];
    if (history.some((a) => a.criterionId !== task.criterionId || a.logicalKey !== task.logicalKey)) return reject(pos, "identity-conflict");
    const owners = index.logicalOwners.get(workKey(task.criterionId, task.logicalKey));
    if (owners && [...owners].some((id) => id !== task.candidateId)) return reject(pos, "duplicate-work");

    const latest = latestOf(index, task.candidateId);
    if (!latest) {
      if (task.mode !== "initial" || task.attempt !== 1) return reject(pos, "attempt-order");
    } else {
      if (latest.status === "verified") return reject(pos, "task-already-complete");
      if (latest.status === "cancelled") return reject(pos, "task-cancelled");
      if (latest.reason === "authority") return reject(pos, "authority-blocked");
      if (!isFailed(latest.status)) return reject(pos, "duplicate-work");
      if (task.mode !== "repair" || task.attempt !== latest.attempt + 1) return reject(pos, "attempt-order");
    }
    if (history.some((a) => a.attempt === task.attempt)) return reject(pos, "duplicate-attempt");
    if (task.attempt > 1 && history.filter((a) => isFailed(a.status)).length > state.objective.maxRepairs) {
      return reject(pos, "repair-budget-exhausted");
    }

    const streak = noProgressStreak(history, task);
    if (streak.length >= 2) {
      if (streak.some((a) => a.replan)) return reject(pos, "plateau-replan-exhausted");
      if (!task.replan || !task.diagnosis?.trim() || !task.approach?.trim()) return reject(pos, "plateau-diagnosis-required");
      if (task.approach === streak[0].approach) return reject(pos, "plateau-approach-not-distinct");
    }

    for (const dep of task.dependsOn) {
      const reason = dependencyReason(index, state.subject, dep);
      if (reason) return reject(pos, reason);
    }
    for (let i = 0; i < task.writePaths.length; i += 1) {
      const path = task.writePaths[i];
      if (!isLiteralPath(path)) return reject(pos, "invalid-write-path");
      if (!state.objective.authorizedWritePaths.includes(path)) return reject(pos, "unauthorized-write-path");
      if (task.writePaths.slice(0, i).some((other) => pathsOverlap(other, path))) return reject(pos, "overlapping-write-paths");
    }
    if (hasOverlap(task.writePaths, index.unknownPaths)) return reject(pos, "overlapping-write-paths");
  });

  const eligible = candidates.map((task, pos) => ({ task, pos })).filter(({ pos }) => !reasons.has(pos));
  for (let i = 0; i < eligible.length; i += 1) {
    for (let j = i + 1; j < eligible.length; j += 1) {
      if (hasOverlap(eligible[i].task.writePaths, eligible[j].task.writePaths)) {
        reject(eligible[i].pos, "overlapping-write-paths");
        reject(eligible[j].pos, "overlapping-write-paths");
      }
    }
  }

  return {
    admitted: candidates.filter((_, pos) => !reasons.has(pos)),
    rejected: candidates.flatMap((task, pos) => {
      const reason = reasons.get(pos);
      return reason ? [{ candidateId: task.candidateId, attemptId: attemptIdentity(task.generation, task.candidateId, task.attempt), reason }] : [];
    }),
  };
}

export function decideOutcome(state: ConvergenceState, admission?: AdmissionDecision): ConvergenceOutcome {
  const criteria = state.objective.criterionIds.map((id) => currentCriterion(state, id));
  const objectiveValid = isValidContext(state);
  const index = indexGenerationAttempts(state);
  const latestFailed = [...index.byCandidate.keys()]
    .map((id) => latestOf(index, id))
    .filter((a): a is AttemptReceipt => !!a && isFailed(a.status));
  const remainingObligations = [...new Set([
    ...criteria.filter((c) => c.truth !== "true").map((c) => c.criterionId),
    ...state.obligations.filter((o) => o.trim().length > 0),
    ...index.unresolvedWriters.map((a) => "writer-cessation:" + attemptIdentity(a.generation, a.candidateId, a.attempt)),
    ...(!objectiveValid ? ["objective-contract"] : []),
  ])];
  const blockers = [...new Set((admission?.rejected ?? []).map((r) => r.reason))];
  const out = (disposition: Disposition, reason: OutcomeReason): ConvergenceOutcome =>
    ({ generation: state.generation, subject: state.subject, disposition, reason, criteria, remainingObligations, blockers });

  if (state.cancelled) return out("cancelled", "cancel-requested");
  if (state.stopped) return out("stopped", "stop-requested");
  if (objectiveValid && criteria.every((c) => c.truth === "true") && remainingObligations.length === 0 && !index.anyActive) {
    return out("converged", "all-criteria-proven");
  }
  if (index.anyActive || (admission?.admitted.length ?? 0) > 0) return out("in-progress", "work-in-flight");

  if (criteria.some((c) => c.reason === "authority") || latestFailed.some((a) => a.reason === "authority") ||
      blockers.includes("authority-blocked") || blockers.includes("unauthorized-write-path")) {
    return out("authority-blocked", "authority-missing");
  }
  const exhausted = blockers.find((r) => r === "wave-budget-exhausted" || r === "repair-budget-exhausted" || r === "plateau-replan-exhausted");
  if (state.lastAdmittedWave >= state.objective.maxWaves || exhausted) {
    return out("exhausted", exhausted ?? "wave-budget-exhausted");
  }
  if (latestFailed.some((a) => a.attempt > state.objective.maxRepairs)) return out("exhausted", "repair-budget-exhausted");
  if (criteria.some((c) => c.reason === "semantic-failure") || latestFailed.some((a) => a.reason === "semantic-failure")) {
    return out("semantic-failure", "semantic-failure");
  }
  if (index.unresolvedWriters.length > 0 || criteria.some((c) => c.reason === "infrastructure" || c.reason === "conflicting-evidence") ||
      latestFailed.some((a) => a.reason === "infrastructure" || a.reason === "unknown" || a.status === "unknown")) {
    return out("infrastructure-unknown", "infrastructure-unknown");
  }
  if (remainingObligations.some((o) => state.obligations.includes(o))) return out("quiescent", "unresolved-obligations");
  return out("quiescent", blockers.length ? "admission-blocked" : "missing-or-stale-proof");
}
