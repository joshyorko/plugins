import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const repo = resolve(import.meta.dirname, "../../..");
const installer = join(repo, "plugins/luna-factory-t3/install.sh");
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

test("installs the selected commit's V1, V2 and opt-in V3 with their canonical assets", async () => {
  const root = await mkdtemp(join(tmpdir(), "luna-factory-install-"));
  const workflows = join(root, "workflows");
  const skill = join(root, "skill");
  const policy = join(workflows, "luna-factory-policy");
  const env = { ...process.env, T3CODE_WORKFLOWS: workflows, LUNA_FACTORY_T3_SKILL_DIR: skill };

  try {
    const output = execFileSync("bash", [installer, revision], { cwd: repo, env, encoding: "utf8" });
    assert.match(output, new RegExp(revision));

    const installedAssets: Record<string, string> = {
      "luna-factory.ts": "plugins/luna-factory-t3/workflows/luna-factory.ts",
      "luna-factory-v2.ts": "plugins/luna-factory-t3/workflows/luna-factory-v2.ts",
      "v3/engine.ts": "plugins/luna-factory-t3/workflows/v3/engine.ts",
      "v2/git.ts": "plugins/luna-factory-t3/workflows/v2/git.ts",
      "v2/scratch.ts": "plugins/luna-factory-t3/workflows/v2/scratch.ts",
      "v2/proof.ts": "plugins/luna-factory-t3/workflows/v2/proof.ts",
      "v2/checks.ts": "plugins/luna-factory-t3/workflows/v2/checks.ts",
      "v2/convergence.ts": "plugins/luna-factory-t3/workflows/v2/convergence.ts",
      "v2/candidate.ts": "plugins/luna-factory-t3/workflows/v2/candidate.ts",
      "v2/review.ts": "plugins/luna-factory-t3/workflows/v2/review.ts",
      "v2/repository.ts": "plugins/luna-factory-t3/workflows/v2/repository.ts",
    };
    for (const [destination, source] of Object.entries(installedAssets)) {
      assert.equal(await readFile(join(workflows, destination), "utf8"), execFileSync("git", ["show", `${revision}:${source}`], { cwd: repo, encoding: "utf8" }));
    }

    assert.equal(await readFile(join(skill, "SKILL.md"), "utf8"), execFileSync("git", ["show", `${revision}:plugins/luna-factory-t3/skills/luna-factory-t3/SKILL.md`], { cwd: repo, encoding: "utf8" }));
    assert.equal(await readFile(join(policy, "SKILL.md"), "utf8"), execFileSync("git", ["show", `${revision}:plugins/luna-factory/skills/luna-factory/SKILL.md`], { cwd: repo, encoding: "utf8" }));
    assert.equal(await readFile(join(policy, "references/routing-and-evidence.md"), "utf8"), execFileSync("git", ["show", `${revision}:plugins/luna-factory/skills/luna-factory/references/routing-and-evidence.md`], { cwd: repo, encoding: "utf8" }));

    const legacy = await readFile(join(workflows, "luna-factory.ts"), "utf8");
    const v2 = await readFile(join(workflows, "luna-factory-v2.ts"), "utf8");
    assert.match(legacy, /workflow\("luna-factory",\s*\{\s*version:\s*1\b/);
    assert.match(v2, /workflow\("luna-factory",\s*\{\s*version:\s*2\b/);
    assert.match(v2, /workflow\("luna-factory-v2",\s*\{\s*version:\s*2\b/);

    assert.match(v2, /workflow\("luna-factory-v3",\s*\{\s*version:\s*3\b/);

    const unsupported = spawnSync("bash", [installer, "--v2"], { cwd: repo, env, encoding: "utf8" });
    assert.equal(unsupported.status, 2, unsupported.stderr);
    const installedSkill = await readFile(join(skill, "SKILL.md"), "utf8");
    const installed = await import(join(workflows, "v2/checks.ts"));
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
    assert.match(installedSkill, /t3 workflow start luna-factory --key/);
    assert.match(installedSkill, /t3 workflow start luna-factory-v3 --key/);
    for (const option of ["directFirst", "maxAgentSteps", "reviewPacket", "reviewChecks",
      "maxNoImprovementRounds", "stageBestOnExit", "checkTimeoutMs", "reviewTimeoutMinutes", "stop-after-round"]) {
      assert.ok(installedSkill.includes(option), option);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
