export type CriterionTruth = "true" | "false" | "unknown";

export type EvidenceReason =
  | "missing-proof"
  | "semantic-failure"
  | "infrastructure"
  | "authority"
  | "stale-subject"
  | "stale-generation"
  | "conflicting-evidence";

export type CriterionEvidence =
  | {
      readonly criterionId: string;
      readonly generation: number;
      readonly subject: string;
      readonly truth: "true";
      readonly proof: string;
    }
  | {
      readonly criterionId: string;
      readonly generation: number;
      readonly subject: string;
      readonly truth: "false";
      readonly reason: "semantic-failure" | "infrastructure" | "authority";
    }
  | {
      readonly criterionId: string;
      readonly generation: number;
      readonly subject: string;
      readonly truth: "unknown";
      readonly reason:
        | "missing-proof"
        | "infrastructure"
        | "authority"
        | "stale-subject"
        | "stale-generation"
        | "conflicting-evidence";
    };

export interface FrozenObjective {
  readonly id: string;
  readonly generation: number;
  readonly criterionIds: readonly string[];
  readonly authorizedWritePaths: readonly string[];
  readonly maxWaves: number;
  readonly maxRepairs: number;
}

export type AttemptStatus =
  | "admitted"
  | "running"
  | "verified"
  | "failed"
  | "unknown"
  | "cancelled";

export type AttemptReason =
  | "semantic-failure"
  | "infrastructure"
  | "authority"
  | "unknown";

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
  | "cancelled"
  | "stopped"
  | "invalid-context"
  | "invalid-identity"
  | "identity-conflict"
  | "stale-generation"
  | "stale-subject"
  | "unknown-criterion"
  | "criterion-already-proven"
  | "unnecessary"
  | "duplicate-work"
  | "duplicate-attempt"
  | "attempt-order"
  | "task-already-complete"
  | "task-cancelled"
  | "authority-blocked"
  | "dependency-unverified"
  | "dependency-failed"
  | "dependency-unknown"
  | "dependency-cancelled"
  | "dependency-stale"
  | "invalid-write-path"
  | "unauthorized-write-path"
  | "overlapping-write-paths"
  | "prior-wave-active"
  | "wave-order"
  | "wave-budget-exhausted"
  | "repair-budget-exhausted"
  | "plateau-diagnosis-required"
  | "plateau-approach-not-distinct"
  | "plateau-replan-exhausted";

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
  | "converged"
  | "in-progress"
  | "stopped"
  | "cancelled"
  | "semantic-failure"
  | "infrastructure-unknown"
  | "authority-blocked"
  | "exhausted"
  | "quiescent";

export type OutcomeReason =
  | "all-criteria-proven"
  | "work-in-flight"
  | "stop-requested"
  | "cancel-requested"
  | "semantic-failure"
  | "infrastructure-unknown"
  | "authority-missing"
  | "wave-budget-exhausted"
  | "repair-budget-exhausted"
  | "plateau-replan-exhausted"
  | "unresolved-obligations"
  | "missing-or-stale-proof"
  | "admission-blocked";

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

const activeStatuses: readonly AttemptStatus[] = ["admitted", "running"];
const failedStatuses: readonly AttemptStatus[] = ["failed", "unknown"];

export function candidateIdentity(generation: number, candidateId: string): string {
  return String(generation) + ":" + candidateId.length + ":" + candidateId;
}

export function attemptIdentity(generation: number, candidateId: string, attempt: number): string {
  return candidateIdentity(generation, candidateId) + ":" + String(attempt);
}

export function isExactGitSubject(subject: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(subject);
}

function isLiteralRepositoryPath(path: string): boolean {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("*") ||
    path.includes("?") ||
    path.includes("[") ||
    path.includes("]") ||
    /[\u0000-\u001f\u007f]/.test(path)
  ) {
    return false;
  }
  return path.split("/").every(
    (part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git",
  );
}

