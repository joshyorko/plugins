export const title = "Restart with one reviewer slot left";
export function state(v) {
  if (v.publication === 2) return "Published twice";
  if (v.calls === 2) return "Two reviews billed";
  if (v.ack) return "Staged once";
  if (v.publication) return "Staged, acknowledgment missing";
  if (!v.current) return "Stale, no publication";
  if (v.decision === "blocked") return "Blocked";
  if (v.decision === "accepted") return "Approved for staging";
  if (v.turn === "pass") return "Reviewer passed";
  if (v.turn === "failed") return "Reviewer failure recorded";
  if (v.turn === "pending") return "Wait for the original turn";
  return v.readers.length ? "Recovery requested" : "Verified commit";
}
export function step(action, from, to) {
  return { Observe:"read the journal", Reserve:"claim the only review", Complete:to.turn === "pass" ? "review passes" : "review fails",
    LateWorker:"late result cannot override the checkpoint", Checkpoint:"record the decision", Replace:"the pin changes", Publish:"commit Git refs", Acknowledge:"confirm existing refs",
    Crash:"lose temporary state" }[action] ?? "no new work";
}
export const group = v => !v.current || v.decision === "blocked" ? "held" : v.publication ? "staged" : "working";
export const colors = {working:"blue", held:"orange", staged:"teal"};
