import { realpathSync, statSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { parseEnvKeys } from "./env-keys";
import { DotenvDetector } from "./guard/dotenv";

/** `dotenv` is stopped by name alone. The others hold a secret only if their content says so. */
export type AgentFileKind = "dotenv" | "private-key" | "credentials";

export interface AgentFile {
  /** Relative to the project, or starting with `~/`. */
  path: string;
  kind: AgentFileKind;
  /**
   * How many variables a dotenv file sets. Never their names: a badly quoted multi-line value can
   * parse as a name, and this list is made to be shown to an agent.
   */
  variables?: number;
}

export interface AgentFileScan {
  project: AgentFile[];
  home: AgentFile[];
}

const dotenv = new DotenvDetector();
const READ_LIMIT = 64 * 1024;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const BINARY_KEY_STORE = /\.(?:p12|pfx|jks|keystore)$/;
const TEXT_KEY_NAME = /(?:\.(?:pem|key|p8|ppk)$|^id_(?:rsa|dsa|ecdsa|ed25519)$)/;

const NPM_TOKEN = /_(?:authToken|auth|password)\s*=\s*(?!\s*["']?\$\{)\S/;
const PYPI_PASSWORD = /^\s*password\s*[=:]\s*\S/m;
const NETRC_PASSWORD = /\bpassword\s+\S/;
const URL_PASSWORD = /:\/\/[^/\s:]+:[^@\s]+@/;

/** Files that often hold only settings, with what shows that one holds a credential. */
const CREDENTIAL_FILES: ReadonlyArray<{ name: RegExp; content: RegExp }> = [
  { name: /^\.npmrc$/, content: NPM_TOKEN },
  { name: /^\.pypirc$/, content: PYPI_PASSWORD },
  { name: /^[._]netrc$/, content: NETRC_PASSWORD },
  { name: /^\.git-credentials$/, content: URL_PASSWORD },
  {
    name: /^(?:credentials|service[-_]?account.*|.*firebase-adminsdk.*)\.json$/,
    content: /"(?:private_key|client_secret|refresh_token)"\s*:\s*"[^"]/,
  },
];

/** The usual places in the home folder. */
const HOME_FILES: ReadonlyArray<{ path: string; content: RegExp }> = [
  { path: ".aws/credentials", content: /aws_secret_access_key\s*=\s*\S/i },
  { path: ".config/gh/hosts.yml", content: /oauth_token:\s*\S/ },
  { path: ".docker/config.json", content: /"auth"\s*:\s*"[^"]/ },
  { path: ".git-credentials", content: URL_PASSWORD },
  { path: ".kube/config", content: /(?:client-key-data|token|password):\s*\S/ },
  { path: ".netrc", content: NETRC_PASSWORD },
  { path: ".npmrc", content: NPM_TOKEN },
  { path: ".pypirc", content: PYPI_PASSWORD },
];

const SKIPPED_DIRS = new Set([
  ".git",
  ".venv",
  "__pycache__",
  "bower_components",
  "node_modules",
  "target",
  "venv",
]);
const WALK_LIMITS = { entries: 200_000, depth: 64 };

/** direnv's `.envrc` is a shell script, but it is where many projects export their secrets. */
export function isDotenvPath(path: string): boolean {
  return basename(path).toLowerCase() === ".envrc" || dotenv.isViolation(path);
}

/** The start of a file, or null if this user can't read it. An agent runs as the same user. */
async function readStart(path: string): Promise<string | null> {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    // Opening a named pipe would wait for a writer.
    if (!(await stat(path)).isFile()) return null;
    file = await open(path, "r");
    const { buffer, bytesRead } = await file.read(Buffer.alloc(READ_LIMIT), 0, READ_LIMIT, 0);
    return buffer.toString("utf-8", 0, bytesRead);
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}

/** What secret-bearing kind of file this is, or null. Reads the file to be sure about keys. */
async function inspect(path: string): Promise<Omit<AgentFile, "path"> | null> {
  const name = basename(path).toLowerCase();
  const isDotenv = isDotenvPath(path);
  const isStore = BINARY_KEY_STORE.test(name);
  const credentials = CREDENTIAL_FILES.find((candidate) => candidate.name.test(name));
  if (!isDotenv && !isStore && !credentials && !TEXT_KEY_NAME.test(name)) return null;

  const start = await readStart(path);
  if (start === null) return null;
  if (isDotenv) return { kind: "dotenv", variables: parseEnvKeys(start).length };
  if (isStore) return { kind: "private-key" };
  if (credentials) return credentials.content.test(start) ? { kind: "credentials" } : null;
  return PRIVATE_KEY.test(start) ? { kind: "private-key" } : null;
}

export class TooManyFilesError extends Error {}

/** Links to folders are in `links` too. It doesn't follow them. */
async function walk(
  root: string,
  limits: typeof WALK_LIMITS,
): Promise<{ files: string[]; links: string[] }> {
  const files: string[] = [];
  const links: string[] = [];
  const pending = [{ dir: root, depth: 0 }];
  let seen = 0;
  while (pending.length > 0) {
    const { dir, depth } = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    if (seen > limits.entries || depth > limits.depth) {
      throw new TooManyFilesError(
        `Too many files to scan in ${root}. Run this in the folder of your project.`,
      );
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) pending.push({ dir: path, depth: depth + 1 });
      } else if (entry.isSymbolicLink()) links.push(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  return { files, links };
}

const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);

/**
 * The secret files that a coding agent started in `root` can read, in the project and at the usual
 * places in the home folder. Ignored files are included, because Git's ignore list stops no reader.
 */
export async function findAgentFiles(
  root: string,
  home = homedir(),
  limits = WALK_LIMITS,
): Promise<AgentFileScan> {
  const project: AgentFile[] = [];
  const { files, links } = await walk(root, limits);
  for (const path of [...files, ...links]) {
    const found = await inspect(path);
    if (found) project.push({ path: relative(root, path).split(sep).join("/"), ...found });
  }

  return { project: project.sort(byPath), home: (await findHomeFiles(home)).sort(byPath) };
}

async function findHomeFiles(home: string): Promise<AgentFile[]> {
  const atHome: AgentFile[] = [];
  for (const { path, content } of HOME_FILES) {
    const start = await readStart(join(home, path));
    if (start !== null && content.test(start)) {
      atHome.push({ path: `~/${path}`, kind: "credentials" });
    }
  }
  for (const name of await readdir(join(home, ".ssh")).catch(() => [])) {
    const start = await readStart(join(home, ".ssh", name));
    if (start !== null && PRIVATE_KEY.test(start)) {
      atHome.push({ path: `~/.ssh/${name}`, kind: "private-key" });
    }
  }
  return atHome;
}

export const isInside = (folder: string, path: string): boolean => {
  const below = relative(folder, path);
  return below !== ".." && !below.startsWith(`..${sep}`) && !isAbsolute(below);
};

/**
 * The secret files below a folder, for a search that goes into it. A link counts when what it
 * points to is one, but most searches don't follow it.
 */
export async function secretsBelow(
  root: string,
  home: string,
): Promise<Array<{ path: string; link: boolean }>> {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
  const { files, links } = await walk(root, WALK_LIMITS);
  const found = new Map<string, boolean>();
  for (const path of files) if (await inspect(path)) found.set(path, false);
  for (const path of links) if (await secretAt(path, home)) found.set(path, true);
  for (const { path } of await findHomeFiles(home)) {
    const full = join(home, path.slice(2));
    if (isInside(root, full) && !found.has(full)) found.set(full, false);
  }
  return [...found].map(([path, link]) => ({ path, link })).sort(byPath);
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Follows links, so that a harmless name can't stand in for a secret file. */
export async function secretAt(path: string, home = homedir()): Promise<boolean> {
  let target = path;
  try {
    target = realpathSync(path);
    if (!statSync(target).isFile()) return false;
  } catch {
    // The command can change folders first. `process.env` in a script ends the same way as
    // `prod.env`, so a name without a leading dot counts only when the file exists.
    return basename(path).startsWith(".") && isDotenvPath(path);
  }
  if (isDotenvPath(path) || isDotenvPath(target)) return true;
  if ((await inspect(path)) !== null || (await inspect(target)) !== null) return true;
  const inHome = relative(realPath(home), target).split(sep).join("/");
  const known = HOME_FILES.find((file) => file.path === inHome);
  if (known) return known.content.test((await readStart(target)) ?? "");
  return inHome.startsWith(".ssh/") && PRIVATE_KEY.test((await readStart(target)) ?? "");
}
