import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { getConfigDir } from "@repo/auth";
import { findConfig } from "./config";

/** Why this process reads keys: to give them to an app, to an agent's command, or to look at them. */
export type ReaderKind = "app" | "agent" | "inspect";

/** What the server records with the key names. Never a path, an argument or a value. */
export interface ConsumerInfo {
  kind: "repository" | "ci" | "agent" | "inspect";
  repository?: string;
  device?: string;
  deviceId?: string;
}

const DEVICE_ID_FILE = "device-id";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function readText(path: string): Promise<string | null> {
  return readFile(path, "utf8").catch(() => null);
}

/** A random ID of this installation. Without one the server records the account alone. */
export async function getDeviceId(directory = getConfigDir()): Promise<string | undefined> {
  const path = join(directory, DEVICE_ID_FILE);
  const read = async () => {
    const text = (await readText(path))?.trim();
    return text && UUID.test(text) ? text : undefined;
  };
  const existing = await read();
  if (existing) return existing;
  const id = randomUUID();
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(path, `${id}\n`, { mode: 0o600, flag: "wx" });
    return id;
  } catch {
    // Another command that started at the same time was first.
    return await read();
  }
}

/** `owner/name` from the address of a remote. Its user name, token and host stay out. */
export function repositoryFromRemote(remote: string): string | undefined {
  const path =
    /^(?:https?|ssh|git):\/\/[^/]+\/(.+)$/.exec(remote)?.[1] ??
    /^(?:[^@/\s]+@)?[^/:\s]{2,}:(?!\/\/)(.+)$/.exec(remote)?.[1];
  const name = path
    ?.replace(/[?#].*$/, "")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/, "");
  return name?.includes("/") ? name : undefined;
}

/** The address of `origin` in the repository around a folder, read without starting Git. */
async function findRemote(start: string): Promise<string | null> {
  for (let directory = resolve(start); ; directory = dirname(directory)) {
    const git = join(directory, ".git");
    let config = await readText(join(git, "config"));
    if (config === null) {
      // In a worktree `.git` is a file that names the folder of the worktree.
      const pointer = /^gitdir: (.+)$/m.exec((await readText(git)) ?? "")?.[1];
      if (pointer) {
        const own = resolve(directory, pointer.trim());
        const common = (await readText(join(own, "commondir")))?.trim();
        config = await readText(join(common ? resolve(own, common) : own, "config"));
      }
    }
    if (config !== null) {
      const section = /^\[remote "origin"\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(config)?.[1];
      return /^\s*url\s*=\s*(.+?)\s*$/m.exec(section ?? "")?.[1] ?? null;
    }
    if (dirname(directory) === directory) return null;
  }
}

async function findRepository(env: NodeJS.ProcessEnv, cwd: string): Promise<string | undefined> {
  const fromCi = env.GITHUB_REPOSITORY || env.CI_PROJECT_PATH;
  if (fromCi) return fromCi;
  const root = (await findConfig(cwd))?.rootDir ?? null;
  const remote = await findRemote(root ?? cwd);
  const name = remote === null ? undefined : repositoryFromRemote(remote);
  if (name) return name;
  // Only the folder with relic.toml stands for an app. Another name could be that of a person.
  return root === null || root === resolve(homedir()) ? undefined : basename(root);
}

export function isCiEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(
    env.CI ||
    env.GITHUB_ACTIONS ||
    env.GITLAB_CI ||
    env.CIRCLECI ||
    env.JENKINS_URL ||
    env.BUILDKITE
  );
}

const deviceName = (): string | undefined =>
  hostname().replace(/\.(local|lan|home|localdomain)$/i, "") || undefined;

/** A token is its own consumer, so only a run with a login names the device. */
export async function describeConsumer(
  reader: ReaderKind = "app",
  options: { token?: boolean; env?: NodeJS.ProcessEnv; cwd?: string; configDir?: string } = {},
): Promise<ConsumerInfo> {
  if (reader === "inspect") return { kind: "inspect" };
  const { env = process.env, cwd = process.cwd(), configDir } = options;
  const repository = await findRepository(env, cwd).catch(() => undefined);
  if (reader === "app" && repository && isCiEnvironment(env)) return { kind: "ci", repository };
  const kind = reader === "agent" ? "agent" : "repository";
  if (options.token) return { kind, repository };
  return {
    kind,
    repository,
    device: deviceName(),
    deviceId: await getDeviceId(configDir),
  };
}
