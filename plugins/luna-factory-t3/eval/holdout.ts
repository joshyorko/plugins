import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { isReview } from "../workflows/v2/candidate.ts";
import { gitBuffer, gitLine, objectId, runIdPattern, sha256, stableJson } from "../workflows/v2/git.ts";
import { adversarial, controls, workload, type Scenario } from "./world.ts";

const pkg = "plugins/luna-factory-t3";
const allowed = ["workflows/luna-factory-v2.ts", "workflows/v3/engine.ts"];
const cases = [...workload, ...controls, ...adversarial];
const fixtures = ["eval/replay.ts", "eval/world.ts"];
type Row = { kind: Scenario; seed: number; steps: number; briefBytes: number; outcome: string; contract: string };

async function verifierDigest() {
  return sha256(stableJson(await Promise.all(["holdout.ts", "world.ts", "replay.ts"]
    .map(file => readFile(join(import.meta.dirname, file), "utf8")))));
}

export async function freezeTrials(project: string, path: string) {
  const root = await realpath(project);
  assert.equal(await gitLine(root, ["rev-parse", "--show-toplevel"]), root);
  assert.equal(await gitLine(root, ["status", "--porcelain"]), "");
  const base = await gitLine(root, ["rev-parse", "HEAD"]);
  const seeds = new Set<number>();
  while (seeds.size < 5) seeds.add(randomInt(1000, 100_000_000));
  const data = stableJson({ base, cases, seeds: [...seeds], verifier: await verifierDigest() }) + "\n";
  await writeFile(path, data, { flag: "wx", mode: 0o600 });
  return sha256(data);
}

async function prepareArm(project: string, head: string, folder: string) {
  const paths = (await gitLine(project, ["ls-tree", "-r", "--name-only", head, "--", pkg + "/workflows"]))
    .split("\n").map(p => p.slice(pkg.length + 1));
  assert.ok(allowed.every(file => paths.includes(file)));
  for (const file of [...paths, ...fixtures]) {
    assert.match(file, /^(workflows|eval)\/(?:v[23]\/)?[a-z0-9-]+\.ts$/);
    const dest = join(folder, file);
    await mkdir(dirname(dest), { recursive: true });
    if (fixtures.includes(file)) await copyFile(join(import.meta.dirname, "..", file), dest);
    else await writeFile(dest, await gitBuffer(project, ["show", head + ":" + pkg + "/" + file]));
  }
}

async function sample(folder: string, seed: number): Promise<Row[]> {
  const url = pathToFileURL(join(folder, "eval/world.ts")).href;
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e",
    `import { suite } from ${JSON.stringify(url)};
     console.log(JSON.stringify(await suite(${JSON.stringify(cases)}, ${seed})))`],
  { cwd: folder, timeout: 180_000, env: { PATH: process.env.PATH, TMPDIR: folder, HOME: folder, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(stderr, "");
  const rows: Row[] = JSON.parse(stdout);
  assert.deepEqual(rows.map(r => r.kind), cases);
  assert.ok(rows.every(row => row.seed === seed && Number.isSafeInteger(row.steps) && row.steps >= 0));
  return rows;
}

export async function holdout(project: string, run: string, id: string, base: string, seeds: number[]) {
  assert.ok(runIdPattern.test(run) && objectId.test(id) && objectId.test(base));
  assert.ok(seeds.length >= 5 && seeds.length <= 30 && new Set(seeds).size === seeds.length &&
    seeds.every(n => Number.isSafeInteger(n) && n >= 1000 && n < 100_000_000));
  const git = (...args: string[]) => gitLine(project, args);
  assert.equal(await git("rev-parse", "refs/luna-factory/reviews/" + run), id);
  const review = JSON.parse(await git("cat-file", "blob", id));
  assert.ok(isReview(review) && "paths" in review && review.project === await realpath(project) &&
    review.runId === run && review.base === base);
  const head = review.commit;
  assert.equal(await git("rev-list", "--parents", "-n1", head), head + " " + base);
  assert.equal(await git("rev-parse", head + "^{tree}"), review.tree);
  const diff = (await git("diff", "--no-renames", "--name-only", base, head)).split("\n");
  assert.deepEqual(diff, review.paths);
  assert.ok(diff.length > 0 && diff.every(p => allowed.some(f => p === pkg + "/" + f)));
  const binding = async () => {
    assert.equal(await git("rev-parse", "refs/luna-factory/candidates/" + run), head);
    assert.equal(await git("rev-parse", review.sourceRef), base);
  };
  await binding();
  const root = await mkdtemp(join(tmpdir(), "factory-holdout-"));
  try {
    const baseline = join(root, "a"), challenger = join(root, "b");
    await prepareArm(project, base, baseline);
    await prepareArm(project, head, challenger);
    const trials = [];
    for (const [i, seed] of seeds.entries()) {
      const first = await sample(i % 2 ? challenger : baseline, seed);
      const second = await sample(i % 2 ? baseline : challenger, seed);
      const [a, b] = i % 2 ? [second, first] : [first, second];
      assert.deepEqual(a.map(x => [x.contract, x.outcome]), b.map(x => [x.contract, x.outcome]));
      const measured = (rows: Row[]) => rows.slice(0, workload.length).reduce((sum, row) => sum + row.steps, 0);
      trials.push({ seed, before: measured(a), after: measured(b), baseline: a, challenger: b });
    }
    await binding();
    const verifier = await verifierDigest();
    return { run, id, base, head, verifier, trials, costsUsd: null, controls: cases.length - workload.length,
      improved: trials.every(pair => pair.after < pair.before) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , project, run, review, contract] = process.argv;
  if (project === "freeze") {
    console.log(await freezeTrials(run, review));
  } else {
    const frozen = JSON.parse(await readFile(contract, "utf8"));
    assert.deepEqual(frozen.cases, cases);
    assert.equal(frozen.verifier, await verifierDigest(), "Evaluator changed after freeze.");
    const result = await holdout(project, run, review, frozen.base, frozen.seeds);
    console.log(JSON.stringify(result));
    if (!result.improved) process.exitCode = 1;
  }
}
