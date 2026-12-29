import { realpathSync, statSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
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

async function walk(root: string, limits: typeof WALK_LIMITS): Promise<string[]> {
  const files: string[] = [];
  const pending = [{ dir: root, depth: 0 }];
  let seen = 0;
  while (pending.length > 0) {
    const { dir, depth } = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    if (seen > limits.entries || depth > limits.depth) {
      throw new Error(`Too many files to scan in ${root}. Run this in the folder of your project.`);
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) pending.push({ dir: path, depth: depth + 1 });
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        files.push(path);
      }
    }
  }
  return files;
}

const byPath = (a: AgentFile, b: AgentFile) => a.path.localeCompare(b.path);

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
  for (const path of await walk(root, limits)) {
    const found = await inspect(path);
    if (found) project.push({ path: relative(root, path).split(sep).join("/"), ...found });
  }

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
  return { project: project.sort(byPath), home: atHome.sort(byPath) };
}

/** One tool call of an agent, as Claude Code sends it to a PreToolUse hook. */
export interface AgentToolCall {
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
}

/** Programs that name a file without printing or loading its content. */
const HARMLESS = new Set([
  "[",
  "[[",
  "chmod",
  "chown",
  "echo",
  "ls",
  "mkdir",
  "printf",
  "remove-item",
  "rm",
  "stat",
  "test",
  "test-path",
  "touch",
  "unlink",
]);
const HARMLESS_GIT = new Set(["add", "check-ignore", "commit", "ls-files", "rm", "status"]);
/** Their first operand is a pattern. `grep "\.env" src` searches the code for the text. */
const SEARCHERS = new Set(["ag", "egrep", "fgrep", "grep", "rg", "ugrep"]);
const SHELLS = new Set(["bash", "dash", "eval", "ksh", "powershell", "pwsh", "sh", "zsh"]);
/** Dotenv names to try a shell pattern such as `.e*` on. */
const SAMPLE_NAMES = [".env", ".env.local", ".env.production", ".dev.vars", ".envrc"];