function isValidContext(state: ConvergenceState): boolean {
  const objective = state.objective;
  return (
    objective.id.trim().length > 0 &&
    Number.isInteger(objective.generation) &&
    objective.generation > 0 &&
    objective.criterionIds.length > 0 &&
    objective.criterionIds.every((id) => id.trim().length > 0) &&
    new Set(objective.criterionIds).size === objective.criterionIds.length &&
    objective.authorizedWritePaths.every(isLiteralRepositoryPath) &&
    state.generation === objective.generation &&
    isExactGitSubject(state.subject) &&
    Number.isInteger(state.lastAdmittedWave) &&
    state.lastAdmittedWave >= 0 &&
    Number.isInteger(objective.maxWaves) &&
    objective.maxWaves > 0 &&
    Number.isInteger(objective.maxRepairs) &&
    objective.maxRepairs >= 0
  );
}

function pathsOverlap(left: string, right: string): boolean {
  return left === right || left.startsWith(right + "/") || right.startsWith(left + "/");
}

function tupleKey(parts: readonly (string | number)[]): string {
  return JSON.stringify(parts);
}

function latestAttempt(
  attempts: readonly AttemptReceipt[],
  generation: number,
  candidateId: string,
): AttemptReceipt | undefined {
  const matching = attempts
    .filter((attempt) => attempt.generation === generation && attempt.candidateId === candidateId)
    .slice()
    .sort((left, right) => right.attempt - left.attempt);
  if (matching.length > 1 && matching[0].attempt === matching[1].attempt) return undefined;
  return matching[0];
}

function currentCriterion(state: ConvergenceState, criterionId: string): CriterionStatus {
  if (state.generation !== state.objective.generation) {
    return { criterionId, truth: "unknown", reason: "stale-generation" };
  }
  if (!isExactGitSubject(state.subject)) {
    return { criterionId, truth: "unknown", reason: "stale-subject" };
  }
  const matching = state.evidence.filter(
    (item) =>
      item.criterionId === criterionId &&
      item.generation === state.generation &&
      item.subject === state.subject,
  );
  if (matching.length > 1) {
    return { criterionId, truth: "unknown", reason: "conflicting-evidence" };
  }
  const proof = matching[0];
  if (proof?.truth === "true") {
    return proof.proof.trim()
      ? { criterionId, truth: "true" }
      : { criterionId, truth: "unknown", reason: "missing-proof" };
  }
  if (proof) return { criterionId, truth: proof.truth, reason: proof.reason };
  const stale = state.evidence.some((item) => item.criterionId === criterionId);
  return {
    criterionId,
    truth: "unknown",
    reason: stale ? "stale-subject" : "missing-proof",
  };
}

function noProgressStreak(
  attempts: readonly AttemptReceipt[],
  task: CandidateTask,
): readonly AttemptReceipt[] {
  const matching = attempts
    .filter(
      (item) =>
        item.generation === task.generation &&
        item.candidateId === task.candidateId &&
        item.criterionId === task.criterionId &&
        item.logicalKey === task.logicalKey,
    )
    .slice()
    .sort((left, right) => right.attempt - left.attempt);
  const streak: AttemptReceipt[] = [];
  for (const item of matching) {
    if (!failedStatuses.includes(item.status) || item.progress) break;
    streak.push(item);
  }
  return streak;
}

function dependencyReason(state: ConvergenceState, dependencyId: string): AdmissionReason | undefined {
  const attempts = state.attempts.filter(
    (attempt) => attempt.generation === state.generation && attempt.candidateId === dependencyId,
  );
  if (!attempts.length) return "dependency-unverified";
  const latest = latestAttempt(state.attempts, state.generation, dependencyId);
  if (!latest) return "dependency-unverified";
  if (latest.subject !== state.subject) return "dependency-stale";
  if (latest.status === "verified") return undefined;
  if (latest.status === "failed") return "dependency-failed";
  if (latest.status === "unknown") return "dependency-unknown";
  if (latest.status === "cancelled") return "dependency-cancelled";
  return "dependency-unverified";
}

