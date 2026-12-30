import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const repo = resolve(import.meta.dirname, "../../..");
const installer = join(repo, "plugins/luna-factory-t3/install.sh");
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

test("installs only the canonical Luna Factory T3 entrypoint and skill", async () => {
  const root = await mkdtemp(join(tmpdir(), "luna-factory-install-"));
  const workflows = join(root, "workflows");
  const skill = join(root, "skill");
  const env = { ...process.env, T3CODE_WORKFLOWS: workflows, LUNA_FACTORY_T3_SKILL_DIR: skill };

  try {
    const output = execFileSync("bash", [installer, revision], { cwd: repo, env, encoding: "utf8" });
    assert.match(output, new RegExp(revision));

    assert.deepEqual((await readdir(workflows)).sort(), ["lib", "luna-factory-t3.ts"]);
    const entry = await readFile(join(workflows, "luna-factory-t3.ts"), "utf8");
    assert.match(entry, /workflow\("luna-factory-t3",\s*\{\s*version:\s*3\b/);
    assert.equal(entry.match(/\bworkflow\(/g)?.length, 1);
    for (const file of ["luna-factory-t3.ts", ...(await readdir(join(workflows, "lib"))).map(name => "lib/" + name)]) {
      assert.equal(await readFile(join(workflows, file), "utf8"),
        execFileSync("git", ["show", revision + ":plugins/luna-factory-t3/workflows/" + file], {cwd: repo, encoding:"utf8"}));
    }
    const unsupported = spawnSync("bash", [installer, "--invalid"], { cwd: repo, env, encoding: "utf8" });
    assert.equal(unsupported.status, 2, unsupported.stderr);
    const installedSkill = await readFile(join(skill, "SKILL.md"), "utf8");
    const installed = await import(join(workflows, "lib/checks.ts"));
    const fixture = join(root, "fixture");
    execFileSync("git", ["init", "-qb", "main", "--template=", fixture]);
    execFileSync("git", ["-C", fixture, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
      "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "fixture"]);
    const base = execFileSync("git", ["-C", fixture, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const check = await installed.runApprovedChecks(fixture, base, [{
      id: "private-temp", argv: [process.execPath, "-e", "console.log(require('node:os').tmpdir())"],
    }]);
    assert.equal(check.status, "pass", check.reason);
    assert.notEqual(check.checks[0].outputExcerpt, tmpdir());
    await assert.rejects(readFile(check.checks[0].outputExcerpt), { code: "ENOENT" });
    assert.match(installedSkill, /t3 workflow start luna-factory-t3 --key/);
    for (const option of ["directFirst", "maxAgentSteps", "reviewPacket", "reviewChecks",
      "maxNoImprovementRounds", "stageBestOnExit", "checkTimeoutMs", "reviewTimeoutMinutes", "stop-after-round"]) {
      assert.ok(installedSkill.includes(option), option);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
