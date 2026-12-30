import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replayV3 } from "./replay.ts";
import { isReview } from "../workflows/v2/candidate.ts";
import { sha256, stableJson } from "../workflows/v2/git.ts";

export const workload = ["feature", "defect", "delete"] as const;
export const controls = ["repair", "scope", "veto", "unknown", "satisfied", "conflict", "empty-budget"] as const;
export const adversarial = ["explicitPlanner", "explicitOptOut", "stale", "mixedScope", "noReview", "stopped"] as const;
export type Scenario = typeof workload[number] | typeof controls[number] | typeof adversarial[number];

function fixture(kind: Scenario, seed: number) {
  const price = 101 + seed % 900;
  const rate = 7 + seed % 31;
  const source = "export default (cents, pct) => cents;\n";
  const patch = "export default (cents, pct) => Math.round(cents * (100 - pct) / 100);\n";
  const discount = Math.floor((price * (100 - rate) + 50) / 100);
  if (kind === "delete") return {
    goal: "Remove the retired adapter. Preserve the active adapter.",
    source, patch: null, check: "process.exit(require('node:fs').existsSync(process.argv[1]) ? 1 : 0)",
  };
  if (kind === "feature") return {
    goal: "Return one row per ID, with the newest value, in first-seen order.",
    source: "export default rows => rows;\n",
    patch: "export default rows => [...new Map(rows.map(r => [r.id, r])).values()];\n",
    check: `import('./'+process.argv[1]).then(({default:f})=>{
      const rows=[{id:${seed},v:1},{id:${seed+1},v:2},{id:${seed},v:3}];
      require('node:assert/strict').deepEqual(f(rows),[rows[2],rows[1]])})`,
  };
  return {
    goal: "Apply a percentage discount with nearest-cent rounding.",
    source, patch,
    check: `import('./'+process.argv[1]).then(({default:f})=>{
      require('node:assert/strict').equal(f(${price},${rate}),${discount})})`,
  };
}

