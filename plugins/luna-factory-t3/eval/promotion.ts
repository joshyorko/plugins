import { link, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { digestPattern, requireCondition, sha256, stableJson } from "../workflows/v2/git.ts";

export type Subject = { suite: string; generation: number; model: string };
export type Result = {
  id: string;
  contract: string;
  verified: boolean;
  proof: string;
  microUsd: number | null;
};

function summarize(rows: readonly Result[]) {
  let cost = 0;
  for (const { microUsd } of rows) {
    if (microUsd === null || !Number.isSafeInteger(microUsd) || microUsd < 0) {
      cost = NaN;
      break;
    }
    cost += microUsd;
  }
  const microUsd = Number.isSafeInteger(cost) ? cost : null;
  const verified = rows.filter(row => row.verified).length;
  return { verified, microUsd, outcomesPerDollar: microUsd ? verified * 1_000_000 / microUsd : null };
}

export function decide(before: readonly Result[], after: readonly Result[], minimumBps: number) {
  requireCondition(Number.isSafeInteger(minimumBps) && minimumBps >= 0, "Invalid improvement floor.");
  const digest = (value: string) => typeof value === "string" && digestPattern.test(value);
  const valid = (row: Result) => typeof row.id === "string" && row.id.length > 0 &&
    typeof row.verified === "boolean" && digest(row.proof) && digest(row.contract);
  requireCondition(before.length > 0 && before.length === after.length &&
    new Set(before.map(x => x.id)).size === before.length && before.every((x, i) =>
      valid(x) && valid(after[i]) && x.id === after[i].id && x.contract === after[i].contract),
  "Expected one result for each frozen task in order.");
  const incumbent = summarize(before), challenger = summarize(after);
  const a = incumbent.microUsd, b = challenger.microUsd;
  const lost = before.filter((row, i) => row.verified && !after[i].verified).map(row => row.id);
  let reason = "no-gain";
  if (lost.length) reason = "regression";
  else if (a === null || b === null) reason = "unpriced";
  else if (!a || !b) reason = "zero-denominator";
  else {
    const proposed = BigInt(challenger.verified) * BigInt(a);
    const previous = BigInt(incumbent.verified) * BigInt(b);
    if (proposed > previous && (proposed - previous) * 10_000n >= previous * BigInt(minimumBps)) reason = "improved";
  }
  return { incumbent, challenger, lost, reason };
}

export function successor(subject: Subject, model: string, verdict: ReturnType<typeof decide>): Subject {
  requireCondition(digestPattern.test(subject.suite) && Number.isSafeInteger(subject.generation + 1) &&
    subject.generation >= 0 && model.trim().length > 0 && model !== subject.model, "Invalid competition identity.");
  return verdict.reason === "improved"
    ? { suite: subject.suite, generation: subject.generation + 1, model } : subject;
}

// One immutable successor per predecessor. A hard link publishes the complete
// receipt without overwriting a competing run or relying on a process lock.
export async function publish(directory: string, predecessor: string, record: unknown) {
  requireCondition(digestPattern.test(predecessor), "Expected the exact predecessor receipt.");
  const data = stableJson(record) + "\n";
  const dest = join(directory, predecessor + ".json");
  const tmp = await mkdtemp(join(directory, ".pending-"));
  try {
    const path = join(tmp, "receipt");
    await writeFile(path, data, { mode: 0o600, flush: true });
    try {
      await link(path, dest);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      requireCondition(await readFile(dest, "utf8") === data, "Stale predecessor. Read the current incumbent.");
    }
    return sha256(data);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
