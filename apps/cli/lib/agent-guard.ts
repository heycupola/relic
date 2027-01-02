import { statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isDotenvPath, secretAt, secretsBelow, TooManyFilesError } from "./agent-files";
import {
  type GuardedCommand,
  guardedCommand,
  guardedCommandInHeredocs,
  isRelic,
} from "./agent-commands";
import { globToRegExp } from "./agent-glob";
import {
  readFind,
  readGrepTool,
  readSearch,
  type Search,
  type SearchCandidate,
  SEARCHERS,
  trackedFiles,
} from "./agent-search";
import {
  escapeShellPattern,
  expandBraces,
  hasGlob,
  parseShell,
  type ShellCommand,
  type ShellStep,
  type ShellWord,
  unescapeShellPattern,
} from "./agent-shell";

/** One tool call of an agent, as Claude Code sends it to a PreToolUse hook. */
export interface AgentToolCall {
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
}

/** Why a tool call is refused. */
export type AgentRefusal =
  | { kind: "file"; file: string }
  /** A search of a folder. `exclude` are the options that make it safe. */
  | { kind: "search"; files: string[]; exclude: string }
  | { kind: "too-many-files" }
  | GuardedCommand;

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
const SHELLS = new Set(["bash", "dash", "eval", "ksh", "powershell", "pwsh", "sh", "zsh"]);
const KEYWORDS = new Set(["!", "do", "elif", "else", "if", "then", "until", "while", "{"]);
/** Programs that start the program in their arguments. */
const WRAPPERS = new Set(
  "builtin command doas env exec nice nohup stdbuf sudo time timeout xargs".split(" "),
);
const CHANGE_FOLDER = new Set(["cd", "chdir", "popd", "pushd", "set-location"]);
/** Programs that print where another one is, as in `$(which relic) run`. */
const LOOKUPS = new Set(["get-command", "type", "whence", "where", "which"]);
/** Builtins that set variables. */
const DECLARATIONS = new Set(["declare", "export", "local", "readonly", "typeset"]);
/** Dotenv names to try a shell pattern such as `.e*` on. */
const SAMPLE_NAMES = [".env", ".env.local", ".env.production", ".dev.vars", ".envrc"];
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const EXPANSION_LIMIT = 50_000;

