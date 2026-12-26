import { randomUUID } from "node:crypto";
import { readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const TEMPORARY_SUFFIX = ".tmp";

/** What a rename answers on Windows while another process has the target open. */
const BUSY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_ATTEMPTS = 5;
const FIRST_RETRY_MS = 10;

export interface ReplaceFileOptions {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => Promise<void>;
}

async function renameOver(
  from: string,
  to: string,
  { platform = process.platform, rename: move = rename }: ReplaceFileOptions,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await move(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (platform !== "win32" || !BUSY_CODES.has(code) || attempt >= RENAME_ATTEMPTS) throw err;
      await new Promise((resolve) => setTimeout(resolve, FIRST_RETRY_MS * 2 ** (attempt - 1)));
    }
  }
}

/**
 * Replaces a file in one step, with `0600`. Another process reads the old content or the new
 * one, never half of it: a write in place can be seen while it is empty, or while the end of
 * the old content still follows the new one.
 */
export async function replaceFile(
  path: string,
  content: string,
  options: ReplaceFileOptions = {},
): Promise<void> {
  const temporary = `${path}.${randomUUID()}${TEMPORARY_SUFFIX}`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await renameOver(temporary, path, options);
  } catch (err) {
    await rm(temporary, { force: true }).catch(() => {});
    throw err;
  }
}

/** Removes what `replaceFile` left beside `path` when its process was stopped halfway. */
export async function removeLeftovers(path: string): Promise<void> {
  const directory = dirname(path);
  const prefix = `${basename(path)}.`;
  const names = await readdir(directory).catch(() => []);
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && name.endsWith(TEMPORARY_SUFFIX))
      .map((name) => rm(join(directory, name), { force: true }).catch(() => {})),
  );
}
