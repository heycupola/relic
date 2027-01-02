import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getConfigDir, replaceFile } from "@repo/auth";
import type { AgentPass } from "@repo/tui/utils/agentPasses";

/**
 * What a running job pass shows to other processes of the same person. The pass itself is only in
 * the memory of the MCP server that asked for it, and that server never reads this file back, so
 * changing it changes nothing. It has no command, because arguments can contain secrets.
 */
export type PassStatus = AgentPass;

export const PASS_DIR = "agent-passes";
const PASS_ID = /^pass_[0-9a-f]{16}$/;
const STATUS_SUFFIX = ".json";
const END_SUFFIX = ".end";
const MAX_STATUS_BYTES = 256 * 1024;
/** Room for a command that has to be killed and for a database role that has to be dropped. */
const END_WAIT_MS = 10_000;
const END_POLL_MS = 100;

export function isPassId(value: string): boolean {
  return PASS_ID.test(value);
}

export function passDirectory(configDir = getConfigDir()): string {
  return join(configDir, PASS_DIR);
}

const statusPath = (directory: string, id: string) => join(directory, `${id}${STATUS_SUFFIX}`);
const endPath = (directory: string, id: string) => join(directory, `${id}${END_SUFFIX}`);

export async function writePassStatus(status: PassStatus, directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await replaceFile(statusPath(directory, status.id), `${JSON.stringify(status)}\n`);
}

export async function hasPassStatus(id: string, directory: string): Promise<boolean> {
  return Bun.file(statusPath(directory, id)).exists();
}

export async function removePassStatus(id: string, directory: string): Promise<void> {
  await rm(statusPath(directory, id), { force: true });
  await rm(endPath(directory, id), { force: true });
}

/** Whether somebody asked for the end of this pass. Ending is all that a file can do to a pass. */
export async function isEndRequested(id: string, directory: string): Promise<boolean> {
  return stat(endPath(directory, id)).then(
    () => true,
    () => false,
  );
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

const isText = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function parseStatus(raw: string, id: string): PassStatus | null {
  let value: Partial<PassStatus>;
  try {
    value = JSON.parse(raw) as Partial<PassStatus>;
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || !Array.isArray(value.entries)) return null;
  const { pid, projectId, approvedAt, endsAt, maxRuns, runsLeft, endsOnSleep } = value;
  if (!isCount(pid) || pid === 0 || !isText(projectId)) return null;
  if (!isCount(approvedAt) || !isCount(endsAt) || !isCount(maxRuns) || !isCount(runsLeft)) {
    return null;
  }
  const entries: PassStatus["entries"] = [];
  for (const entry of value.entries) {
    if (typeof entry !== "object" || entry === null) return null;
    const { rule, environment, keys } = entry;
    if (!isCount(rule) || !isText(environment) || !Array.isArray(keys) || !keys.every(isText)) {
      return null;
    }
    entries.push({ rule, environment, keys });
  }
  return {
    id,
    pid,
    projectId,
    entries,
    approvedAt,
    endsAt,
    maxRuns,
    runsLeft,
    endsOnSleep: endsOnSleep === true,
  };
}

/** The passes that are active on this computer, newest first. Removes what a killed server left. */
export async function listPasses(
  directory = passDirectory(),
  now = Date.now(),
): Promise<PassStatus[]> {
  const names: string[] = await readdir(directory).catch(() => []);
  const passes: PassStatus[] = [];
  for (const name of names) {
    const id = name.replace(/\.(?:json|end)$/, "");
    if (!isPassId(id)) continue;
    if (name.endsWith(END_SUFFIX)) {
      if (!names.includes(`${id}${STATUS_SUFFIX}`)) await removePassStatus(id, directory);
      continue;
    }
    if (!name.endsWith(STATUS_SUFFIX)) continue;
    const path = statusPath(directory, id);
    const size = await stat(path).then(
      (info) => info.size,
      () => null,
    );
    if (size === null) continue;
    const raw = size <= MAX_STATUS_BYTES ? await readFile(path, "utf8").catch(() => null) : "";
    if (raw === null) continue;
    const pass = parseStatus(raw, id);
    if (!pass || !isAlive(pass.pid)) {
      await removePassStatus(id, directory);
      continue;
    }
    if (pass.endsAt > now) passes.push(pass);
  }
  return passes.sort((a, b) => b.approvedAt - a.approvedAt);
}

export interface EndedPass {
  id: string;
  /** False when the server that holds the pass did not answer in time. */
  ended: boolean;
}

/** Asks the servers that hold these passes to end them, and waits until they did. */
export async function endPasses(
  ids: readonly string[],
  directory = passDirectory(),
  waitMs = END_WAIT_MS,
): Promise<EndedPass[]> {
  await Promise.all(
    ids.map(async (id) => {
      if (!(await hasPassStatus(id, directory))) return;
      await writeFile(endPath(directory, id), "", { mode: 0o600 });
    }),
  );
  const deadline = Date.now() + waitMs;
  // The server removes both files when the pass has ended.
  const isGone = async (id: string) =>
    !(await hasPassStatus(id, directory)) && !(await isEndRequested(id, directory));
  return Promise.all(
    ids.map(async (id) => {
      while (!(await isGone(id))) {
        if (Date.now() >= deadline) return { id, ended: false };
        await new Promise((resolve) => setTimeout(resolve, END_POLL_MS));
      }
      return { id, ended: true };
    }),
  );
}
