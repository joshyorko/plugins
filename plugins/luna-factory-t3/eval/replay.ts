import { freezeSource, gitLine, runIdPattern, sha256, stableJson } from "../workflows/lib/git.ts";
import { matchesChecks } from "../workflows/lib/checks.ts";
import { revalidateSubject } from "../workflows/lib/repository.ts";
import { disputeKey } from "../workflows/lib/dispute.ts";
import { sealedRound } from "../workflows/lib/checkpoints.ts";

// Only the scheduler is simulated. Its journal can survive the process in fault tests.
async function drive(iterator: Generator): Promise<any> {
  let next = iterator.next();
  while (!next.done) next = iterator.next(await next.value);
  return next.value;
}

let sequence = 0;

export function agentRound(name: string) {
  return /^r([1-9]\d*)-(?:plan|[12]-(?:review|batch-[1-8]))$/.exec(name)?.[1];
}

export async function replayFactory(reply: (name: string, args: any) => unknown, usage?: { tokens: number; costUsd: number },
  { store = new Map<string, any>(), journal = new Map<string, any>(), fixtureRegistration = false } = {}) {
  const calls: string[] = [];
  const titles: string[] = [];
  const metadata = new Map<string, any>();
  const registrations = new Map<string, any>();
  const missing = new Error("Missing agent result in a checkpointed round.");
  let owner: string | undefined;
  const effects = {
    fn: (f: Function) => f, gen: (f: Function) => f(),
    tryPromise: ({ try: op }: any) => (function* () { return yield op(); })(),
    all: (items: Generator[]) => (function* () { return yield Promise.all(items.map(drive)); })(),
    fail: (error: Error) => { throw error; },
  };
  function* step(name: string, _: unknown, body: Generator, capture = false) {
    if (journal.has(name)) return journal.get(name);
    calls.push(name);
    const work = name === "registration" && !fixtureRegistration ? Promise.resolve(null) : drive(body);
    const result = yield capture ? work.then(value => ({ outcome: "done", value }),
      error => ({ outcome: "failed", reason: error.message })) : work;
    journal.set(name, result);
    return result;
  }
  step.try = (name: string, schema: unknown, body: Generator) => step(name, schema, body, true);
  let pause: { result: string; step: string } | undefined;
  function* agent(name: string, args: any, capture = false) {
    if (journal.has(name)) return journal.get(name);
    const round = agentRound(name);
    if (!round || store.has(`luna-factory-t3/${owner}/rounds/${round}`)) throw missing;
    calls.push(name);
    metadata.set(name, args);
    const value = yield reply(name, args);
    if (!capture && value instanceof Error) { pause = { result: "paused", step: name }; throw pause; }
    const result = value === null || value instanceof Error ? { outcome: "failed", reason: "recorded failure" }
      : { outcome: "done", value, usage };
    journal.set(name, result);
    return result;
  }
  agent.try = (name: string, args: any) => agent(name, args, true);
  const schema: any = new Proxy(() => schema, { get: () => schema });
  const runtime = {
    step, agent, title: function* (value: string) { titles.push(value); },
    workflow(name: string, options: any, body: any) { registrations.set(name + "/" + options.version, body); },
    store: { transaction: (body: Generator) => body, entry(key: string) {
      const get = () => store.has(key) ? { value: store.get(key) } : undefined;
      return {
        get: (function* () { return get(); })(),
        *set(value: any) { store.set(key, value); },
        *update(f: Function) { store.set(key, f(get())); return get(); },
      };
    } },
  };
  Object.assign(globalThis, {
    T3: runtime, Schema: schema, Effect: effects,
    Option: { isSome: Boolean, getOrElse: (o: any, f: Function) => o ? o.value : f() },
  });
  await import("../workflows/luna-factory-t3.ts?fixture=" + ++sequence);
  if (registrations.size !== 1 || !registrations.has("luna-factory-t3/3")) throw Error("Expected one Luna Factory T3 registration.");
  const run = async (input: any, strategy: unknown, runId: string) => {
    if (pause) return pause;
    owner ??= runId;
    if (owner !== runId) return { result: "blocked", reason: "Replay belongs to a different run." };
    const reason = await inspectJournal(input, strategy, runId, store, journal);
    if (reason) return { result: "blocked", reason };
    try {
      return await drive(registrations.get("luna-factory-t3/3")({ input, strategy }, { id: runId }));
    } catch (error) {
      if (pause && error === pause) return pause;
      if (error !== missing) throw error;
      return { result: "blocked", reason: missing.message };
    }
  };
  return { run, store, journal, calls, titles, metadata, resume: () => { pause = undefined; } };
}

