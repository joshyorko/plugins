import type { DatabaseSync } from "node:sqlite";
import { matchesChecks, type ApprovedChecksResult } from "./checks.ts";
import { completeOutput, repairDiagnostic } from "./engine.ts";
import { digestPattern, gitLine, idPattern, objectId, requireCondition, runIdPattern, sha256, stableJson } from "./git.ts";
import { capturePatch, packetEvidence, renderPacket, reviewBrief } from "./packet.ts";
import { failedGeneration, hostDatabase } from "./registration.ts";
import { revalidateSubject } from "./repository.ts";

type Citation = { owner: string; commit: string; criterion: string; check: string; veto: string };
export const disputeKey = (owner: string) => "luna-factory-t3/" + owner + "/historical-check-dispute";

// Accept only a legacy, acknowledged packet in which a veto cites a measurement
// from the failed predecessor. This proves eligibility for review, never acceptance.
async function inspect(db: DatabaseSync, citation: Citation, completedAttempt?: string) {
  const { owner, commit, criterion, check, veto } = citation;
  requireCondition(runIdPattern.test(owner) && objectId.test(commit) && /^A[1-8]$/.test(criterion) &&
    idPattern.test(check) && digestPattern.test(veto), "Expected owner, commit, criterion, check and veto digest.");
  const run = db.prepare(`SELECT input_json,result_json FROM workflow_runs WHERE run_id=? AND workflow='luna-factory-t3'
    AND version=3 AND status='completed' AND ended_at IS NOT NULL AND pauses=0`).get(owner);
  requireCondition(run, "Disputed run is not terminal.");
  const previous = JSON.parse(String(run.input_json));
  const { input, strategy } = previous;
  const { project, logicalKey, base, objective, acceptance, checks, generation } = input;
  const { retryOf, ...settings } = strategy;
  const authority = sha256(stableJson({ version: 3, value: input, strategy }));
  requireCondition(strategy.mode === "feature" && strategy.candidates === 1 && strategy.maxRounds === 1 &&
    strategy.directFirst === true && strategy.maxAgentSteps === 2 && !strategy.dispute && runIdPattern.test(retryOf) &&
    strategy.reviewPacket === true && strategy.reviewChecks?.includes(check) && strategy.repairChecks?.includes(check) &&
    stableJson(JSON.parse(String(run.result_json))) === stableJson({ result: "exhausted", termination: "exhausted",
      incumbent: base, rounds: 1, agentSteps: 2 }), "Expected a single rejected direct repair with selected host evidence.");
  const key = "luna-factory/candidate/" + sha256(stableJson([project, logicalKey]));
  const entry = (name: string) => JSON.parse(String(db.prepare("SELECT value_json FROM workflow_store WHERE key=?").get(name)?.value_json));
  requireCondition(db.prepare("SELECT 1 FROM projection_projects WHERE workspace_root=? AND deleted_at IS NULL AND archived_at IS NULL").get(project)
    && stableJson(entry(key)) === stableJson({ runId: owner, authority }), "Project registration or objective owner changed.");
  const rows = db.prepare("SELECT name,kind,status,attempts,thread_id,turn_id,result_json FROM workflow_steps WHERE run_id=?").all(owner);
  const steps = new Map(rows.map(row => [row.name, row]));
  const writer = steps.get("r1-1-batch-1"), reviewer = steps.get("r1-1-review");
  requireCondition(rows.length === 12 && writer?.thread_id && reviewer?.thread_id && writer.turn_id && reviewer.turn_id &&
    writer.thread_id !== reviewer.thread_id && writer.turn_id !== reviewer.turn_id &&
    rows.every(s => s.status === "completed" && s.attempts === 1 && s.result_json !== null &&
      s.kind === (s === writer || s === reviewer ? "agent" : "step")), "Missing independent review or ambiguous attempts.");
  const read = (name: string) => JSON.parse(String(steps.get(name)?.result_json));
  const done = (name: string) => {
    const item = read(name);
    requireCondition(item?.outcome === "done", "Missing completed " + name + ".");
    return item.value;
  };
  const frozen = done("freeze"), subject = done("r1-1-proof");
  const parent = read("registration");
  requireCondition(frozen.currentEvidence === undefined && frozen.boundedReview === true && frozen.directFirst === true &&
    frozen.authority === authority && frozen.project === project && frozen.base === base && frozen.generation === generation &&
    stableJson(frozen.paths) === stableJson(input.authorizedWritePaths) && parent?.runId === retryOf &&
    read("reserve") === true && read("before-start") === false && read("r1-admit") === false &&
    read("r1-checkpoint") === false && read("r1-1-batch-1").status === "prepared" &&
    done("r1-1-batch-1-receive") === commit && subject.status === "pass" && subject.commit === commit &&
    steps.has("r1-1-patch"), "Not the pinned legacy repair.");
  const receipt = entry("luna-factory-t3/" + owner + "/rounds/1");
  const round = JSON.parse(receipt), decision = round.decisions[0], review = read("r1-1-review");
  requireCondition(round.runId === owner && round.authority === authority && round.round === 1 &&
    round.previous === base && round.incumbent === base && round.selected === null && round.decisions.length === 1 &&
    stableJson(round.charges.map((c: any) => c.step)) === stableJson([writer.name, reviewer.name]) &&
    decision.status === "rejected" && decision.commit === commit && decision.tree === subject.tree && !decision.verification &&
    decision.failure === veto && sha256(stableJson(review.criteria)) === veto && review.head === commit &&
    review.criteria.length === acceptance.length && review.criteria.every((c: any, i: number) => c.id === acceptance[i].id &&
      c.status === (c.id === criterion ? "fail" : "pass") && c.evidence.trim() && c.evidence.length <= 1000),
    "The original charge, subject or veto differs.");
  const failed = review.criteria.find((c: any) => c.id === criterion);
  requireCondition(failed && decision.reason === (criterion + " " + failed.evidence).slice(0, 1000), "Missing disputed criterion.");
  const host: ApprovedChecksResult = done("r1-1-check");
  const outputs = host.checks.filter(c => strategy.reviewChecks.includes(c.id));
  requireCondition(host.status === "pass" && matchesChecks(commit, checks, host) &&
    outputs.length === strategy.reviewChecks.length && outputs.every(c => c.outputExcerpt && completeOutput(c)),
    "The disputed attempt lacks complete passing host evidence.");

  requireCondition(await failedGeneration(db, frozen, key, parent, previous), "Cannot verify the failed predecessor.");
  const prior = JSON.parse(entry("luna-factory-t3/" + retryOf + "/rounds/1")).decisions[0];
  const priorChecks = JSON.parse(String(db.prepare("SELECT result_json FROM workflow_steps WHERE run_id=? AND name='r1-1-check'")
    .get(retryOf)?.result_json)).value;
  const priorFailure = priorChecks.checks.find((item: any) => item.id === check && item.status === "false");
  const diagnostic = priorFailure && repairDiagnostic(priorFailure);
  const measurements: string[] = diagnostic?.match(/\b[0-9]+ [a-zA-Z]+\b/g) ?? [];
  requireCondition(objectId.test(prior.commit) && prior.commit !== commit && objective.includes(prior.commit) &&
    measurements.some(text => objective.includes(text) && failed.evidence.includes(text) &&
      !stableJson(acceptance).includes(text) && !outputs.some(c => c.outputExcerpt.includes(text))),
    "No prior-only measured failure cited by the veto.");

  const refs = ["reviews", "candidates", "kept", "discarded"].map(k => "refs/luna-factory/" + k + "/" + owner);
  requireCondition(!await gitLine(project, ["for-each-ref", "--format=%(refname)", ...refs, "refs/heads/luna-factory/" + owner]) &&
    await gitLine(project, ["rev-parse", "--verify", "refs/luna-factory/progress/" + owner + "/r1-1-verify"]) === commit,
    "Original candidate is no longer pinned or already staged.");
  await revalidateSubject(frozen, subject, input.predicates ?? []);
  // The projected patch step can be clipped. Rebuild from Git and compare
  // every byte with the delivered message and the reviewer's acknowledgment.
  const goal = JSON.stringify({ objective, criteria: acceptance, mode: strategy.mode });
  const prefix = reviewBrief(base, commit, goal, host, "") + packetEvidence(outputs, false);
  const patch = await capturePatch(project, base, commit, prefix);
  const packet = renderPacket(prefix, base, commit, patch);
  const messages = db.prepare(`SELECT json_extract(payload_json,'$.text') AS brief FROM orchestration_v2_projection_turn_items
    WHERE thread_id=? AND run_id=? AND type='user_message'`).all(reviewer.thread_id, reviewer.turn_id);
  requireCondition(decision.patch === patch.digest && packet.receipt && review.packetSha256 === packet.receipt &&
    messages.length === 1 && messages[0].brief === packet.brief, "Original full packet or acknowledgment changed.");
  if (completedAttempt !== undefined) {
    const agents = db.prepare(`SELECT name,status,attempts,thread_id,turn_id FROM workflow_steps
      WHERE run_id=? AND kind='agent'`).all(completedAttempt);
    const [fresh] = agents;
    requireCondition(agents.length === 1 && fresh.name === "r1-1-review" && fresh.status === "completed" &&
      fresh.attempts === 1 && fresh.thread_id && fresh.turn_id &&
      ![writer.thread_id, reviewer.thread_id].includes(fresh.thread_id) &&
      ![writer.turn_id, reviewer.turn_id].includes(fresh.turn_id), "Expected one fresh independent reviewer attempt.");
  }
  const dispute = { owner, commit, criterion, check, veto, authority, checkpoint: sha256(receipt), packet: packet.receipt, patch: patch.digest,
    evidence: sha256(stableJson({ parent, prior, priorChecks, frozen, subject, host, writer, reviewer })) };
  return { subject, payload: { input, strategy: { ...settings, maxAgentSteps: 1, dispute } } };
}

export async function inspectDispute(citation: Citation, completedAttempt?: string) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(hostDatabase(), { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    return await inspect(db, citation, completedAttempt);
  } finally { db.close(); }
}

// Preparing a payload neither reserves the review nor starts an agent.
if (import.meta.main) {
  const [owner, commit, criterion, check, veto] = process.argv.slice(2);
  if (process.argv.length !== 7) throw Error("Usage: node dispute.ts <owner> <commit> <criterion> <check> <veto-sha256>");
  inspectDispute({ owner, commit, criterion, check, veto }).then(({ payload }) => {
    process.stdout.write(JSON.stringify(payload) + "\n");
  }).catch(error => { process.stderr.write(error.message + "\n"); process.exitCode = 1; });
}