export function decideAdmission(
  state: ConvergenceState,
  candidates: readonly CandidateTask[],
): AdmissionDecision {
  const reasons = new Map<number, AdmissionReason>();
  const rejected: CandidateRejection[] = [];
  const reject = (index: number, reason: AdmissionReason) => {
    if (!reasons.has(index)) reasons.set(index, reason);
  };

  const contextValid = isValidContext(state);

  const duplicateGroups = new Map<string, number[]>();
  const identityGroups = new Map<string, number[]>();
  candidates.forEach((task, index) => {
    const logicalKey = tupleKey([task.generation, task.criterionId, task.logicalKey]);
    const identityKey = tupleKey([task.generation, task.candidateId, task.attempt]);
    duplicateGroups.set(logicalKey, [...(duplicateGroups.get(logicalKey) ?? []), index]);
    identityGroups.set(identityKey, [...(identityGroups.get(identityKey) ?? []), index]);
  });
  for (const indexes of duplicateGroups.values()) {
    if (indexes.length > 1) indexes.forEach((index) => reject(index, "duplicate-work"));
  }
  for (const indexes of identityGroups.values()) {
    if (indexes.length > 1) indexes.forEach((index) => reject(index, "duplicate-attempt"));
  }

  const sameCandidateGroups = new Map<string, number[]>();
  candidates.forEach((task, index) => {
    const identityKey = candidateIdentity(task.generation, task.candidateId);
    sameCandidateGroups.set(identityKey, [...(sameCandidateGroups.get(identityKey) ?? []), index]);
  });
  for (const indexes of sameCandidateGroups.values()) {
    const logicalKeys = new Set(indexes.map((index) => candidates[index].logicalKey));
    if (logicalKeys.size > 1) indexes.forEach((index) => reject(index, "identity-conflict"));
  }

  const activePriorWave = state.attempts.some(
    (attempt) =>
      attempt.generation === state.generation &&
      activeStatuses.includes(attempt.status) &&
      attempt.wave <= state.lastAdmittedWave,
  );
  const unknownPriorWritePaths = state.attempts
    .filter((attempt) => attempt.generation === state.generation && attempt.status === "unknown")
    .flatMap((attempt) => attempt.writePaths);

  candidates.forEach((task, index) => {
    if (state.cancelled) return reject(index, "cancelled");
    if (state.stopped) return reject(index, "stopped");
    if (!contextValid) return reject(index, "invalid-context");
    if (reasons.has(index)) return;
    if (
      !task.candidateId.trim() ||
      !task.logicalKey.trim() ||
      !Number.isInteger(task.attempt) ||
      task.attempt < 1 ||
      !Number.isInteger(task.wave) ||
      task.wave < 1
    ) return reject(index, "invalid-identity");
    if (task.generation !== state.generation) return reject(index, "stale-generation");
    if (task.subject !== state.subject || !isExactGitSubject(task.subject)) {
      return reject(index, "stale-subject");
    }
    if (!state.objective.criterionIds.includes(task.criterionId)) {
      return reject(index, "unknown-criterion");
    }
    const criterion = currentCriterion(state, task.criterionId);
    if (criterion.truth === "true") {
      return reject(index, "criterion-already-proven");
    }
    if (criterion.reason === "authority") return reject(index, "authority-blocked");
    if (!task.necessary) return reject(index, "unnecessary");
    if (activePriorWave) return reject(index, "prior-wave-active");
    if (task.wave > state.objective.maxWaves) return reject(index, "wave-budget-exhausted");
    if (task.wave !== state.lastAdmittedWave + 1) return reject(index, "wave-order");
    if (task.attempt > state.objective.maxRepairs + 1) {
      return reject(index, "repair-budget-exhausted");
    }

    const history = state.attempts.filter(
      (attempt) =>
        attempt.generation === task.generation &&
        attempt.candidateId === task.candidateId,
    );
    if (
      history.some(
        (attempt) =>
          attempt.criterionId !== task.criterionId ||
          attempt.logicalKey !== task.logicalKey,
      )
    ) return reject(index, "identity-conflict");

    const sameWork = state.attempts.some(
      (attempt) =>
        attempt.generation === task.generation &&
        attempt.criterionId === task.criterionId &&
        attempt.logicalKey === task.logicalKey &&
        attempt.candidateId !== task.candidateId,
    );
    if (sameWork) return reject(index, "duplicate-work");

    const latest = latestAttempt(state.attempts, task.generation, task.candidateId);
    if (!latest) {
      if (task.mode !== "initial" || task.attempt !== 1) return reject(index, "attempt-order");
    } else {
      if (latest.status === "verified") return reject(index, "task-already-complete");
      if (latest.status === "cancelled") return reject(index, "task-cancelled");
      if (latest.reason === "authority") return reject(index, "authority-blocked");
      if (!failedStatuses.includes(latest.status)) return reject(index, "duplicate-work");
      if (task.mode !== "repair" || task.attempt !== latest.attempt + 1) {
        return reject(index, "attempt-order");
      }
    }

    const previousAttempts = state.attempts.filter(
      (attempt) =>
        attempt.generation === task.generation &&
        attempt.candidateId === task.candidateId,
    );
    if (previousAttempts.some((attempt) => attempt.attempt === task.attempt)) {
      return reject(index, "duplicate-attempt");
    }
    if (
      task.attempt > 1 &&
      previousAttempts.filter((attempt) => failedStatuses.includes(attempt.status)).length >
        state.objective.maxRepairs
    ) return reject(index, "repair-budget-exhausted");

    const streak = noProgressStreak(state.attempts, task);
    if (streak.length >= 2) {
      if (streak.some((attempt) => attempt.replan)) {
        return reject(index, "plateau-replan-exhausted");
      }
      if (!task.replan || !task.diagnosis?.trim() || !task.approach?.trim()) {
        return reject(index, "plateau-diagnosis-required");
      }
      if (task.approach === streak[0].approach) {
        return reject(index, "plateau-approach-not-distinct");
      }
    }

    for (const dependencyId of task.dependsOn) {
      const reason = dependencyReason(state, dependencyId);
      if (reason) return reject(index, reason);
    }

    for (let pathIndex = 0; pathIndex < task.writePaths.length; pathIndex += 1) {
      const path = task.writePaths[pathIndex];
      if (!isLiteralRepositoryPath(path)) return reject(index, "invalid-write-path");
      if (!state.objective.authorizedWritePaths.includes(path)) {
        return reject(index, "unauthorized-write-path");
      }
      if (task.writePaths.slice(0, pathIndex).some((other) => pathsOverlap(other, path))) {
        return reject(index, "overlapping-write-paths");
      }
    }
    if (
      task.writePaths.some((path) =>
        unknownPriorWritePaths.some((priorPath) => pathsOverlap(priorPath, path)),
      )
    ) return reject(index, "overlapping-write-paths");
  });

  const eligible = candidates
    .map((task, index) => ({ task, index }))
    .filter(({ index }) => !reasons.has(index));
  for (let left = 0; left < eligible.length; left += 1) {
    for (let right = left + 1; right < eligible.length; right += 1) {
      const leftTask = eligible[left].task;
      const rightTask = eligible[right].task;
      const overlap = leftTask.writePaths.some((leftPath) =>
        rightTask.writePaths.some((rightPath) => pathsOverlap(leftPath, rightPath)),
      );
      if (overlap) {
        reject(eligible[left].index, "overlapping-write-paths");
        reject(eligible[right].index, "overlapping-write-paths");
      }
    }
  }

  candidates.forEach((task, index) => {
    const reason = reasons.get(index);
    if (reason) {
      rejected.push({
        candidateId: task.candidateId,
        attemptId: attemptIdentity(task.generation, task.candidateId, task.attempt),
        reason,
      });
    }
  });
  return {
    admitted: candidates.filter((_, index) => !reasons.has(index)),
    rejected,
  };
}

