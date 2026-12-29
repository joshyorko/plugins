import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { decideReview, isReview } from "./candidate.ts";
import { objectId, runIdPattern } from "./git.ts";

const exec = promisify(execFile);

async function completedReview(runId: string, id: string) {
  const { stdout } = await exec("t3", ["workflow", "show", runId, "--json"], { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 });
  const response: unknown = JSON.parse(stdout);
  if (typeof response !== "object" || response === null || !("run" in response)) {
    throw new Error("T3 did not return a workflow run.");
  }
  const { run } = response;
  if (typeof run !== "object" || run === null || !("runId" in run && "status" in run && "workflow" in run &&
    "version" in run && "result" in run) || run.runId !== runId || run.status !== "completed" ||
    !((run.workflow === "luna-factory" && run.version === 2) ||
      (run.workflow === "luna-factory-v3" && run.version === 3))) {
    throw new Error("Keep requires the completed native Luna Factory review run.");
  }
  const { result } = run;
  if (typeof result !== "object" || result === null || !("result" in result && "review" in result) || result.result !== "review") {
    throw new Error("The native run did not return a review.");
  }
  const { review } = result;
  if (typeof review !== "object" || review === null || !("id" in review && "record" in review) ||
    review.id !== id || !isReview(review.record)) {
    throw new Error("The native run does not match the exact requested review.");
  }
  return review.record;
}

try {
  const [action, runId, id] = process.argv.slice(2);
  if (process.argv.length !== 5 || (action !== "keep" && action !== "discard") ||
    !runIdPattern.test(runId ?? "") || !objectId.test(id ?? "")) {
    throw new Error("Usage from the Git project root: node review.ts keep|discard <run-id> <review-object-id>");
  }
  const project = await realpath(process.cwd());
  const decision = action === "keep"
    ? { kind: action, completedReview: await completedReview(runId, id) }
    : { kind: action };
  process.stdout.write(JSON.stringify(await decideReview(project, runId, id, decision)) + "\n");
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
}