function patternNamesDotenv(token: string): boolean {
  const name = basename(token);
  // `*` does not match a name that starts with a dot, so `cat *` never reaches a dotenv file.
  if (!/[*?[{]/.test(name) || !/^[.{[]/.test(name)) return false;
  const glob = globToRegExp(name.toLowerCase(), { braces: true });
  return SAMPLE_NAMES.some((sample) => glob?.test(sample));
}

/** One argument after the shell expanded it. */
interface Arg {
  text: string;
  /** What a glob matches on the disk, or null when the word is not one or matches nothing. */
  matches: string[] | null;
}

const filesOf = (arg: Arg): string[] => arg.matches ?? [arg.text];

/** What the shell knows at one point of a line. */
interface ShellState {
  /** More than one when it isn't certain that a `cd` works. */
  folders: string[];
  previous: string[];
  variables: Map<string, string[]>;
}

const copyState = (state: ShellState): ShellState => ({
  folders: state.folders,
  previous: state.previous,
  variables: new Map(state.variables),
});

/** Stops the check of a line at the first call that has to be refused. */
class Refused extends Error {
  constructor(readonly refusal: AgentRefusal) {
    super("Refused");
  }
}

const isFolder = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** The folder of the repository that a folder is in, or the folder itself. */
function repositoryOf(folder: string): string {
  for (let path = folder; path !== dirname(path); path = dirname(path)) {
    if (statSync(join(path, ".git"), { throwIfNoEntry: false })) return path;
  }
  return folder;
}

/** The program that a command starts, and where its arguments begin. */
function programOf(words: readonly string[]): { name: string; start: number } {
  const nameAt = (index: number) => basename(words[index] ?? "").toLowerCase();
  let at = 0;
  while (at < words.length && (ASSIGNMENT.test(words[at]!) || KEYWORDS.has(words[at]!))) at++;
  if (WRAPPERS.has(nameAt(at))) {
    const rest = words.map((_, index) => index).slice(at + 1);
    const known = rest.find((index) => {
      const name = nameAt(index);
      return SEARCHERS.has(name) || SHELLS.has(name) || name === "find" || name === "git";
    });
    const plain = rest.find((index) => !/^(?:-.*|\d.*|\{\}|[A-Za-z_]\w*=.*)$/s.test(words[index]!));
    at = known ?? plain ?? at;
  }
  return { name: nameAt(at), start: at + 1 };
}

/** Options of xargs that take the next word. */
const XARGS_VALUES = /^-(?:[adEILnPRSsJ]|-(?:arg-file|delimiter|max-args|max-chars|max-procs))$/;

/** The files that xargs reads its words from, and what it replaces with them. */
function xargsOptions(args: readonly string[]): { files: string[]; placeholder?: string } {
  const files: string[] = [];
  let placeholder: string | undefined;
  for (let at = 0; args[at]?.startsWith("-"); at++) {
    const option = args[at]!;
    const next = XARGS_VALUES.test(option) ? args[++at] : undefined;
    const file = /^(?:--arg-file(?:=|$)|-[0rtpox]*a)(.*)$/s.exec(option);
    if (file) files.push(file[1] || (next ?? args[++at] ?? ""));
    if (option === "-I" || option === "-J") placeholder = next;
    else if (/^-[IJ]./.test(option)) placeholder = option.slice(2);
    else if (/^(?:-i|--replace)/.test(option)) {
      placeholder = option.replace(/^(?:-i|--replace=?)/, "") || "{}";
    }
  }
  return { files, placeholder };
}

const PRINTS_PATCH = /^(?:-p|-u|--patch|--patch-with-.*|-U\d*|--unified.*|-c|--cc|-W|--binary)$/;
const PRINTS_NO_PATCH =
  /^(?:-s|--no-patch|--quiet|--name-only|--name-status|--(?:short|num|dir|compact-)?(?:stat|summary)(?:=.*)?|--raw|--check)$/;
const isExcluded = (spec: string) => /^:(?:[!^]|\([^)]*exclude)/.test(spec);

/** The arguments that make Git name the files whose changes a command prints, or null for none. */
function shownByGit(name: string, args: readonly string[]): string[] | null {
  const end = args.indexOf("--");
  const options = (end === -1 ? args : args.slice(0, end)).filter((arg) => arg.startsWith("-"));
  // Only these options go into the command that the guard runs.
  const kept = options.filter((option) =>
    /^--(?:cached|staged|merge-base|include-untracked|only-untracked|no-index)$/.test(option),
  );
  const operands = args.filter(
    (arg, index) => !arg.startsWith("-") || (end !== -1 && index >= end),
  );
  if (name === "stash") {
    const [action = "", ...rest] = operands;
    // For `stash show`, `-u` stands for the untracked files and not for a patch.
    const isPatch = options.some((option) => option !== "-u" && PRINTS_PATCH.test(option));
    if (!isPatch || (action !== "show" && action !== "list")) return null;
    if (action === "list") return ["stash", "list", "--name-only", "--format=", "-m"];
    const untracked = options.includes("-u") ? ["--include-untracked"] : [];
    return ["stash", "show", "--name-only", ...untracked, ...kept, ...rest];
  }
  if (name !== "diff" && name !== "show") return null;
  const isPatch = options.some((option) => PRINTS_PATCH.test(option));
  if (!isPatch && options.some((option) => PRINTS_NO_PATCH.test(option))) return null;
  const format = name === "show" ? ["--format="] : [];
  return [name, "--name-only", "--no-ext-diff", ...format, ...kept, ...operands];
}

/** The names that Git prints for one of its commands, or none when the command fails. */
async function changedFiles(folder: string, args: readonly string[]): Promise<string[]> {
  try {
    const git = Bun.spawn(
      ["git", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-C", folder, ...args],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    const output = await new Response(git.stdout).text();
    return output.split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

/** The subcommand of git, after options such as `-C folder`. */
function gitCommand(args: readonly string[]): { name: string; start: number; folder?: string } {
  let folder: string | undefined;
  let at = 0;
  for (; args[at]?.startsWith("-"); at++) {
    if (args[at] === "-C") folder = args[at + 1];
    if (args[at] === "-C" || args[at] === "-c") at++;
  }
  return { name: args[at] ?? "", start: at + 1, folder };
}

function isHarmless(words: readonly string[]): boolean {
  const { name, start } = programOf(words);
  return (
    HARMLESS.has(name) || (name === "git" && HARMLESS_GIT.has(gitCommand(words.slice(start)).name))
  );
}

/** Follows the commands of one tool call and stops at the first that reads a secret file. */
class ShellCheck {
  private readonly found = new Map<string, ReturnType<typeof secretsBelow>>();

  constructor(
    private readonly home: string,
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  /** Returns the secret files whose names the commands print, for whatever reads them next. */
  async run(steps: readonly ShellStep[], state: ShellState, isCaptured = false): Promise<string[]> {
    const outer: ShellState[] = [];
    let current = state;
    let printed: string[] = [];
    let last: string[] = [];
    for (const [index, step] of steps.entries()) {
      if (step === "(") {
        outer.push(current);
        current = copyState(current);
      } else if (step === ")") {
        current = outer.pop() ?? current;
      } else {
        const next = steps[index + 1];
        const isPiped = typeof next === "object" && next.piped;
        last = await this.command(step, current, step.piped ? last : [], isCaptured || isPiped);
        if (!isPiped) printed = [...printed, ...last];
      }
    }
    return printed;
  }

  private async command(
    command: ShellCommand,
    state: ShellState,
    upstream: string[],
    isRead: boolean,
  ): Promise<string[]> {
    const args: Arg[] = [];
    for (const word of command.words) args.push(...(await this.expand(word, state)));
    for (const word of command.inputs) {
      for (const arg of await this.expand(word, state)) await this.checkRead(arg, state);
    }

    const words = args.map(({ text }) => text);
    const isDeclaration = DECLARATIONS.has(words[0] ?? "");
    if (isDeclaration || (words.length > 0 && words.every((word) => ASSIGNMENT.test(word)))) {
      for (const word of words) {
        if (!ASSIGNMENT.test(word)) continue;
        const equals = word.indexOf("=");
        state.variables.set(word.slice(0, equals), [word.slice(equals + 1)]);
      }
      return upstream;
    }
    if (LOOKUPS.has(words[0] ?? "") || (words[0] === "command" && /^-[vV]$/.test(words[1] ?? ""))) {
      return words.slice(1).filter((word) => !word.startsWith("-"));
    }
    const { name, start } = programOf(words);
    const rest = args.slice(start);
    const values = words.slice(start);
    if (name === "for" && values[1] === "in") {
      state.variables.set(values[0]!, rest.slice(2).flatMap(filesOf));
      return [];
    }
    if (name === "read") {
      for (const value of values) if (!value.startsWith("-")) state.variables.set(value, upstream);
      return upstream;
    }
    if (CHANGE_FOLDER.has(name)) {
      this.changeFolder(name, rest, state);
      return [];
    }
    // The command as it runs. xargs adds the words of its input.
    const files = args.flatMap(filesOf);
    let lines = [files];
    const xargs = words.findIndex((word) => basename(word) === "xargs");
    if (xargs !== -1) {
      const { files: inputs, placeholder } = xargsOptions(words.slice(xargs + 1));
      // It prints the words in this file, or hands them to a program that does.
      for (const file of inputs) await this.checkRead({ text: file, matches: null }, state);
      // Without a program it prints the names it gets.
      if (name === "xargs") return upstream;
      const filled = placeholder
        ? values
            .filter((value) => value.includes(placeholder))
            .flatMap((value) => upstream.map((text) => value.split(placeholder).join(text)))
        : [];
      const added = [...upstream, ...filled];
      if (upstream.length > 0) {
        lines = placeholder
          ? upstream.map((text) => files.map((word) => word.split(placeholder).join(text)))
          : [[...files, ...upstream]];
      }
      rest.push(...added.map((text) => ({ text, matches: null })));
      values.push(...added);
    }

    // In `env relic run -- grep KEY`, grep is not what env starts.
    const isText = HARMLESS.has(name) || SEARCHERS.has(name);
    for (const line of lines) {
      if (isText && !line.slice(0, start - 1).some(isRelic)) continue;
      const guarded = guardedCommand(line, start - 1, upstream);
      if (guarded) throw new Refused(guarded);
    }

    if (name === "find") return this.find(rest, state, isRead);
    if (name === "git") {
      const git = gitCommand(values);
      const folders = git.folder ? this.resolveAll(git.folder, state) : state.folders;
      const inFolder = { ...state, folders };
      if (git.name === "grep") {
        return this.search(name, rest.slice(git.start), inFolder, command, isRead);
      }
      if (git.name === "ls-files" && isRead) return this.reached(trackedFiles, [], inFolder);
      if (git.name === "rev-parse" && values.includes("--show-toplevel")) {
        return folders.map(repositoryOf);
      }
      const shown = shownByGit(git.name, values.slice(git.start));
      if (shown) {
        for (const folder of folders) await this.checkChanges(folder, shown);
        // `:(exclude).env` names a file to leave out.
        const named = rest.slice(git.start).filter(({ text }) => !isExcluded(text));
        for (const arg of named) await this.checkRead(arg, inFolder);
        return upstream;
      }
      if (HARMLESS_GIT.has(git.name)) return upstream;
    }
    if (name === "pwd") return state.folders;
    if (name === "ls") return isRead ? this.list(rest, state) : [];
    if (HARMLESS.has(name)) return isRead ? rest.flatMap(filesOf) : [];
    if (SEARCHERS.has(name)) return this.search(name, rest, state, command, isRead, upstream);

    const isShell = words.some((word) => SHELLS.has(basename(word).toLowerCase()));
    for (const arg of rest) await this.checkRead(arg, state, isShell);
    return upstream;
  }

  /** The names that `ls` prints. Those in a folder also count with the folder, for `config/{}`. */
  private async list(args: readonly Arg[], state: ShellState): Promise<string[]> {
    const options = args.filter(({ text }) => text.startsWith("-")).map(({ text }) => text);
    const isAll = options.some((option) => /^-[^-]*[aAf]|^--(?:all|almost-all)$/.test(option));
    const given = args.filter(({ text }) => !text.startsWith("-")).flatMap(filesOf);
    const names: string[] = [];
    for (const path of given.length > 0 ? given : ["."]) {
      names.push(path);
      for (const folder of this.resolveAll(path, state)) {
        for (const entry of await readdir(folder).catch(() => [])) {
          if (isAll || !entry.startsWith(".")) names.push(entry, join(path, entry));
        }
      }
    }
    if (names.length > EXPANSION_LIMIT) throw new TooManyFilesError();
    return [...new Set(names)];
  }

  /** Refuses when Git would print the changes of a secret file. */
  private async checkChanges(folder: string, args: readonly string[]): Promise<void> {
    const root = repositoryOf(folder);
    for (const name of await changedFiles(folder, args)) {
      if (isDotenvPath(name) || (await secretAt(join(root, name), this.home))) {
        throw new Refused({ kind: "file", file: name });
      }
    }
  }

  private changeFolder(name: string, args: readonly Arg[], state: ShellState): void {
    const target = args.find(({ text }) => text === "-" || !text.startsWith("-"));
    const from = state.folders;
    if (name === "popd" || target?.text === "-") state.folders = state.previous;
    else {
      const folder = target ? filesOf(target)[0]! : this.home;
      const targets = this.resolveAll(folder, state);
      const exists = targets.filter(isFolder);
      // A folder that isn't there yet can be made earlier in the line, or the `cd` fails.
      state.folders = exists.length > 0 ? exists : [...from, ...targets].slice(0, 8);
    }
    state.previous = from;
  }

  private resolveAll(path: string, state: ShellState): string[] {
    const full = path.replace(/^~(?=\/|$)/, () => this.home);
    return [...new Set(state.folders.map((folder) => resolve(folder, full)))];
  }

  private async search(
    program: string,
    args: Arg[],
    state: ShellState,
    { piped, inputs }: ShellCommand,
    isRead: boolean,
    upstream: string[] = [],
  ): Promise<string[]> {
    const configPath = program === "rg" ? this.env.RIPGREP_CONFIG_PATH : undefined;
    const config = configPath ? await readFile(configPath, "utf-8").catch(() => "") : "";
    const search = readSearch(
      program,
      args.map(({ text }) => text),
      {
        piped: piped || inputs.length > 0,
        ripgrepConfig: config
          .split("\n")
          .filter((line) => /^\s*-/.test(line))
          .map((line) => line.trim()),
      },
    );
    const operands = search.operands.map((index) => args[index]!);
    if (search.namesOnly) {
      return search.recursive && isRead ? this.reached(search, operands, state) : [];
    }
    for (const text of search.patternFiles ?? [])
      await this.checkRead({ text, matches: null }, state);
    for (const operand of operands) await this.checkRead(operand, state);
    if (search.recursive) this.refuseSearch(await this.reached(search, operands, state), search);
    return upstream;
  }

  private async find(args: Arg[], state: ShellState, isRead: boolean): Promise<string[]> {
    const find = readFind(
      args.map(({ text }) => text),
      isHarmless,
    );
    const operands = find.operands.map((index) => args[index]!);
    const candidates = await this.candidates(operands, state);
    for (const file of operands.flatMap(filesOf)) {
      for (const path of this.resolveAll(file, state)) {
        if (isFolder(path) || !(await secretAt(path, this.home))) continue;
        candidates.push({ path, link: false, given: file, root: path, cwd: state.folders[0]! });
      }
    }
    const read: string[] = [];
    const listed: string[] = [];
    for (const file of candidates) {
      if (await find.readsFile(file)) read.push(file.path);
      if (isRead && (await find.reaches(file))) listed.push(file.path);
    }
    this.refuseSearch(read, find);
    return listed;
  }

  /** The secret files in the folders that a search starts in. */
  private async candidates(
    operands: readonly Arg[],
    state: ShellState,
  ): Promise<SearchCandidate[]> {
    const candidates: SearchCandidate[] = [];
    const given = operands.length > 0 ? operands.flatMap(filesOf) : ["."];
    for (const cwd of state.folders) {
      for (const name of given) {
        const root = resolve(
          cwd,
          name.replace(/^~(?=\/|$)/, () => this.home),
        );
        const files = this.found.get(root) ?? secretsBelow(root, this.home);
        this.found.set(root, files);
        for (const file of await files) candidates.push({ ...file, given: name, root, cwd });
      }
    }
    return candidates;
  }

  async reached(search: Search, operands: readonly Arg[], state: ShellState): Promise<string[]> {
    const candidates = await this.candidates(operands, state);
    const isReached = await Promise.all(candidates.map((file) => search.reaches(file)));
    return candidates.filter((_, index) => isReached[index]).map(({ path }) => path);
  }

  refuseSearch(files: readonly string[], search: Search): void {
    if (files.length === 0) return;
    const names = [...new Set(files.map((file) => basename(file)))];
    throw new Refused({ kind: "search", files: names, exclude: search.exclude(names) });
  }

  /** The words that the shell makes of one: variables, `$( )`, braces, `~`, then globs. */
  private async expand(word: ShellWord, state: ShellState): Promise<Arg[]> {
    let patterns = [""];
    for (const piece of word) {
      let values: string[];
      if (piece.kind === "text") {
        values = [piece.quoted ? escapeShellPattern(piece.text) : piece.text];
      } else if (piece.kind === "commands") {
        const printed = await this.run(piece.steps, copyState(state), true);
        values = printed.length > 0 ? printed.map(escapeShellPattern) : [""];
      } else {
        const known = this.variable(piece.name, state);
        const value = known ?? [piece.fallback ?? `$${piece.name}`];
        // Without quotes, the shell splits a value at its spaces and expands its globs.
        const split = piece.quoted
          ? value
          : [...new Set(value.flatMap((v) => [v, ...v.split(/\s+/)]))];
        values = split.map((v) =>
          piece.quoted ? escapeShellPattern(v) : v.replace(/\\/g, "\\\\"),
        );
      }
      if (patterns.length * values.length > EXPANSION_LIMIT) throw new TooManyFilesError();
      patterns = patterns.flatMap((start) => values.map((value) => start + value));
    }
    const args: Arg[] = [];
    for (const pattern of patterns.flatMap(expandBraces)) {
      const full = pattern.replace(/^~(?=\/|$)/, () => escapeShellPattern(this.home));
      const matches: string[] = [];
      if (hasGlob(full)) {
        for (const folder of state.folders) matches.push(...(await expandGlob(full, folder)));
      }
      args.push({
        text: unescapeShellPattern(full),
        matches: matches.length > 0 ? [...new Set(matches)] : null,
      });
    }
    return args;
  }

  private variable(name: string, state: ShellState): string[] | null {
    const set = state.variables.get(name);
    if (set) return set;
    if (name === "HOME") return [this.home];
    if (name === "PWD") return state.folders;
    if (name === "OLDPWD") return state.previous;
    const value = this.env[name];
    return value === undefined ? null : [value];
  }

  /** Refuses when an argument names a secret file, or is code that does. */
  private async checkRead({ text, matches }: Arg, state: ShellState, isShell = false) {
    if (/\s|["'`(]/.test(text)) {
      // One argument that is itself code: a line for a shell, or a script with a quoted path.
      if (isShell) await this.run(parseShell(text), copyState(state));
      for (const [, literal] of text.matchAll(/["'`]([^"'`\s]+)["'`]/g)) {
        if (literal) await this.checkName(literal, state);
      }
    }
    await this.checkName(text, state);
    for (const match of matches ?? []) await this.checkPath(match, state);
  }

  private async checkName(word: string, state: ShellState): Promise<void> {
    // `--env-file=.env`, `if=.env`, `@.env` and `HEAD:.env` name the file after a separator.
    const parts = /\s/.test(word) ? [word] : [word, ...word.split(/[=:@,]/)];
    for (const part of new Set(parts)) {
      if (!part) continue;
      if (!/\s/.test(part) && patternNamesDotenv(part)) {
        throw new Refused({ kind: "file", file: part });
      }
      await this.checkPath(part, state);
    }
  }

  private async checkPath(path: string, state: ShellState): Promise<void> {
    for (const full of this.resolveAll(path, state)) {
      // A sentence can end like a dotenv name, so a word with spaces counts only as a real file.
      if (/\s/.test(path) && !statSync(full, { throwIfNoEntry: false })) continue;
      if (await secretAt(full, this.home)) throw new Refused({ kind: "file", file: path });
    }
  }
}

/** The paths that a glob matches, written the way the shell writes them. */
async function expandGlob(pattern: string, cwd: string): Promise<string[]> {
  let paths = [pattern.startsWith("/") ? "/" : ""];
  let seen = 0;
  const list = async (path: string) => {
    const entries = await readdir(resolve(cwd, path), { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    if (seen > EXPANSION_LIMIT) throw new TooManyFilesError();
    return entries;
  };
  for (const segment of pattern.split("/").filter(Boolean)) {
    if (!hasGlob(segment)) {
      paths = paths.map((path) => join(path, unescapeShellPattern(segment)));
      continue;
    }
    const next: string[] = [];
    if (segment === "**") {
      const pending = [...paths];
      while (pending.length > 0) {
        const path = pending.pop()!;
        next.push(path);
        for (const entry of await list(path)) {
          if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
          if (entry.isDirectory()) pending.push(join(path, entry.name));
          else next.push(join(path, entry.name));
        }
      }
    } else {
      const glob = globToRegExp(segment);
      for (const path of paths) {
        for (const { name } of await list(path)) {
          if (name.startsWith(".") && !/^[.[]/.test(segment)) continue;
          if (glob?.test(name)) next.push(join(path, name));
        }
      }
    }
    paths = next;
  }
  return paths.filter((path) => path && statSync(resolve(cwd, path), { throwIfNoEntry: false }));
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * Why a tool call must not run, or null. It stops the reads it knows: a script that opens a secret
 * file by itself still gets through.
 */
export async function checkToolCall(
  call: AgentToolCall,
  { home = homedir(), env = process.env }: { home?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<AgentRefusal | null> {
  const { tool, input, cwd } = call;
  const check = new ShellCheck(home, env);
  const state: ShellState = { folders: [cwd], previous: [cwd], variables: new Map() };
  const fullPath = (path: string) =>
    resolve(
      cwd,
      path.replace(/^~(?=\/|$)/, () => home),
    );
  try {
    if (tool === "Bash" || tool === "PowerShell") {
      const line = text(input.command);
      const guarded = guardedCommandInHeredocs(line);
      if (guarded) return guarded;
      await check.run(parseShell(line), state);
    }
    if (tool === "Read" || tool === "Edit") {
      const path = text(input.file_path);
      if (path && (await secretAt(fullPath(path), home))) return { kind: "file", file: path };
    }
    if (tool === "Grep") {
      const path = text(input.path);
      if (path && (await secretAt(fullPath(path), home))) return { kind: "file", file: path };
      const glob = text(input.glob);
      for (const part of glob.split(/\s+/)) {
        if (part.startsWith("!")) continue;
        if (isDotenvPath(part) || patternNamesDotenv(part)) return { kind: "file", file: part };
      }
      const search = readGrepTool({ glob, type: text(input.type) });
      const root: Arg = { text: path || ".", matches: null };
      check.refuseSearch(await check.reached(search, [root], state), search);
    }
    return null;
  } catch (err) {
    if (err instanceof Refused) return err.refusal;
    if (err instanceof TooManyFilesError) return { kind: "too-many-files" };
    throw err;
  }
}
