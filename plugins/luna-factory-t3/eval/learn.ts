import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compete, freeze, release } from "./league.ts";
import { replayFactory } from "./replay.ts";
import { sha256, stableJson } from "../workflows/lib/git.ts";
import { withScratch } from "../workflows/lib/scratch.ts";

const families = ["ledger", "reconcile", "retire"];

// The oracle is outside the repository. Only a data file can change.
export async function createTasks(directory: string) {
  await mkdir(directory, { mode: 0o700 });
  const root = await realpath(directory);
  const repo = join(root, "source");
  execFileSync("git", ["init", "-qb", "main", "--template=", repo]);
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  const input = [{ id: 2, cents: 101 }, { id: 1, cents: 350 }, { id: 2, cents: 501 },
    ...Array.from({ length: 24 }, () => ({ id: randomInt(1, 9), cents: randomInt(1, 1_000_000) }))];
  await writeFile(join(repo, "events.json"), JSON.stringify(input));
  for (const id of families) await writeFile(join(repo, id + ".json"), "[]\n");
  git("add", "--", "events.json", ...families.map(id => id + ".json"));
  git("commit", "-qm", "Seed immutable events and empty reports");
  const baseSha = git("rev-parse", "HEAD");
  const expected = [
    input.map(({ cents }) => Number((85n * BigInt(cents) + 50n) / 100n)),
    [...new Set(input.map(r => r.id))].map(id => input.findLast(r => r.id === id)!.cents),
    null,
  ];
  const goals = ["Apply a 15 percent discount, rounding each event to cents.",
    "Keep the last amount per ID in first-seen order.", "Delete the retired report and leave all other files intact."];
  const tasks = [];
  for (const [i, id] of families.entries()) {
    const file = id + ".json";
    const oracle = join(root, id + ".mjs");
    await writeFile(oracle, [
      "import {readFileSync, existsSync} from 'node:fs';",
      "import assert from 'node:assert/strict';",
      expected[i] === null ? `assert.equal(existsSync('${file}'), false);` :
        `assert.deepEqual(JSON.parse(readFileSync('${file}', 'utf8')), ${JSON.stringify(expected[i])});`,
    ].join("\n"));
    tasks.push({ id, repo, baseSha, objective: goals[i], authorizedWritePaths: [file],
      checks: [{ id: "shape", argv: [process.execPath, "-e", id === "retire" ?
        "process.exit(require('fs').existsSync('retire.json')?1:0)" :
        `require('assert').ok(Array.isArray(JSON.parse(require('fs').readFileSync('${file}'))))`] }],
      holdoutChecks: [{ id: "external", argv: [process.execPath, oracle] }] });
  }
  const manifest = { tasks, pricing: "synthetic" as const, minimumBps: 1, trials: 1 };
  await writeFile(join(root, "tasks.json"), stableJson(manifest));
  return { root, repo, manifest, git };
}

type Task = Awaited<ReturnType<typeof createTasks>>["manifest"]["tasks"][number];

async function attempt(task: Task, runId: string, directFirst: boolean, faulty: boolean, index: string) {
  const path = task.authorizedWritePaths[0];
  const git = (args: string[], input?: string) => execFileSync("git", ["-C", task.repo, ...args],
    { encoding: "utf8", input, env: { ...process.env, GIT_INDEX_FILE: index } }).trim();
  const replay = await replayFactory((name, args) => {
    const head = args.workspace.baseRef;
    if (name.endsWith("-plan")) return { diagnosis: task.objective, approaches: [{
      hypothesis: "Apply a single report change", tasks: [{ id: "report", criterion: "A1",
        paths: [path], instruction: task.objective, dependsOn: [] }],
    }] };
    if (name.endsWith("-review")) return { head, criteria: [{ id: "A1", status: "pass", evidence: "Public shape passed" }] };
    const rows: { id: number; cents: number }[] = JSON.parse(git(["show", head + ":events.json"]));
    git(["read-tree", head]);
    if (task.id === "retire") git(["update-index", "--force-remove", "--", path]);
    else {
      const values = task.id === "ledger" ? rows.map(r => Math.round(r.cents * 85 / 100)) :
        [...new Map(rows.map(r => [r.id, r.cents])).values()];
      const data = JSON.stringify(faulty ? values.slice(0, 1) : values) + "\n";
      const blob = git(["hash-object", "-w", "--stdin"], data);
      git(["update-index", "--cacheinfo", "100644," + blob + "," + path]);
    }
    return { status: "proposed", commit: git(["commit-tree", git(["write-tree"]), "-p", head, "-m", "Report"]) };
  });
  const result = await replay.run({
    project: task.repo, base: task.baseSha, logicalKey: runId, generation: 1, finish: "candidate",
    objective: task.objective, acceptance: [{ id: "A1", text: task.objective }],
    authorizedWritePaths: [path], checks: task.checks,
  }, { mode: "feature", maxRounds: 1, candidates: 1, directFirst }, runId);
  assert.equal(result.result, "review");
  return { candidate: result.review.record.commit as string, steps: [...replay.metadata.keys()] };
}

// One public policy change per generation. No provider, time or price is inferred.
export async function learn(directory: string) {
  const { root, manifest } = await createTasks(directory);
  const league = join(root, "league");
  await freeze(league, manifest, "planned");
  const direct = new Set<string>();
  const decisions = [];
  const tried = new Set<string>();
  let change = "shortcut";
  while (change) {
    tried.add(change);
    const plan = await release(league, change);
    const event = { parent: plan.parent, model: change, attempts: [] as Attempt[] };
    const meter = { parent: plan.parent, pricing: manifest.pricing, charges: [] as Charge[] };
    const opportunities = new Map<string, number>();
    for (const job of plan.jobs) {
      const runId = sha256(plan.parent + job.slot).slice(0, 32);
      const task = manifest.tasks.find(task => task.id === job.task)!;
      const faulty = job.model === "shortcut";
      const single = direct.has(task.id) || (job.model === change && change === task.id) || faulty;
      const observed = await withScratch("attempt", ({ path }) => attempt(task, runId, single, faulty, join(path, "index")));
      if (job.model === plan.subject.model && !tried.has(task.id)) {
        const planning = observed.steps.filter(step => step.endsWith("-plan")).length;
        if (planning) opportunities.set(task.id, planning);
      }
      event.attempts.push({ runId, slot: job.slot, ...observed });
      for (const step of observed.steps) meter.charges.push({
        slot: job.slot, runId, candidate: observed.candidate, step, model: job.model, microUsd: 1000,
      });
    }
    const receipt = await compete(league, event, meter);
    if (receipt.next.model === change) direct.add(change);
    decisions.push({ change, parent: plan.parent, next: receipt.next, failures: receipt.failures,
      steps: meter.charges.length, direct: [...direct] });
    change = [...opportunities].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  }
  return { pricing: manifest.pricing, billedUsd: null, decisions };
}

type Attempt = Parameters<typeof compete>[1]["attempts"][number];
type Charge = Parameters<typeof compete>[2]["charges"][number];

if (import.meta.main) console.log(stableJson(await learn(process.argv[2])));
