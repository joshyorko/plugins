import { execFileSync } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { objectId, sha256 } from "../workflows/v2/git.ts";

const pkg = "plugins/luna-factory-t3";
const files = [pkg + "/workflows", pkg + "/tests/v3.test.ts", pkg + "/eval/replay.ts", pkg + "/eval/world.ts"];

export async function prepare(directory: string, revision: string) {
  if (!objectId.test(revision)) throw Error("Supply an exact commit.");
  const source = resolve(import.meta.dirname, "../../..");
  const archive = execFileSync("git", ["-C", source, "archive", revision, "--", ...files]);
  await mkdir(directory, { mode: 0o700 });
  const project = await realpath(directory);
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
  execFileSync("tar", ["-x", "-C", project], { input: archive });
  git("init", "-qb", "main", "--template=");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "commit.gpgsign", "false");
  git("config", "user.name", "Luna Lab");
  git("config", "user.email", "lab@example.invalid");
  const header = 'import { suite, controls, workload } from "./' + pkg + '/eval/world.ts";\n';
  const entry = pkg + "/workflows/luna-factory-v2.ts";
  const marker = "const strategySchema =";
  const prefix = (await readFile(join(project, entry), "utf8")).split(marker);
  if (prefix.length !== 2) throw Error("Cannot pin the V2 implementation boundary.");
  await writeFile(project + "/verify.mjs", header + [
    'import { readFileSync } from "node:fs";',
    'import { createHash } from "node:crypto";',
    'import assert from "node:assert/strict";',
    `const prefix = readFileSync("${entry}", "utf8").split("${marker}");`,
    'assert.equal(prefix.length, 2);',
    `assert.equal(createHash("sha256").update(prefix[0]).digest("hex"), "${sha256(prefix[0])}");`,
    'const checks = await suite(controls, 151);',
    'const jobs = await suite(workload, 151);',
    'console.log(JSON.stringify({ source: "Frozen replay. Scheduler and agent replies simulated.",',
    '  invariants: "Unchanged V2 prefix. For each job the observer checked a Git writer change, receiver proof, public checks before independent review of the exact staged head, no new branch and identical replay. All observed agent steps matched ledger entries.",',
    '  jobs: jobs.map(({kind, observed, outcome}) => ({kind, observed, outcome})),',
    '  controls: checks.map(({kind, outcome}) => [kind, outcome]) }));',
    "",
  ].join("\n"));
  await writeFile(project + "/measure.mjs", header +
    'console.log((await suite(workload, 151)).reduce((n, r) => n + r.steps, 0));\n');
  git("add", "--", ...files, "verify.mjs", "measure.mjs");
  git("commit", "-qm", "Freeze factory workload from " + revision);
  const base = git("rev-parse", "HEAD");
  const allowed = [pkg + "/workflows/luna-factory-v2.ts", pkg + "/workflows/v3/engine.ts"];
  const logicalKey = "factory-" + base.slice(0, 20);
  const route = [{ instanceId: "codex", model: "gpt-6-luna", effort: "high" }];
  return {
    input: {
      project, base, logicalKey, generation: 1, finish: "candidate", route,
      objective: "Reduce real V3 agent dispatches for routine, fully specified repository changes. " +
        "One approach, one task owning both files. Workload is a single-candidate, single-file feature, reproduced defect and deletion. " +
        "Investigate when planning is redundant. Preserve explicit planner and directFirst choices, retries and every independent review. " +
        "Measure only actual dispatches on identical successful work. Never special-case the fixture, tests, model, prompts or filenames.",
      acceptance: [
        { id: "A1", text: "Reduce dispatches on the frozen workload by a general V3 change. Every outcome still has a real writer, proof, checks, and a separate exact-head reviewer." },
        { id: "A2", text: "Respect explicit planner selection and opt-outs. Preserve budget, multi-candidate isolation, repair and all scope and stop gates. Never treat unknown or veto as success." },
        { id: "A3", text: "No fixture detection, fake charges, check suppression or metric edits. Every actual agent attempt still appears in its round ledger. V1 and V2 retain their behavior." },
      ],
      authorizedWritePaths: allowed,
      checks: [
        { id: "controls", argv: ["node", "verify.mjs"] },
        { id: "regression", argv: ["node", "--test", pkg + "/tests/v3.test.ts"] },
      ],
    },
    strategy: { mode: "performance", candidates: 1, maxRounds: 3, maxNoImprovementRounds: 2,
      directFirst: true, reviewPacket: true, reviewChecks: ["controls"],
      stageBestOnExit: true, checkTimeoutMs: 180000, reviewer: route, planner: route,
      metric: { direction: "min", target: 6, minimumGain: 1, check: { id: "dispatches", argv: ["node", "measure.mjs"] } } },
  };
}

if (import.meta.main) {
  const [, , directory, revision] = process.argv;
  if (!directory || !revision) throw Error("Usage: node eval/self-host.ts NEW_DIRECTORY SOURCE_COMMIT");
  console.log(JSON.stringify(await prepare(directory, revision)));
}
