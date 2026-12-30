import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadTask, scoreTask, verified, type EvalTask } from "./eval.ts";
import { runApprovedChecks } from "../workflows/v2/checks.ts";
import { decide, publish, successor, type Result, type Subject } from "./promotion.ts";
import { gitBuffer, gitLine, idPattern, objectId, requireCondition, sha256, stableJson } from "../workflows/v2/git.ts";

type Manifest = {
  tasks: EvalTask[];
  trials: number;
  minimumBps: number;
  pricing: "synthetic" | "observed";
};
type Assignment = { slot: string; task: string; model: string; trial: number };
type Attempt = { slot: string; runId: string; candidate: string | null; steps: string[] };
type Charge = { runId: string; slot: string; candidate: string | null; step: string; model: string; microUsd: number | null };
type Event = { parent: string; model: string; attempts: Attempt[] };
type Meter = { parent: string; pricing: Manifest["pricing"]; charges: Charge[] };
type Observation = Result & { runId: string; candidate: string | null };
type Receipt = {
  parent: string; event: string; next: Subject; failures: string[];
  before: Observation[]; after: Observation[]; model: string; verdict: ReturnType<typeof decide>; pricing: Manifest["pricing"];
};

const digest = (value: unknown) => sha256(stableJson(value));
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const modelId = (name: string) => typeof name === "string" && /^[\w./:@-]{1,160}$/.test(name);

async function fingerprint(manifest: Manifest) {
  const { tasks, trials, minimumBps, pricing } = manifest;
  requireCondition(Array.isArray(tasks) && tasks.length > 0 && Number.isSafeInteger(trials) && trials >= 1 &&
    trials <= 100 && Number.isSafeInteger(minimumBps) && minimumBps >= 0 &&
    ["synthetic", "observed"].includes(pricing), "Invalid frozen suite.");
  const unique = new Set<string>();
  const oracles = [];
  for (const item of tasks) {
    const task = loadTask(tasks, item.id);
    const { id, ...contract } = task;
    requireCondition(idPattern.test(id) && !unique.has(digest(contract)), "Duplicate task or invalid ID.");
    unique.add(digest(contract));
    const root = await realpath(task.repo);
    requireCondition(root === task.repo && await gitLine(root, ["rev-parse", "--show-toplevel"]) === root &&
      await gitLine(root, ["rev-parse", "--verify", task.baseSha + "^{commit}"]) === task.baseSha,
    "Expected an absolute Git root and pinned base.");
    for (const { argv } of task.holdoutChecks) {
      const files = argv.slice(1).filter(isAbsolute);
      requireCondition(files.length > 0, "Supply the external holdout file as an absolute argument.");
      for (const file of files) {
        const target = await realpath(file);
        requireCondition(relative(root, target).startsWith(".." + sep), "Holdouts must live outside the candidate repository.");
        oracles.push([target, sha256(await readFile(target))]);
      }
    }
  }
  const sources = ["league.ts", "eval.ts", "promotion.ts", "replay.ts", "../workflows/v3/engine.ts",
    ...["git", "checks", "proof", "repository", "candidate", "convergence"].map(name => "../workflows/v2/" + name + ".ts")];
  const verifier = await Promise.all(sources.map(async name => sha256(await readFile(join(import.meta.dirname, name)))));
  return digest({ manifest, oracles, verifier, node: process.version });
}

export async function freeze(directory: string, manifest: Manifest, model: string) {
  requireCondition(modelId(model), "Pin the incumbent model.");
  const suite = await fingerprint(manifest);
  for (const task of manifest.tasks) {
    const initial = await runApprovedChecks(task.repo, task.baseSha, task.holdoutChecks);
    requireCondition(initial.status === "false", "Holdout must detect the missing outcome on the base: " + task.id);
  }
  const subject: Subject = { suite, model, generation: 0 };
  await mkdir(directory, { mode: 0o700 });
  await writeFile(join(directory, "suite.json"), stableJson({ manifest, subject }), { flag: "wx", mode: 0o600 });
  return { subject, parent: digest(subject) };
}

