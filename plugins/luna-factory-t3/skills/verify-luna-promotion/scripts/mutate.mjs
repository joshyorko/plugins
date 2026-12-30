#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const plugin = resolve(import.meta.dirname, "../../..");
const original = await readFile(join(plugin, "eval/promotion.ts"), "utf8");
const mutations = [
  ["Coverage", "if (lost.length)", "if (false)"],
  ["Priced", "cost = NaN;", "cost += 1;"],
  ["StrictGain", "proposed > previous", "proposed >= previous"],
  ["SingleSuccessor", "await link(path, dest);", "await writeFile(dest, data);"],
];
const dir = await mkdtemp(join(tmpdir(), "promotion-proof-"));
try {
  for (const path of ["eval", "tests", "workflows/v2"]) await mkdir(join(dir, path), { recursive: true });
  for (const path of ["workflows/v2/git.ts", "tests/promotion.test.ts"]) {
    await copyFile(join(plugin, path), join(dir, path));
  }
  for (const [name, from, to] of [...mutations, ["Restored", "", ""]]) {
    if (from) assert.equal(original.split(from).length, 2, "Refresh mutation " + name);
    await writeFile(join(dir, "eval/promotion.ts"), original.replace(from, to));
    const run = spawnSync(process.execPath, ["--test", "--test-isolation=none", "--test-reporter=tap",
      "tests/promotion.test.ts"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    if (run.error) throw run.error;
    assert.equal(run.status, from ? 1 : 0, run.stdout + run.stderr);
    assert.match(run.stdout, /# tests 3\b/);
    if (from) assert.match(run.stdout, /ERR_ASSERTION/);
    console.log(name, from ? "caught" : "passed");
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
