import { constants } from "node:fs";
import { lstat, mkdtemp, open, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Scratch = Readonly<{
  path: string;
  env: Readonly<Record<"TMPDIR" | "TMP" | "TEMP" | "TEMPDIR", string>>;
  present: () => Promise<boolean>;
}>;

// Only the allocator can remove a leaf. Keep its inode pinned across child execution.
export async function withScratch<T>(purpose: string, use: (scratch: Scratch) => Promise<T> | T, parent = tmpdir()): Promise<T> {
  if (!/^[a-z][a-z0-9-]*$/.test(purpose)) throw new TypeError("Invalid scratch purpose.");
  const path = await mkdtemp(join(await realpath(parent), "luna-" + purpose + "-"));
  const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const owner = await handle.stat({ bigint: true });
    const present = async () => {
      const current = await lstat(path, { bigint: true }).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!current) return false;
      if (!current.isDirectory() || current.dev !== owner.dev || current.ino !== owner.ino) {
        throw new Error("Scratch directory replaced. Refusing cleanup.");
      }
      return true;
    };
    try {
      return await use({ path, env: { TMPDIR: path, TMP: path, TEMP: path, TEMPDIR: path }, present });
    } finally {
      if (await present()) await rm(path, { recursive: true, force: true });
    }
  } finally {
    await handle.close();
  }
}
