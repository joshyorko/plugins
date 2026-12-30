import { runGit, sha256 } from "./git.ts";

// T3 enforces 120,000 characters per turn. Counting UTF-8 bytes also bounds
// worst-case byte tokens below half of Luna's default effective context.
export const turnBytes = 120_000;
export const inlineBytes = 16 * 1024;
export const capacityFailure = "Complete review exceeds 120,000 UTF-8 bytes including instructions and selected checks. Use authorized read-only inspection or separately reviewed scopes. No reviewer ran.";
export const textFailure = "Review requires a complete UTF-8 text diff. Use authorized read-only inspection for binary or invalid text.";
const trailer = "\nEnd of complete evidence. Copy this digest exactly into packetSha256: ";

type Patch = { base: string; head: string; bytes: number; digest: string; text: string };

export function renderPacket(prefix: string, base: string, head: string, patch: Patch) {
  if (base !== patch.base || head !== patch.head || !patch.text || patch.text.includes("\0") ||
      !patch.text.isWellFormed() || patch.bytes !== Buffer.byteLength(patch.text) || patch.digest !== sha256(patch.text)) {
    throw Error("Review patch changed or incomplete.");
  }
  const body = prefix + patch.text;
  const receipt = patch.bytes > inlineBytes ? sha256(body) : undefined;
  const brief = receipt ? body + trailer + receipt : body;
  if (Buffer.byteLength(brief) > turnBytes) throw Error(capacityFailure);
  return { brief, receipt };
}

export async function capturePatch(repo: string, base: string, head: string, prefix: string) {
  const result = await runGit(repo, ["diff", "--no-ext-diff", "--no-textconv", "--full-index",
    "--no-color", "--no-renames", "--text", base, head, "--"], { maxBuffer: turnBytes });
  if (result.failure === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw Error(capacityFailure);
  if (result.exitCode !== 0) throw Error("Git could not produce the complete review patch.");
  const bytes = result.stdout;
  if (!bytes.length || bytes.includes(0)) throw Error(textFailure);
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw Error(textFailure); }
  const patch = { base, head, bytes: bytes.length, digest: sha256(bytes), text };
  // Record capacity failures in the patch step, before a reviewer can start.
  renderPacket(prefix, base, head, patch);
  return patch;
}