function patternNamesDotenv(token: string): boolean {
  const name = basename(token);
  if (!/[*?[{]/.test(name)) return false;
  // `*` does not match a name that starts with a dot, so `cat *` never reaches a dotenv file.
  if (!/^[.{[]/.test(name)) return false;
  try {
    const glob = new Bun.Glob(name.toLowerCase());
    return SAMPLE_NAMES.some((sample) => glob.match(sample));
  } catch {
    return false;
  }
}

interface ShellCommand {
  words: string[];
  /** Files after `<`, which the shell reads whatever the program is. */
  inputs: string[];
}

/** Where the `$(` that starts at `open` ends, or the end of the text. */
function closingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return i;
  }
  return source.length;
}

/**
 * Splits a shell line into its commands, those in `$( )` and backticks included. It knows quotes,
 * escapes, comments and here-documents, so that text about a file is not taken for a read of it.
 */
export function shellCommands(line: string): ShellCommand[] {
  const source = line.replace(
    /(<<-?\s*(["']?)(\w+)\2[^\n]*)\n[\s\S]*?\n[\t ]*\3(?=\n|$)/g,
    (_, first: string) => first.replace(/<<-?\s*(["']?)\w+\1/, " "),
  );
  const commands: ShellCommand[] = [];
  let current: ShellCommand = { words: [], inputs: [] };
  let word: string | null = null;
  let redirect: "in" | "out" | null = null;
  let quote: string | null = null;

  const endWord = () => {
    if (word !== null) {
      if (redirect === "in") current.inputs.push(word);
      else if (redirect === null) current.words.push(word);
      redirect = null;
    }
    word = null;
  };
  const endCommand = () => {
    endWord();
    redirect = null;
    if (current.words.length > 0 || current.inputs.length > 0) commands.push(current);
    current = { words: [], inputs: [] };
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quote === "'") {
      if (char === "'") quote = null;
      else word += char;
      continue;
    }
    if (char === "\\") {
      word = (word ?? "") + (source[++i] ?? "");
    } else if (char === "$" && source[i + 1] === "(") {
      const end = closingParen(source, i + 1);
      commands.push(...shellCommands(source.slice(i + 2, end)));
      word ??= "";
      i = end;
    } else if (char === "`") {
      const end = source.indexOf("`", i + 1);
      const stop = end === -1 ? source.length : end;
      commands.push(...shellCommands(source.slice(i + 1, stop)));
      word ??= "";
      i = stop;
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
    } else if (char === "#" && word === null) {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end - 1;
    } else if (/[;&|\n()]/.test(char)) {
      endCommand();
    } else if (char === "<" || char === ">") {
      endWord();
      redirect = char === "<" ? "in" : "out";
    } else if (/\s/.test(char)) {
      endWord();
    } else {
      word = (word ?? "") + char;
    }
  }
  endCommand();
  return commands;
}

/** The words of a command that can name a file it reads. */
function operands(words: readonly string[]): string[] {
  const start = words.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word));
  if (start === -1) return [];
  const program = basename(words[start]!).toLowerCase();
  const rest = words.slice(start + 1);
  if (HARMLESS.has(program) || (program === "git" && HARMLESS_GIT.has(rest[0] ?? ""))) return [];
  if (SEARCHERS.has(program) && !rest.some((word) => /^(?:-e|--regexp)/.test(word))) {
    const pattern = rest.findIndex((word) => !word.startsWith("-"));
    return rest.filter((_, index) => index !== pattern);
  }
  return rest;
}

async function namesSecret(word: string, cwd: string): Promise<boolean> {
  // `--env-file=.env`, `if=.env`, `@.env` and `HEAD:.env` name the file after a separator.
  for (const part of new Set([word, ...word.split(/[=:@,]/)])) {
    if (!part) continue;
    if (patternNamesDotenv(part)) return true;
    if (await secretAt(resolve(cwd, part.replace(/^~(?=\/)/, homedir())))) return true;
  }
  return false;
}

async function secretInCommand(line: string, cwd: string): Promise<string | null> {
  for (const { words, inputs } of shellCommands(line)) {
    const isShell = words.some((word) => SHELLS.has(basename(word).toLowerCase()));
    for (const word of [...inputs, ...operands(words)]) {
      if (/\s|["'`(]/.test(word)) {
        // One argument that is itself code: a line for a shell, or a script with a quoted path.
        if (isShell) {
          const nested = await secretInCommand(word, cwd);
          if (nested) return nested;
        }
        for (const [, literal] of word.matchAll(/["'`]([^"'`\s]+)["'`]/g)) {
          if (literal && (await namesSecret(literal, cwd))) return literal;
        }
      }
      if (!/\s/.test(word) && (await namesSecret(word, cwd))) return word;
    }
  }
  return null;
}

/** Follows links, so that a harmless name can't stand in for a secret file. */
async function secretAt(path: string): Promise<boolean> {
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
  const inHome = relative(homedir(), target).split(sep).join("/");
  const known = HOME_FILES.find((file) => file.path === inHome);
  if (known) return known.content.test((await readStart(target)) ?? "");
  return inHome.startsWith(".ssh/") && PRIVATE_KEY.test((await readStart(target)) ?? "");
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * The secret file a tool call would read, or null. It stops the reads it knows: a script, or a
 * search that never names the file, still gets through.
 */
export async function secretFileInToolCall(call: AgentToolCall): Promise<string | null> {
  const { tool, input, cwd } = call;
  if (tool === "Bash" || tool === "PowerShell") return secretInCommand(text(input.command), cwd);
  if (tool === "Read" || tool === "Edit") {
    const path = text(input.file_path);
    return path && (await secretAt(resolve(cwd, path))) ? path : null;
  }
  if (tool === "Grep") {
    const path = text(input.path);
    if (path && (await secretAt(resolve(cwd, path)))) return path;
    const glob = text(input.glob);
    return isDotenvPath(glob) || patternNamesDotenv(glob) ? glob : null;
  }
  return null;
}