async function current(directory: string) {
  const frozen: { manifest: Manifest; subject: Subject } = await json(join(directory, "suite.json"));
  const { manifest } = frozen;
  let subject = frozen.subject;
  requireCondition(await fingerprint(manifest) === subject.suite, "Suite or holdout changed. Freeze a new suite.");
  let parent = digest(subject);
  const runs = new Set<string>();
  const history = new Map<string, Receipt>();
  const failures = new Set<string>();
  let spentMicroUsd: number | null = 0;
  for (;;) {
    let data: string;
    try {
      data = await readFile(join(directory, parent + ".json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return { manifest, parent, subject, runs, history, failures, spentMicroUsd };
    }
    const record: Receipt = JSON.parse(data);
    const verdict = decide(record.before, record.after, manifest.minimumBps);
    const expected = successor(subject, record.model, verdict);
    requireCondition(record.parent === parent && record.pricing === manifest.pricing &&
      record.before.length === manifest.tasks.length * manifest.trials &&
      record.before.every((row, i) => {
        const task = manifest.tasks[i % manifest.tasks.length];
        return row.id === Math.floor(i / manifest.tasks.length) + "/" + task.id && row.contract === digest(task);
      }) && digest(record.next) === digest(expected) && digest(record.verdict) === digest(verdict) &&
      !history.has(record.event), "Broken evaluation history.");
    for (const arm of [verdict.incumbent, verdict.challenger]) {
      spentMicroUsd = spentMicroUsd === null || arm.microUsd === null ||
        !Number.isSafeInteger(spentMicroUsd + arm.microUsd) ? null : spentMicroUsd + arm.microUsd;
    }
    history.set(record.event, record);
    for (const { runId } of [...record.before, ...record.after]) {
      requireCondition(!runs.has(runId), "Run charged more than once in history.");
      runs.add(runId);
    }
    for (const id of record.failures) failures.add(id);
    parent = sha256(data);
    subject = record.next;
  }
}

function assignments(manifest: Manifest, incumbent: string, model: string) {
  requireCondition(modelId(model) && incumbent !== model, "Supply a distinct pinned challenger.");
  const slots: Assignment[] = [];
  for (let trial = 0; trial < manifest.trials; trial++) {
    for (const task of manifest.tasks) {
      const pair = [incumbent, model].map((name, i) => ({
        task: task.id, trial, model: name, slot: [trial, task.id, i].join("/"),
      }));
      slots.push(...(trial % 2 ? pair.reverse() : pair));
    }
  }
  return slots;
}

export async function release(directory: string, model: string) {
  const { manifest, subject, parent, failures } = await current(directory);
  const jobs = assignments(manifest, subject.model, model);
  jobs.sort((a, b) => Number(failures.has(b.task)) - Number(failures.has(a.task)));
  const tasks = manifest.tasks.map(({ id, objective, baseSha, authorizedWritePaths, checks }) =>
    ({ id, objective, baseSha, authorizedWritePaths, checks }));
  return { parent, subject, model, jobs, tasks };
}

async function grade(task: EvalTask, sha: string | null, model: string, scratch: string) {
  if (sha === null) return { verified: false, proof: digest([task.id, "no-result"]) };
  requireCondition(typeof sha === "string" && objectId.test(sha) && sha !== task.baseSha, "Expected an exact changed commit.");
  const paths = (await gitBuffer(task.repo, ["diff", "--name-only", "-z", "--no-renames", task.baseSha, sha]))
    .toString("utf8").split("\0").filter(Boolean);
  requireCondition(paths.length > 0 && paths.every(p => task.authorizedWritePaths.includes(p)) &&
    await gitLine(task.repo, ["rev-list", "--parents", "-n1", sha]) === sha + " " + task.baseSha,
  "Expected one in-scope receiver commit with the exact base as its sole parent.");
  const entries = await gitBuffer(task.repo, ["ls-tree", "-z", sha, "--", ...paths]);
  requireCondition(entries.toString("utf8").split("\0").filter(Boolean).every(entry => /^100(644|755) blob /.test(entry)),
    "Only regular files can be submitted.");
  const row = await scoreTask({ manifest: join(scratch, "tasks.json"), task: task.id, candidate: sha,
    arm: model, out: join(scratch, "proof.jsonl") });
  return { verified: verified(row), proof: digest(row) };
}

export async function compete(directory: string, event: Event, meter: Meter) {
  const { manifest, subject, parent, runs, history } = await current(directory);
  const key = digest({ event, meter });
  const replay = history.get(key);
  if (replay) return replay;
  requireCondition(event.parent === parent && meter.parent === parent && meter.pricing === manifest.pricing,
    "Stale predecessor or wrong price source.");
  const jobs = assignments(manifest, subject.model, event.model);
  requireCondition(event.attempts.length === jobs.length, "Missing or extra assignment.");
  const charges = new Map<string, Charge>();
  for (const row of meter.charges) {
    const id = stableJson([row.runId, row.step]);
    requireCondition(!charges.has(id) && (row.microUsd === null || Number.isSafeInteger(row.microUsd) &&
      row.microUsd >= 0), "Duplicate or invalid observer charge.");
    charges.set(id, row);
  }
  const bySlot = new Map(event.attempts.map(a => [a.slot, a]));
  const scheduled = jobs.map(job => {
    const a = bySlot.get(job.slot);
    requireCondition(a, "Duplicate or missing slot.");
    requireCondition(typeof a.runId === "string" && idPattern.test(a.runId) && !runs.has(a.runId) &&
      Array.isArray(a.steps) && a.steps.length > 0 && a.steps.every(x => typeof x === "string" && x.length > 0),
    "Invalid, missing or previously charged attempt.");
    runs.add(a.runId);
    let microUsd: number | null = 0;
    for (const step of a.steps) {
      const id = stableJson([a.runId, step]);
      const measured = charges.get(id);
      requireCondition(measured && measured.model === job.model && measured.slot === job.slot &&
        measured.candidate === a.candidate, "Missing, duplicate or misattributed observer step.");
      charges.delete(id);
      microUsd = microUsd === null || measured.microUsd === null ? null : microUsd + measured.microUsd;
    }
    return { job, candidate: a.candidate, runId: a.runId, microUsd };
  });
  requireCondition(charges.size === 0, "Unassigned charges cannot be dropped.");
  const scratch = await mkdtemp(join(tmpdir(), "luna-grade-"));
  try {
    await writeFile(join(scratch, "tasks.json"), stableJson(manifest), { mode: 0o600 });
    const before: Observation[] = [], after: Observation[] = [];
    for (const { job, runId, candidate, microUsd } of scheduled) {
      const task = manifest.tasks.find(t => t.id === job.task)!;
      const result = await grade(task, candidate, job.model, scratch);
      (job.model === subject.model ? before : after).push({
        id: job.trial + "/" + job.task, contract: digest(task), runId, candidate, microUsd, ...result,
      });
    }
    const verdict = decide(before, after, manifest.minimumBps);
    const next = successor(subject, event.model, verdict);
    const record = { parent, event: key, next, verdict,
      model: event.model, pricing: manifest.pricing, before, after,
      failures: after.filter(r => !r.verified).map(r => r.id.split("/")[1]) };
    requireCondition(await fingerprint(manifest) === subject.suite, "Holdout changed while scoring.");
    await publish(directory, parent, record);
    return record;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const [, , command, directory, file, arg] = process.argv;
    const root = resolve(directory);
    let result;
    if (command === "freeze") result = await freeze(root, await json(file), arg);
    else if (command === "release") result = await release(root, file);
    else if (command === "compete") result = await compete(root, await json(file), await json(arg));
    else if (command === "status") {
      const { manifest, subject, parent, history, failures, spentMicroUsd } = await current(root);
      result = { subject, parent, events: history.size, pricing: manifest.pricing, spentMicroUsd,
        regressionsToRepeat: [...failures] };
    } else throw Error("Expected freeze, release, compete or status.");
    console.log(stableJson(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Competition failed.");
    process.exitCode = 1;
  }
}
