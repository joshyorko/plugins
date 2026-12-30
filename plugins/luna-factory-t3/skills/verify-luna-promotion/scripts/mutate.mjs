#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withScratch } from "../../../workflows/lib/scratch.ts";

const plugin = resolve(import.meta.dirname, "../../..");
const original = await readFile(join(plugin, "eval/promotion.ts"), "utf8");
const mutations = [
  ["Coverage", "if (lost.length)", "if (false)"],
  ["Priced", "cost = NaN;", "cost += 1;"],
  ["StrictGain", "proposed > previous", "proposed >= previous"],
  ["SingleSuccessor", "await link(path, dest);", "await writeFile(dest, data);"],
];
await withScratch("promotion", async ({ path: dir }) => {
  for (const path of ["eval", "tests", "workflows/lib"]) await mkdir(join(dir, path), { recursive: true });
  for (const path of ["workflows/lib/git.ts", "workflows/lib/scratch.ts", "tests/promotion.test.ts"]) {
    await copyFile(join(plugin, path), join(dir, path));
  }
  for (const [name, from, to] of [...mutations, ["Restored", "", ""]]) {
    if (from) assert.equal(original.split(from).length, 2, "Refresh mutation " + name);
    await writeFile(join(dir, "eval/promotion.ts"), original.replace(from, to));
    const run = await withScratch("mutant", ({ env, path }) => spawnSync(process.execPath,
      ["--test", "--test-isolation=none", "--test-reporter=tap", "tests/promotion.test.ts"],
      { cwd: dir, env: { ...env, HOME: path, PATH: process.env.PATH }, encoding: "utf8", timeout: 30_000 }));
    if (run.error) throw run.error;
    assert.equal(run.status, from ? 1 : 0, run.stdout + run.stderr);
    assert.match(run.stdout, /# tests 3\b/);
    if (from) assert.match(run.stdout, /ERR_ASSERTION/);
    console.log(name, from ? "caught" : "passed");
  }
});