async function inspectJournal(input: any, strategy: any, runId: string, store: Map<string, any>, journal: Map<string, any>) {
  const source = journal.get("freeze")?.value;
  if (!source) return journal.size ? "Missing freeze." : undefined;
  const authority = sha256(stableJson({ version: 3, value: input, strategy }));
  const owner = store.get("luna-factory/candidate/" + sha256(stableJson([input.project, input.logicalKey])));
  const dispute = strategy.dispute;
  const attempt = dispute ? store.get(disputeKey(dispute.owner)) : owner;
  const previous = journal.get("registration");
  if (previous?.continuation && journal.get("reserve") === true && (previous.runId !== strategy.retryOf ||
      sha256(store.get("luna-factory-t3/" + previous.runId + "/rounds/" + previous.continuation.round) ?? "") !== previous.continuation.digest)) {
    return "Changed predecessor checkpoint.";
  }
  if (dispute && journal.get("reserve") === true && (owner?.runId !== dispute.owner ||
      owner.authority !== dispute.authority || sha256(store.get("luna-factory-t3/" + dispute.owner + "/rounds/1") ?? "") !== dispute.checkpoint)) {
    return "Stale disputed owner.";
  }
  if (!runIdPattern.test(runId) || source.authority !== authority || source.project !== input.project ||
      source.base !== input.base || source.generation !== input.generation ||
      stableJson(source.paths) !== stableJson(input.authorizedWritePaths) ||
      (journal.has("reserve") && (attempt?.runId !== runId || attempt.authority !== authority))) return "Stale authority.";
  const prefix = "luna-factory-t3/" + runId + "/rounds/";
  const count = [...store.keys()].filter(key => key.startsWith(prefix)).length;
  if (journal.has("r" + (count + 1) + "-checkpoint")) return "Missing round receipt.";
  const uncharged = new Set<string>();
  for (const name of journal.keys()) {
    const round = agentRound(name);
    if (round && Number(round) <= count) uncharged.add(name);
  }
  for (let round = 1; round <= count; round++) {
    const receipt = store.get(prefix + round) ?? "null";
    const snapshot = JSON.parse(receipt);
    if (snapshot?.runId !== runId || snapshot.authority !== authority || snapshot.round !== round) {
      throw Error("Checkpoint conflict.");
    }
    const seal = journal.get("r" + round + "-checkpoint");
    if (seal !== undefined && !sealedRound(seal, receipt, snapshot)) return "Changed batch checkpoint.";
    if (stableJson(snapshot.dispute) !== stableJson(dispute) ||
        !Array.isArray(snapshot.charges) || (!snapshot.charges.length && !dispute) ||
        snapshot.charges.some((charge: { step: string }) => agentRound(charge?.step) !== String(round) ||
          !uncharged.delete(charge.step))) return "Invalid round charges.";
  }
  if (uncharged.size) return "Missing round charges.";
  const ref = (name: string) => gitLine(source.project, ["rev-parse", "--verify", "refs/luna-factory/" + name]);
  try {
    if (await freezeSource(source.project, source.base, { requireBranch: true }) !== source.sourceRef) return "Source changed.";
    const staged = journal.get("stage-review")?.value;
    if (staged) {
      if (await ref("reviews/" + runId) !== staged.id || await ref("candidates/" + runId) !== staged.record.commit ||
          stableJson(JSON.parse(await gitLine(source.project, ["cat-file", "blob", staged.id]))) !== stableJson(staged.record)) {
        return "Staged review changed.";
      }
    }
    for (const [name, row] of journal) {
      if (!/^r\d+-[12]-proof$/.test(name) || row.value?.status !== "pass") continue;
      const prefix = name.slice(0, -6);
      const subject = row.value;
      if ((dispute || (!staged && !journal.has(prefix + "-review"))) &&
          await ref("progress/" + (dispute?.owner ?? runId) + "/" + prefix + "-verify") !== subject.commit) return "Stale Git pin.";
      await revalidateSubject(source, subject, input.predicates ?? []);
      for (const suffix of ["-check", "-measure"]) {
        const receipt = journal.get(prefix + suffix)?.value;
        const approved = suffix === "-check" ? input.checks : [strategy.metric?.check];
        if (receipt && !matchesChecks(subject.commit, approved, receipt)) return "Stale check evidence.";
      }
    }
  } catch { return "Cannot reproduce Git evidence."; }
}

