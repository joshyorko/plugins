import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { gitLine, runIdPattern, sha256, stableJson } from "./git.ts";
import { matchesChecks } from "./checks.ts";
import { checkFailure, completeOutput } from "./engine.ts";
import { capacityFailure } from "./packet.ts";
import { revalidateSubject } from "./repository.ts";
import { boundaryStop, continuation, sealedRound, type Continuation } from "./checkpoints.ts";

type Source = { project: string; authority: string; base: string; sourceRef: string; generation: number;
  paths: readonly string[]; checkpoints?: boolean };

export const hostDatabase = () => join(process.env.T3CODE_HOME || join(homedir(), ".t3"), "userdata", "statev2.sqlite");

// A fresh T3 writer thread is scoped to one workflow turn. A later message
// can start another turn in the same checkout without creating a workflow step.
function assignedTurn(db: DatabaseSync, step: { thread_id: unknown; turn_id: unknown }) {
  if (typeof step.thread_id !== "string" || typeof step.turn_id !== "string") return false;
  const turns = db.prepare(`SELECT DISTINCT run_id FROM orchestration_v2_projection_turn_items
    WHERE thread_id=? AND type='user_message' LIMIT 2`).all(step.thread_id);
  return turns.length === 1 && turns[0].run_id === step.turn_id;
}

export async function writerCheckout(project: string, run: string, name: string, database = hostDatabase(), fence = false) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const row = db.prepare(`SELECT json_extract(t.payload_json,'$.worktreePath') AS path, s.thread_id, s.turn_id
      FROM workflow_steps s JOIN orchestration_v2_projection_threads t ON s.thread_id=t.thread_id
      JOIN projection_projects p ON t.project_id=p.project_id
      WHERE s.run_id=? AND s.name=? AND s.kind='agent' AND s.status='completed'
        AND json_extract(s.result_json,'$.status')='prepared' AND p.workspace_root=?`).get(run, name, project);
    if (typeof row?.path !== "string") throw Error("No completed writer checkout for this step.");
    if (fence && !assignedTurn(db, row)) throw Error("Writer checkout is not bound to a single workflow turn.");
    return row.path;
  } finally {
    db.close();
  }
}

export type Owner = { runId: string; authority: string };

// The snapshot can go stale before T3 commits the update. Compare both owner fields again.
export function claim(prior: Owner | undefined, next: Owner, replace: Owner | null, retryOf?: string) {
  if (!prior) return retryOf ? undefined : next;
  if (!replace || prior.runId !== replace.runId || prior.authority !== replace.authority) return prior;
  return (retryOf ? retryOf === prior.runId : prior.authority === next.authority) ? next : prior;
}

function contract({ input, strategy }: any) {
  const { objective, route, generation, ...gates } = input;
  return stableJson({ gates, mode: strategy.mode, metric: strategy.metric, regression: strategy.regression });
}