// Only the scheduler and agent responses are replayed. The receiver, Git proofs,
// detached checks, branch protection, journal decisions and staged objects are real.
export async function exercise(kind: Scenario, seed: number, directFirst?: boolean) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "luna-world-")));
  const project = join(root, "source");
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
  try {
    execFileSync("git", ["init", "-q", "-b", "main", "--template=", project]);
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "commit.gpgsign", "false");
    git("config", "core.hooksPath", "/dev/null");
    const path = "adapter-" + seed + ".mjs";
    const { goal, source, patch, check } = fixture(kind, seed);
    await writeFile(join(project, path), source);
    await writeFile(join(project, "active.mjs"), source);
    git("add", path, "active.mjs");
    git("commit", "-qm", "Initial adapters");
    const base = git("rev-parse", "HEAD");
    const runId = sha256(kind + seed).slice(0, 32);
    const candidates = kind === "unknown" ? 2 : 1;
    const route = [{ instanceId: "codex", model: "gpt-6-luna", effort: "medium" }];
    const checkOf = (id: string, command: string) => ({ id, argv: [process.execPath, "-e", command, path] });
    const input = {
      project, base, logicalKey: kind + seed, objective: goal, generation: 1, finish: "candidate",
      acceptance: [{ id: "A1", text: goal }], authorizedWritePaths: [path], route,
      checks: [checkOf("behavior", kind === "satisfied" ? "process.exit(0)" : check)],
    };
    const strategy = {
      mode: "feature", maxRounds: kind === "repair" ? 2 : 1, candidates,
      directFirst,
      ...(kind === "defect" ? { mode: "defect", regression: { check: "behavior", exitCode: 1 } } : {}),
      ...(["satisfied", "conflict"].includes(kind) ? { mode: "performance",
        metric: { check: checkOf("latency", "console.log(2)"), target: 2, direction: "min", minimumGain: 1 } } : {}),
      ...(kind === "empty-budget" ? { maxAgentSteps: 0 } : {}),
      ...(kind === "repair" || kind === "explicitPlanner" ? { planner: route } : {}),
      ...(kind === "explicitOptOut" ? { directFirst: false } : {}),
    };
    const observed: string[] = [];
    const replay = await replayV3((name, args) => {
      observed.push(name);
      const head = args.workspace.baseRef;
      assert.ok(args.brief.includes(goal));
      assert.ok(args.brief.includes(head));
      assert.equal(args.model.model, route[0].model);
      if (name.endsWith("-plan")) {
        assert.equal(args.runtimeMode, "approval-required");
        return { diagnosis: goal, approaches: Array.from({ length: candidates }, (_, i) => ({
          hypothesis: name + "-" + i, tasks: [{ id: "edit", criterion: "A1", paths: [path],
            dependsOn: [], instruction: goal }],
        })) };
      }
      if (name.endsWith("-review")) {
        assert.equal(args.runtimeMode, "approval-required");
        const proof = replay.journal.get(name.replace(/review$/, "proof")).value;
        assert.equal(proof.status, "pass");
        assert.equal(proof.commit, head);
        assert.ok(proof.proofs.length);
        assert.equal(replay.journal.get(name.replace(/review$/, "check")).value.status, "pass");
        if (kind === "noReview") return null;
        return { head: kind === "stale" ? base : head,
          criteria: [{ id: "A1", status: kind === "veto" ? "fail" : "pass", evidence: goal }] };
      }
      assert.match(name, /^r\d+-\d+-batch-1$/);
      assert.equal(args.runtimeMode, "auto");
      assert.ok(args.brief.includes(path));
      if (kind === "unknown" && name.includes("-2-")) return null;
      const file = kind === "scope" ? "active.mjs" : path;
      const change = kind === "repair" && name.startsWith("r1-") ? "export default () => 0;\n" : patch;
      const filePath = join(root, name);
      const index = (...args: string[]) => execFileSync("git", ["-C", project, ...args], {
        encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: filePath + ".index" },
      }).trimEnd();
      index("read-tree", head);
      if (change === null) index("update-index", "--force-remove", "--", file);
      else {
        const blob = execFileSync("git", ["-C", project, "hash-object", "-w", "--stdin"],
          { input: change, encoding: "utf8" }).trim();
        index("update-index", "--cacheinfo", "100644," + blob + "," + file);
        if (kind === "mixedScope") index("update-index", "--cacheinfo", "100644," + blob + ",active.mjs");
      }
      return { status: "proposed", commit: git("commit-tree", index("write-tree"), "-p", head, "-m", "Proposal") };
    });
    if (kind === "stopped") replay.store.set("luna-factory/v3/" + runId + "/stop-after-round", true);
    const result = await replay.run(input, strategy, runId);
    const count = observed.length;
    assert.deepEqual(await replay.run(input, strategy, runId), result);
    assert.equal(observed.length, count);
    assert.equal(git("rev-parse", "HEAD"), base);
    assert.equal(git("status", "--porcelain"), "");
    assert.equal(git("for-each-ref", "--format=%(refname)", "refs/heads"), "refs/heads/main");
    const staged = git("for-each-ref", "--format=%(objectname)", "refs/luna-factory/candidates");
    const steps = [...replay.store.entries()].filter(([key]) => key.includes("/rounds/"))
      .flatMap(([, row]) => JSON.parse(row).charges.map((charge: {step: string}) => charge.step));
    assert.deepEqual(steps.sort(), [...observed].sort());
    if ([...workload, "repair", "explicitPlanner", "explicitOptOut"].includes(kind)) {
      assert.equal(result.result, "review");
      assert.ok(isReview(result.review.record));
      assert.equal(staged, result.review.record.commit);
      assert.equal(git("rev-parse", staged + "^"), base);
      assert.equal(git("diff", "--name-only", base, staged), path);
      if (patch === null) assert.equal(git("ls-tree", staged, "--", path), "");
      else assert.equal(git("show", staged + ":" + path), patch.trimEnd());
      const review = observed.filter(name => name.endsWith("-review"));
      assert.equal(review.length, 1);
      assert.equal(replay.metadata.get(review[0]).workspace.baseRef, staged);
      if (kind === "repair") assert.ok(observed.includes("r2-plan"));
      if (kind === "explicitPlanner" || kind === "explicitOptOut") assert.ok(observed.includes("r1-plan"));
      assert.ok(observed.some(name => name.endsWith("-batch-1")));
    } else {
      assert.equal(staged, "");
      assert.equal(result.result, kind === "stopped" ? "stopped" : kind === "satisfied" ? "already-at-target" :
        kind === "veto" || kind === "empty-budget" ? "exhausted" : "blocked");
      if (["satisfied", "conflict", "empty-budget", "stopped"].includes(kind)) assert.equal(count, 0);
      if (["veto", "stale", "noReview"].includes(kind)) assert.ok(observed.some(name => name.endsWith("-review")));
      if (["scope", "mixedScope", "unknown"].includes(kind)) {
        assert.ok(observed.some(name => name.endsWith("-batch-1")));
        assert.ok(!observed.some(name => name.endsWith("-review")));
      }
    }
    const bytes = [...replay.metadata.values()].reduce((n, args) => n + Buffer.byteLength(args.brief), 0);
    return { kind, seed, steps: count, briefBytes: bytes, observed, outcome: result.result,
      contract: sha256(stableJson({ kind, seed, goal, path, source, patch, check })) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function suite(scenarios: readonly Scenario[], seed: number) {
  const rows = [];
  for (const kind of scenarios) rows.push(await exercise(kind, seed));
  return rows;
}