function latestFailedAttempts(state: ConvergenceState): readonly AttemptReceipt[] {
  const ids = new Set(
    state.attempts
      .filter((attempt) => attempt.generation === state.generation)
      .map((attempt) => attempt.candidateId),
  );
  return [...ids]
    .map((candidateId) => latestAttempt(state.attempts, state.generation, candidateId))
    .filter(
      (attempt): attempt is AttemptReceipt =>
        !!attempt && failedStatuses.includes(attempt.status),
    );
}

export function decideOutcome(
  state: ConvergenceState,
  admission?: AdmissionDecision,
): ConvergenceOutcome {
  const criteria = state.objective.criterionIds.map((id) => currentCriterion(state, id));
  const objectiveValid = isValidContext(state);
  const unresolvedWriters = state.attempts.filter(
    (attempt) =>
      attempt.generation === state.generation &&
      attempt.status === "unknown" &&
      attempt.writePaths.length > 0,
  );
  const remainingObligations = [
    ...new Set([
      ...criteria.filter((item) => item.truth !== "true").map((item) => item.criterionId),
      ...state.obligations.filter((item) => item.trim().length > 0),
      ...unresolvedWriters.map(
        (attempt) =>
          "writer-cessation:" + attemptIdentity(attempt.generation, attempt.candidateId, attempt.attempt),
      ),
      ...(!objectiveValid ? ["objective-contract"] : []),
    ]),
  ];
  const blockers = [...new Set((admission?.rejected ?? []).map((item) => item.reason))];
  const active = state.attempts.some(
    (attempt) =>
      attempt.generation === state.generation && activeStatuses.includes(attempt.status),
  );
  const result = (
    disposition: Disposition,
    reason: OutcomeReason,
  ): ConvergenceOutcome => ({
    generation: state.generation,
    subject: state.subject,
    disposition,
    reason,
    criteria,
    remainingObligations,
    blockers,
  });

  if (state.cancelled) return result("cancelled", "cancel-requested");
  if (state.stopped) return result("stopped", "stop-requested");
  if (
    objectiveValid &&
    criteria.every((item) => item.truth === "true") &&
    remainingObligations.length === 0 &&
    !active
  ) return result("converged", "all-criteria-proven");
  if (active || (admission?.admitted.length ?? 0) > 0) {
    return result("in-progress", "work-in-flight");
  }

  const authorityFailure =
    criteria.some((item) => item.reason === "authority") ||
    latestFailedAttempts(state).some((attempt) => attempt.reason === "authority") ||
    blockers.includes("authority-blocked") ||
    blockers.includes("unauthorized-write-path");
  if (authorityFailure) return result("authority-blocked", "authority-missing");

  const exhaustedReason = blockers.find((reason) =>
    [
      "wave-budget-exhausted",
      "repair-budget-exhausted",
      "plateau-replan-exhausted",
    ].includes(reason),
  );
  if (state.lastAdmittedWave >= state.objective.maxWaves || exhaustedReason) {
    const reason: OutcomeReason =
      exhaustedReason === "repair-budget-exhausted"
        ? "repair-budget-exhausted"
        : exhaustedReason === "plateau-replan-exhausted"
          ? "plateau-replan-exhausted"
          : "wave-budget-exhausted";
    return result("exhausted", reason);
  }
  if (
    latestFailedAttempts(state).some((attempt) => attempt.attempt > state.objective.maxRepairs)
  ) return result("exhausted", "repair-budget-exhausted");

  const semanticFailure =
    criteria.some((item) => item.reason === "semantic-failure") ||
    latestFailedAttempts(state).some((attempt) => attempt.reason === "semantic-failure");
  if (semanticFailure) return result("semantic-failure", "semantic-failure");

  const infrastructureUnknown =
    unresolvedWriters.length > 0 ||
    criteria.some((item) => item.reason === "infrastructure" || item.reason === "conflicting-evidence") ||
    latestFailedAttempts(state).some(
      (attempt) =>
        attempt.reason === "infrastructure" ||
        attempt.reason === "unknown" ||
        attempt.status === "unknown",
    );
  if (infrastructureUnknown) return result("infrastructure-unknown", "infrastructure-unknown");

  if (remainingObligations.some((item) => state.obligations.includes(item))) {
    return result("quiescent", "unresolved-obligations");
  }
  return result(
    "quiescent",
    blockers.length ? "admission-blocked" : "missing-or-stale-proof",
  );
}
