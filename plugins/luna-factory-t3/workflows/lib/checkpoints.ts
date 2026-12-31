import { defaultInstruction, validatePlan, type Approach } from "./engine.ts";
import { gitLine, objectId, requireCondition, sha256, stableJson } from "./git.ts";
import { revalidateSubject, verifyBatch } from "./repository.ts";

export const boundaryStop = "Stopped at a received batch. Inspect the checkpoint and retry from the first affected batch.";
export type Continuation = { round: number; digest: string; plan: Approach; commits: readonly string[]; received: number };

// A receiver proves scope, not that a producer supplied every field. An
// unclassified dependency failure invalidates all its direct producers.
export function repairBoundary(plan: Approach, index: number, missing?: readonly string[]) {
  const declared = plan.tasks[index].dependsOn;
  const affected = missing ?? declared;
  requireCondition(Array.isArray(affected) && new Set(affected).size === affected.length &&
    affected.every(id => declared.includes(id)), "Unknown or repeated missing prerequisite.");
  return 1 + Math.min(index, ...affected.map(id => plan.tasks.findIndex(task => task.id === id)));
}

// Only a fixed, single feature plan can continue. Changing global instructions,
// routing or evidence policy means a clean build under the existing retry rules.
function scope({ input, strategy }: any) {
  const { generation, ...requirements } = input;
  const { retryOf, retryFrom, maxRounds, maxAgentSteps, ...policy } = strategy;
  return stableJson({ requirements, policy });
}

export function sealedRound(saved: any, receipt: string, round: any) {
  return round.batches ? typeof saved?.stop === "boolean" && saved.digest === sha256(receipt) : typeof saved === "boolean";
}

export async function continuation(old: any, next: any, frozen: any, saved: Map<unknown, any>,
  round: any, receipt: string): Promise<Continuation | undefined> {
  const correction = next.strategy.retryFrom;
  if (round.batches?.stalledAt !== undefined) {
    requireCondition(correction && correction.batch < round.batches.stalledAt,
      "No progress. Only an earlier repair boundary can be considered.");
  }
  if (old.strategy.mode !== "feature" || old.strategy.candidates !== 1 || next.strategy.directFirst ||
      scope(old) !== scope(next) || round.decisions.length !== 1 || round.previous !== frozen.base) return;
  const decision = round.decisions[0], key = "r" + round.round;
  const writer = (n: number) => key + "-1-batch-" + n;
  const blocked = decision.status === "blocked";
  if (!blocked && (!correction || saved.get(key + "-1-check")?.value?.status !== "false")) return;
  const planStep = saved.get(key + "-plan");
  let plan: Approach;
  let commits: string[];
  let reused = 0;
  if (round.batches) {
    requireCondition(frozen.checkpoints === true, "Unrecognized checkpoint.");
    ({ plan, commits, reused } = round.batches);
  } else {
    // Pre-upgrade projections may contain a clipped string instead of a plan.
    // Never extrapolate a task or recover a path from a writer's prose.
    if (frozen.checkpoints || planStep?.approaches?.length !== 1) return;
    const prior = planStep.approaches[0];
    plan = { hypothesis: prior.hypothesis, tasks: prior.tasks.map((t: any) => ({ instruction: defaultInstruction, ...t })) };
    commits = [];
    for (let i = 1; i <= plan.tasks.length; i++) {
      const result = saved.get(writer(i) + "-receive");
      if (result?.outcome !== "done") break;
      commits.push(result.value);
    }
    if (!commits.length || (blocked && commits.length === plan.tasks.length)) return;
  }
  const objective = { id: old.input.logicalKey, generation: frozen.generation, authorizedWritePaths: frozen.paths,
    criterionIds: old.input.acceptance.map((item: any) => item.id), maxWaves: 8, maxRepairs: 0 };
  validatePlan(objective, [plan], 1);
  const count = commits.length, size = plan.tasks.length;
  const stopped = saved.get(writer(count) + "-stop") === true;
  const start = correction ? correction.batch - 1 : count;
  if (stopped && !correction) return;
  requireCondition(plan.hypothesis === decision.hypothesis && size > 1 && count > 0 && count <= size &&
    Number.isSafeInteger(reused) && reused >= 0 && reused < size && reused <= count &&
    Array.isArray(commits) && commits.every(c => objectId.test(c)) &&
    Number.isSafeInteger(start) && start >= 0 && start < size && start <= count, "Invalid checkpoint boundary.");
  const expected = planStep ? [key + "-plan"] : [];
  requireCondition(planStep ? !reused : (round.resumed?.runId === old.strategy.retryOf &&
    round.resumed?.reused === reused && (reused > 0 || old.strategy.retryFrom)), "Missing prior planner or reuse record.");
  for (let i = 0; i < count; i++) {
    const name = writer(i + 1), inherited = i < reused;
    const result = saved.get(name + (inherited ? "-reuse" : "-receive"));
    if (!inherited) expected.push(name);
    requireCondition(result?.outcome === "done" && result.value === commits[i] &&
      (inherited ? !saved.has(name) && !saved.has(name + "-receive")
        : !saved.has(name + "-reuse") && ["prepared", "proposed"].includes(saved.get(name)?.status)),
      "Incomplete received batch.");
    if (round.batches && !inherited) requireCondition(saved.get(name + "-stop") === (stopped && i + 1 === count),
      "Missing or contradictory stop decision.");
  }
  if (stopped) {
    requireCondition(blocked && round.batches && decision.reason === boundaryStop, "Unexpected stop.");
  } else if (blocked) {
    const name = writer(count + 1);
    const failure = saved.get(name);
    requireCondition(count < size && failure?.status === "blocked" && !saved.has(name + "-receive"),
      "Missing explicit writer block.");
    const boundary = repairBoundary(plan, count, round.batches ? failure.missingDependencies : undefined);
    requireCondition((!round.batches || round.batches.repairFrom === boundary) && start < boundary,
      "A prerequisite must be repaired first.");
    expected.push(name);
  } else {
    const proof = saved.get(key + "-1-proof");
    const pin = "refs/luna-factory/progress/" + round.runId + "/" + key + "-1-verify";
    requireCondition(count === size && proof?.outcome === "done" && proof.value?.status === "pass" &&
      proof.value.commit === decision.commit && proof.value.tree === decision.tree &&
      await gitLine(frozen.project, ["rev-parse", "--verify", pin]) === decision.commit &&
      await gitLine(frozen.project, ["rev-parse", "--verify", commits[count - 1] + "^{tree}"]) === decision.tree,
      "Incomplete checked plan.");
    await revalidateSubject(frozen, proof.value, old.input.predicates ?? []);
  }
  requireCondition(stableJson(expected) === stableJson(round.charges.map((c: any) => c.step)), "Batch charges changed.");
  for (let i = 0; i < start; i++) {
    await verifyBatch(frozen, commits[i-1] ?? frozen.base, commits[i], plan.tasks[i].paths, round.runId, writer(i + 1));
  }
  return { round: round.round, digest: sha256(receipt), received: count, plan, commits: commits.slice(0, start) };
}