// Read a native snapshot only. Never pass native input to the simulated dispatcher.
if (import.meta.main) {
  const [, , path, runId, mode] = process.argv;
  if (!path || !runIdPattern.test(runId)) throw Error("Expected a local T3 database and full T3 run ID.");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  db.exec("PRAGMA query_only=ON; BEGIN");
  const run = db.prepare("SELECT * FROM workflow_runs WHERE run_id=? AND workflow='luna-factory-t3' AND version=3").get(runId);
  if (!run) throw Error("Unknown T3 run.");
  const steps = db.prepare("SELECT * FROM workflow_steps WHERE run_id=? ORDER BY started_at,name").all(runId);
  const items = db.prepare("SELECT type,provider_turn_id FROM orchestration_v2_projection_turn_items WHERE thread_id=? AND run_id=?");
  const turn = db.prepare("SELECT status,json_extract(payload_json,'$.turnTokenUsage') AS usage FROM orchestration_v2_projection_provider_turns WHERE thread_id=? AND provider_turn_id=?");
  const usage = steps.filter(s => s.kind === "agent").map(s => {
    if (!agentRound(String(s.name))) throw Error("Unknown T3 agent step.");
    const events = items.all(s.thread_id, s.turn_id);
    const ids = new Set(events.map(i => i.provider_turn_id).filter(Boolean));
    const count = (key: string) => events.filter(e => e.type === key).length;
    const row = ids.size === 1 ? turn.get(s.thread_id, [...ids][0]) : null;
    const u = JSON.parse(String(row?.usage ?? "null"));
    const known = s.status === "completed" && s.attempts === 1 && row?.status === "completed" &&
      u?.usageScope === "main_agent" && u.usageStatus === "complete" && u.hasSubagents === false &&
      u.models?.length === 1 && /^[\w./:@-]{1,160}$/.test(u.models[0]) &&
      [u.inputTokens, u.outputTokens, u.cachedInputTokens].every(n => Number.isSafeInteger(n) && n >= 0) &&
      u.cachedInputTokens <= u.inputTokens;
    return { runId, step: s.name, status: s.status, attempts: s.attempts, model: known ? u.models[0] : null,
      tokens: known ? u.inputTokens + u.outputTokens : null, cachedInput: known ? u.cachedInputTokens : null,
      costUsd: null, approvals: count("approval_request"), commands: count("command_execution"), tools: count("dynamic_tool") };
  });
  if (mode === "--usage") {
    db.close();
    console.log(JSON.stringify(usage));
  } else {
    const { input, strategy } = JSON.parse(String(run.input_json));
    const key = "luna-factory/candidate/" + sha256(stableJson([input.project, input.logicalKey]));
    const stored = db.prepare("SELECT key,value_json FROM workflow_store WHERE key=? OR key LIKE ?").all(key, "luna-factory-t3/" + runId + "/%");
    if (strategy.dispute) stored.push(...db.prepare("SELECT key,value_json FROM workflow_store WHERE key IN (?,?)")
      .all(disputeKey(strategy.dispute.owner), "luna-factory-t3/" + strategy.dispute.owner + "/rounds/1"));
    if (strategy.retryOf) stored.push(...db.prepare("SELECT key,value_json FROM workflow_store WHERE key LIKE ?")
      .all("luna-factory-t3/" + strategy.retryOf + "/rounds/%"));
    db.close();
    const store = new Map(stored.map(row => [String(row.key), JSON.parse(String(row.value_json))]));
    const journal = new Map(steps.map(step => [String(step.name), JSON.parse(String(step.result_json))]));
    const problem = await inspectJournal(input, strategy, runId, store, journal);
    const result = JSON.parse(String(run.result_json))?.result ?? null;
    console.log(JSON.stringify({ runId, status: run.status, result, steps: usage, problem: problem ?? null }));
    if (problem) process.exitCode = 1;
  }
}