export async function failedGeneration(db: DatabaseSync, source: Source, key: string, owner: Owner, next: any):
  Promise<(Owner & { continuation?: Continuation }) | null> {
  const id = owner.runId;
  const prior = db.prepare(`SELECT input_json, result_json FROM workflow_runs WHERE run_id=? AND workflow='luna-factory-t3'
    AND version=3 AND status='completed' AND ended_at IS NOT NULL AND pauses=0`).get(id);
  if (!prior || next.strategy.retryOf !== id || !Number.isSafeInteger(next.strategy.maxAgentSteps) ||
      Object.keys(owner).some(k => k !== "runId" && k !== "authority")) return null;
  const result = JSON.parse(String(prior.result_json));
  if (!["blocked", "exhausted", "plateau"].includes(result?.result) || result.review != null) return null;
  const old = JSON.parse(String(prior.input_json));
  const digest = (p: any) => sha256(stableJson({ version: 3, value: p.input, strategy: p.strategy }));
  if (digest(old) !== owner.authority || digest(next) !== source.authority ||
      key !== "luna-factory/candidate/" + sha256(stableJson([source.project, old.input.logicalKey])) ||
      old.input.generation + 1 !== source.generation || source.generation !== next.input.generation ||
      contract(old) !== contract(next)) return null;

  const steps = db.prepare("SELECT name,kind,status,attempts,thread_id,turn_id,result_json FROM workflow_steps WHERE run_id=?").all(id);
  if (steps.some(s => s.status !== "completed" || s.attempts !== 1 || s.name === "stage-review" || s.result_json == null)) return null;
  const saved = new Map(steps.map(s => [s.name, JSON.parse(String(s.result_json))]));
  if (saved.size !== steps.length || steps.some(s => /^r\d+-\d+-review$/.test(String(s.name)))) return null;
  const freeze = saved.get("freeze");
  const { project, base, sourceRef, paths } = source;
  if (saved.get("reserve") !== true || freeze?.outcome !== "done" ||
      freeze.value?.authority !== owner.authority || freeze.value?.generation !== old.input.generation ||
      freeze.value?.base !== base || freeze.value?.sourceRef !== sourceRef || freeze.value?.project !== project ||
      stableJson(freeze.value.paths) !== stableJson(paths)) return null;

  // Each attempted agent must already be accounted for. Never inherit a review or a winning arm.
  const agents = steps.filter(s => s.kind === "agent");
  if (!agents.length || agents.some(s => !s.thread_id || !s.turn_id ||
      !/^r[1-9]\d*-(?:plan|[12]-batch-[1-8])$/.test(String(s.name)))) return null;
  const pending = new Set(agents.map(s => s.name));
  const prefix = "luna-factory-t3/" + id + "/rounds/";
  const rows = db.prepare("SELECT key,value_json FROM workflow_store WHERE key LIKE ?").all(prefix + "%");
  if (!rows.length || steps.filter(s => /^r\d+-checkpoint$/.test(String(s.name))).length !== rows.length) return null;
  let resume: Continuation | undefined;
  for (const row of rows) {
    const receipt = JSON.parse(String(row.value_json));
    const round = JSON.parse(receipt);
    const checkpoint = saved.get("r" + round.round + "-checkpoint");
    if (!Number.isSafeInteger(round.round) || round.round < 1 || round.round > rows.length ||
        row.key !== prefix + round.round || round.runId !== id || round.authority !== owner.authority ||
        round.previous !== base || round.incumbent !== base ||
        round.selected !== null || !Array.isArray(round.decisions) ||
        round.decisions.some((d: any) => !["blocked","rejected"].includes(d.status) || d.verification) ||
        !sealedRound(checkpoint, receipt, round) || (round.batches ? checkpoint.stop : checkpoint) ||
        !Array.isArray(round.charges) ||
        !round.charges.length || round.charges.some((c: any) =>
          !String(c.step).startsWith("r" + round.round + "-") || !pending.delete(c.step))) return null;
    const name = "r" + round.round;
    const overBudget = round.exhausted === "agent-steps" && result.exhausted === "agent-steps" &&
      result.result === "exhausted" && round.round === rows.length;
    if (!round.decisions.length && ((!round.problem && !overBudget) || round.charges.length !== 1 ||
        round.charges[0].step !== name + "-plan")) return null;
    for (const [index, decision] of round.decisions.entries()) {
      const arm = name + "-" + (index + 1);
      if (decision.status === "blocked") {
        if (round.batches && decision.reason === boundaryStop && result.reason === boundaryStop &&
            round.round === rows.length && round.decisions.length === 1 && freeze.value.checkpoints &&
            saved.get(arm + "-batch-" + round.batches.commits.length + "-stop") === true) {
          if (!next.strategy.retryFrom) return null;
          continue;
        }
        const patch = saved.get(arm + "-patch");
        if (patch?.outcome === "failed") {
          const overflow = freeze.value.boundedReview === true
            ? patch.reason === capacityFailure && decision.reason === capacityFailure
            : patch.reason === "Git diff failed: ERR_CHILD_PROCESS_STDIO_MAXBUFFER" &&
              decision.reason === "Complete review patch unavailable.";
          const proof = saved.get(arm + "-proof");
          const checks = saved.get(arm + "-check");
          if (!overflow || result.result !== "blocked" || old.strategy.reviewPacket !== true ||
              decision.patch || proof?.outcome !== "done" || proof.value?.status !== "pass" ||
              proof.value.commit !== decision.commit || proof.value.tree !== decision.tree ||
              checks?.outcome !== "done" || checks.value?.status !== "pass" ||
              !matchesChecks(decision.commit, old.input.checks, checks.value) ||
              !(old.strategy.reviewChecks ?? []).every((id: string) => checks.value.checks.some(
                (c: any) => c.id === id && c.outputExcerpt && completeOutput(c)))) return null;
          const metric = old.strategy.metric;
          const measured = saved.get(arm + "-measure");
          if (metric && (measured?.outcome !== "done" || measured.value?.status !== "pass" ||
              !matchesChecks(decision.commit, [metric.check], measured.value))) return null;
          try {
            const pin = "refs/luna-factory/progress/" + id + "/" + arm + "-verify";
            if (await gitLine(project, ["rev-parse", "--verify", pin]) !== decision.commit) return null;
            await revalidateSubject(freeze.value, proof.value, old.input.predicates ?? []);
          } catch { return null; }
          continue;
        }
        if (!round.charges.some((c: any) => c.step.startsWith(arm + "-batch-") &&
            saved.get(c.step)?.status === "blocked")) return null;
      } else {
        const proof = saved.get(arm + "-check");
        if (proof?.outcome !== "done" || proof.value?.status !== "false" ||
            !matchesChecks(decision.commit, old.input.checks, proof.value) ||
            decision.failure !== checkFailure(proof.value)) return null;
      }
    }
    if (source.checkpoints && round.round === rows.length && result.result !== "plateau") {
      try {
        resume = await continuation(old, next, freeze.value, saved, round, receipt);
        if (resume) {
          for (let i = 1; i <= resume.commits.length; i++) {
            const name = "r" + resume.round + "-1-batch-" + i;
            const step = agents.find(s => s.name === name);
            if (step && saved.get(name)?.status === "prepared" && !assignedTurn(db, step)) return null;
          }
        }
      } catch { return null; }
    }
  }
  if (next.strategy.retryFrom && !resume) return null;
  if (pending.size || await gitLine(project, ["for-each-ref", "--format=%(refname)",
    ...["reviews", "candidates", "kept", "discarded"].map(k => "refs/luna-factory/" + k + "/" + id),
    "refs/heads/luna-factory/" + id])) return null;
  return resume ? { ...owner, continuation: resume } : owner;
}

