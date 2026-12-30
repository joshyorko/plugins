export const title = "Two releases compete for the same benchmark record";
export function state(v) {
  const phases = Object.values(v.phase);
  if (v.receipts.length > 1) return "Two conflicting records";
  if (v.receipts.length === 1) {
    if (phases.includes("stale")) return "Other release must rebase";
    return v.wins.includes(v.receipts[0]) ? "New lab incumbent" : "Incumbent retained";
  }
  return ["Two releases submitted", "One release assessed", "Both releases assessed"][phases.filter(p => p === "assessed").length];
}
export function step(action, before, after) {
  if (action === "Assess") return "score the paired tasks";
  if (action === "Record") return after.wins.includes(after.receipts[0]) ? "record a verified gain" : "record a rejection";
  if (action === "Conflict") return "detect a stale predecessor";
  return "reread the same receipt";
}
export const group = v => !v.receipts.length ? "review" : v.wins.includes(v.receipts[0]) ? "success" : "held";
export const colors = {review:"blue", success:"teal", held:"orange"};
