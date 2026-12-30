import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decide, publish, successor, type Result } from "../eval/promotion.ts";
import { sha256 } from "../workflows/lib/git.ts";

const base = { suite: sha256("fixture"), generation: 1, model: "initial" };
const row = (id: string, verified: boolean, microUsd: number | null): Result =>
  ({ id, verified, microUsd, contract: sha256(id), proof: sha256(id + verified) });

test("every two-task result preserves prior successes and strictly improves verified outcomes per dollar", () => {
  const options = [0, 1, 2, 3];
  const rows = (bits: number, amount: number | null) =>
    [row("a", !!(bits & 1), amount), row("b", !!(bits & 2), 0)];
  for (const before of options) for (const after of options) {
    for (const a of [...options, null]) for (const b of [...options, null]) {
      const expected = a && b && (before & after) === before &&
        [0, 1, 1, 2][after] / b > [0, 1, 1, 2][before] / a;
      const verdict = decide(rows(before, a), rows(after, b), 0);
      const next = successor(base, "challenger", verdict);
      assert.deepEqual(next, expected ? { ...base, model: "challenger", generation: 2 } : base,
        JSON.stringify({ before, after, a, b, verdict }));
    }
  }
});

test("cost includes failed work and the threshold is exact, even above floating-point product precision", () => {
  const before = [row("change", true, 100), row("failure", false, 5)];
  const challenger = [row("change", true, 50), row("failure", false, 50)];
  assert.equal(decide(before, challenger, 500).reason, "improved");
  assert.equal(decide(before, challenger, 501).reason, "no-gain");
  assert.equal(decide(before, [row("change", true, 1), row("failure", false, null)], 0).reason, "unpriced");
  const large = Number.MAX_SAFE_INTEGER;
  assert.equal(decide([row("a", true, large)], [row("a", true, large - 1)], 0).reason, "improved");
  assert.equal(decide(before, [row("change", true, large), row("failure", false, 1)], 0).reason, "unpriced");
  assert.throws(() => decide(before, [challenger[0]], 0));
  assert.throws(() => decide(before, [...challenger].reverse(), 0));
  assert.throws(() => decide(before, [{ ...challenger[0], contract: sha256("other") }, challenger[1]], 0));
});

test("two competing records have one winner, and an interrupted caller can read the exact receipt again", async t => {
  const dir = await mkdtemp(join(tmpdir(), "luna-publish-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = sha256("predecessor");
  const results = await Promise.allSettled(["a", "b"].map(model => publish(dir, key, { model })));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const file = join(dir, key + ".json");
  const original = await readFile(file, "utf8");
  const record = JSON.parse(original);
  assert.equal(await publish(dir, key, record), sha256(original));
  await assert.rejects(publish(dir, key, { model: "late" }), /Stale/);
  assert.equal(await readFile(file, "utf8"), original);
  assert.deepEqual(await readdir(dir), [key + ".json"]);
});