// T3's workflow API has no project list. Inspect the local projection read-only.
// Only the workflow store's atomic update can actually transfer the reservation.
export async function registration(run: string, source: Source, key: string,
  database = hostDatabase()) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    const current = db.prepare("SELECT input_json FROM workflow_runs WHERE run_id=? AND workflow='luna-factory-t3' AND version=3").get(run);
    if (!current) {
      throw Error("Cannot identify this T3 host. Check T3CODE_HOME and resume the same run.");
    }
    if (!db.prepare("SELECT 1 FROM projection_projects WHERE workspace_root=? AND deleted_at IS NULL AND archived_at IS NULL").get(source.project)) {
      throw Error("Register the exact Git root in T3, then resume this run. No objective reserved.");
    }
    const row = db.prepare("SELECT value_json FROM workflow_store WHERE key=?").get(key);
    if (!row) return null;
    const owner = JSON.parse(String(row.value_json));
    const id = owner?.runId;
    if (!runIdPattern.test(id) || id === run) return null;
    const next = JSON.parse(String(current.input_json));
    if (next.strategy?.retryOf) return await failedGeneration(db, source, key, owner, next);
    if (owner.authority !== source.authority) return null;
    const previous = db.prepare("SELECT result_json FROM workflow_runs WHERE run_id=? AND workflow IN ('luna-factory-v3','luna-factory-t3') AND version=3 AND status='completed' AND ended_at IS NOT NULL AND pauses=0").get(id);
    if (!previous || stableJson(JSON.parse(String(previous.result_json))) !==
      stableJson({ result: "blocked", reason: "Planner unavailable." })) return null;
    const steps = db.prepare("SELECT name,kind,status,attempts,detail,thread_id,turn_id,environment_id,result_json FROM workflow_steps WHERE run_id=?").all(id);
    const plan = steps.find(s => s.name === "r1-plan");
    if (!plan || plan.kind !== "agent" || plan.status !== "failed" || plan.result_json !== null ||
        plan.detail !== "the agent could not be started: No project is registered at " + source.project + "." ||
        steps.some(s => s.attempts !== 1 || s.thread_id !== null || s.turn_id !== null || s.environment_id !== null ||
          (s !== plan && (s.kind !== "step" || s.status !== "completed")))) return null;
    const recorded = new Map(steps.map(s => [s.name, JSON.parse(String(s.result_json))]));
    const freeze = recorded.get("freeze");
    if (steps.length !== 6 || recorded.get("reserve") !== true || recorded.get("before-start") !== false ||
        recorded.get("r1-admit") !== false || recorded.get("r1-checkpoint") !== false || freeze?.outcome !== "done") return null;
    const { project, base, authority, generation, paths, sourceRef } = source;
    return stableJson(freeze.value) === stableJson({ project, base, authority, generation, paths, sourceRef }) ? owner : null;
  } finally {
    db.close();
  }
}
