import { basename, dirname, relative, sep } from "node:path";
import { globToRegExp } from "./agent-glob";

/** A secret file below the folder that a search starts in. */
export interface SearchCandidate {
  path: string;
  /** A symbolic link, which most searches skip. */
  link: boolean;
  /** The folder of the search as the command names it, and its full path. */
  given: string;
  root: string;
  /** The folder that the command runs in. */
  cwd: string;
}

export interface Search {
  /** The files and folders it names, as indexes into the arguments. */
  operands: number[];
  /** Whether it goes into folders. Without operands it then searches the current one. */
  recursive: boolean;
  /** Files that the patterns come from. */
  patternFiles?: string[];
  /** It prints the names of files, not their content. */
  namesOnly?: boolean;
  reaches(file: SearchCandidate): Promise<boolean>;
  /** The options that leave files with these names out. */
  exclude(names: readonly string[]): string;
}

const shellQuote = (word: string) =>
  /^[\w.@%+=:/-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
const globEscape = (name: string) => name.replace(/[\\*?[\]{}]/g, "\\$&");
const forEachName =
  (option: (name: string) => string) =>
  (names: readonly string[]): string =>
    names.map((name) => option(globEscape(name))).join(" ");

const slashes = (path: string) => path.split(sep).join("/");

/** Each folder between the start of the search and the file, then the file. */
function pathsBelow(file: SearchCandidate): string[] {
  const parts = slashes(relative(file.root, file.path)).split("/");
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

async function gitSays(path: string, ...args: string[]): Promise<boolean> {
  try {
    const git = Bun.spawn(
      [
        "git",
        "-c",
        "core.fsmonitor=false",
        "-C",
        dirname(path),
        ...args,
        "--",
        `./${basename(path)}`,
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    return (await git.exited) === 0;
  } catch {
    return false;
  }
}

/** Git ignores it, so ripgrep and its relatives skip it. False when there is no repository. */
const isIgnored = (path: string) => gitSays(path, "check-ignore", "-q");
const isTracked = (path: string) => gitSays(path, "ls-files", "--error-unmatch");

interface Option {
  name: string;
  value: string;
}

/** Splits arguments into options and operands. `withValue` are the options that take the next word. */
function readOptions(
  args: readonly string[],
  withValue: { short: string; long: readonly string[] },
): { options: Option[]; operands: number[] } {
  const options: Option[] = [];
  const operands: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") {
      for (let rest = i + 1; rest < args.length; rest++) operands.push(rest);
      break;
    }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      if (equals !== -1) {
        options.push({ name: arg.slice(0, equals), value: arg.slice(equals + 1) });
      } else {
        const takesNext = withValue.long.includes(arg.slice(2));
        options.push({ name: arg, value: takesNext ? (args[++i] ?? "") : "" });
      }
    } else if (arg.startsWith("-") && arg !== "-") {
      for (let at = 1; at < arg.length; at++) {
        const name = `-${arg[at]}`;
        if (!withValue.short.includes(arg[at]!)) {
          options.push({ name, value: "" });
          continue;
        }
        const value = arg.slice(at + 1).replace(/^=/, "") || (args[++i] ?? "");
        options.push({ name, value });
        break;
      }
    } else {
      operands.push(i);
    }
  }
  return { options, operands };
}

const has = (options: readonly Option[], ...names: string[]) =>
  options.some(({ name }) => names.includes(name));

const patternFiles = (options: readonly Option[]) =>
  options.filter(({ name }) => name === "-f" || name === "--file").map(({ value }) => value);

const GIVES_PATTERN = ["-e", "-f", "--regexp", "--file"];

const GREP_VALUES = {
  short: "efmABCdD",
  long: [
    "after-context",
    "before-context",
    "binary-files",
    "context",
    "devices",
    "directories",
    "exclude",
    "exclude-dir",
    "exclude-from",
    "file",
    "include",
    "include-dir",
    "label",
    "max-count",
    "regexp",
  ],
};

function readGrep(program: string, args: readonly string[]): Search {
  const { options, operands } = readOptions(args, GREP_VALUES);
  const rules = options
    .filter(({ name }) => name === "--include" || name === "--exclude")
    .map(({ name, value }) => ({ include: name === "--include", glob: globToRegExp(value) }));
  const folders = options
    .filter(({ name }) => name === "--exclude-dir")
    .map(({ value }) => globToRegExp(value));
  const follows = has(options, "-R", "--dereference-recursive");
  return {
    operands: has(options, ...GIVES_PATTERN) ? operands : operands.slice(1),
    patternFiles: patternFiles(options),
    recursive:
      program === "rgrep" ||
      follows ||
      has(options, "-r", "--recursive") ||
      options.some(({ name, value }) => /^(?:-d|--directories)$/.test(name) && value === "recurse"),
    async reaches(file) {
      if (file.link && !follows) return false;
      const parents = pathsBelow(file).slice(0, -1);
      if (parents.some((path) => folders.some((glob) => glob?.test(basename(path))))) return false;
      const match = rules.findLast(({ glob }) => glob?.test(basename(file.path)));
      return match ? match.include : !rules[0]?.include;
    },
    exclude: forEachName((name) => `--exclude=${shellQuote(name)}`),
  };
}

/** A glob of ripgrep: without a slash it matches a name anywhere, and otherwise a path. */
interface PathGlob {
  include: boolean;
  matches(path: string, isFolder: boolean): boolean;
}

function readPathGlob(value: string, ignoreCase = false): PathGlob {
  const include = !value.startsWith("!");
  let pattern = include ? value : value.slice(1);
  const folderOnly = pattern.endsWith("/");
  if (folderOnly) pattern = pattern.slice(0, -1);
  const byName = !pattern.includes("/");
  const glob = globToRegExp(pattern.replace(/^\//, ""), { slash: true, braces: true, ignoreCase });
  return {
    include,
    matches: (path, isFolder) =>
      (isFolder || !folderOnly) && (glob?.test(byName ? basename(path) : path) ?? false),
  };
}

/** Types of ripgrep that no secret file has. */
const CODE_TYPES = new Set(
  (
    "asm astro c clojure cpp cs csharp css dart elixir elm erlang fsharp go graphql h haskell html " +
    "java jl js julia jsx kotlin less lua markdown md mdx objc objcpp ocaml perl php prisma " +
    "protobuf py python r ruby rust sass scala solidity sql svelte swift ts tsx typescript vue zig"
  ).split(" "),
);

interface RipgrepScope {
  globs: PathGlob[];
  types: string[];
  hidden: boolean;
  ignoreFiles: boolean;
  follows: boolean;
}

async function ripgrepReaches(file: SearchCandidate, scope: RipgrepScope): Promise<boolean> {
  if (file.link && !scope.follows) return false;
  if (scope.types.length > 0 && scope.types.every((type) => CODE_TYPES.has(type))) return false;
  const paths = pathsBelow(file);
  for (const [index, path] of paths.entries()) {
    const isFile = index === paths.length - 1;
    const fromCwd = slashes(relative(file.cwd, `${file.root}/${path}`));
    const match = scope.globs.findLast((glob) => glob.matches(fromCwd, !isFile));
    if (match && !match.include) return false;
    // A glob that names the file wins over the rules for hidden and ignored files.
    if (match && isFile) return true;
    if (!match && isFile && scope.globs.some(({ include }) => include)) return false;
    if (!match && !scope.hidden && basename(path).startsWith(".")) return false;
  }
  if (!scope.ignoreFiles) return true;
  // It searches an ignored folder when the command names that folder.
  const namesIgnored = relative(file.root, file.cwd) !== "" && (await isIgnored(file.root));
  return namesIgnored || !(await isIgnored(file.path));
}

const RIPGREP_VALUES = {
  short: "efgtTmABCMjrEd",
  long: [
    "after-context",
    "before-context",
    "color",
    "colors",
    "context",
    "context-separator",
    "dfa-size-limit",
    "encoding",
    "engine",
    "field-context-separator",
    "field-match-separator",
    "file",
    "generate",
    "glob",
    "hostname-bin",
    "hyperlink-format",
    "iglob",
    "ignore-file",
    "max-columns",
    "max-count",
    "max-depth",
    "max-filesize",
    "maxdepth",
    "path-separator",
    "pre",
    "pre-glob",
    "regex-size-limit",
    "regexp",
    "replace",
    "sort",
    "sortr",
    "threads",
    "type",
    "type-add",
    "type-clear",
    "type-not",
  ],
};

function readRipgrep(args: readonly string[], config: readonly string[], piped: boolean): Search {
  const { options: given, operands } = readOptions(args, RIPGREP_VALUES);
  const options = [...readOptions(config, RIPGREP_VALUES).options, ...given];
  const unrestricted = options.filter(({ name }) => /^(?:-u|--unrestricted)$/.test(name)).length;
  const namesOnly = has(options, "--files");
  const files = namesOnly || has(options, ...GIVES_PATTERN) ? operands : operands.slice(1);
  const scope: RipgrepScope = {
    globs: options
      .filter(({ name }) => /^(?:-g|--glob|--iglob)$/.test(name))
      .map(({ name, value }) => readPathGlob(value, name === "--iglob")),
    types: options.filter(({ name }) => /^(?:-t|--type)$/.test(name)).map(({ value }) => value),
    hidden: unrestricted > 1 || has(options, "-.", "--hidden"),
    ignoreFiles:
      unrestricted === 0 &&
      !options.some(
        ({ name }) => /^--no-ignore(?!-messages)/.test(name) || name === "--ignore-file",
      ),
    follows: has(options, "-L", "--follow"),
  };
  return {
    operands: files,
    patternFiles: patternFiles(options),
    // Without a path, it reads what is piped into it.
    recursive:
      (files.length > 0 || !piped || namesOnly) &&
      !has(options, "-h", "--help", "-V", "--version", "--type-list"),
    namesOnly,
    reaches: (file) => ripgrepReaches(file, scope),
    exclude: forEachName((name) => `-g '!${name.replace(/'/g, `'\\''`)}'`),
  };
}

const AG_VALUES = {
  short: "ABCGmpW",
  long: ["after", "before", "context", "depth", "ignore", "ignore-dir", "max-count", "width"],
};

function readAg(args: readonly string[], piped: boolean): Search {
  const { options, operands } = readOptions(args, AG_VALUES);
  const scope: RipgrepScope = {
    globs: options
      .filter(({ name }) => name === "--ignore" || name === "--ignore-dir")
      .map(({ value }) => readPathGlob(`!${value}`)),
    types: [],
    hidden: has(options, "--hidden", "-u", "--unrestricted"),
    ignoreFiles: !has(
      options,
      "-a",
      "--all-types",
      "-t",
      "--all-text",
      "-u",
      "--unrestricted",
      "-U",
    ),
    follows: has(options, "-f", "--follow"),
  };
  return {
    operands: operands.slice(1),
    recursive: (operands.length > 1 || !piped) && !has(options, "-h", "--help", "-V", "--version"),
    reaches: (file) => ripgrepReaches(file, scope),
    exclude: forEachName((name) => `--ignore ${shellQuote(name)}`),
  };
}

const GIT_GREP_VALUES = {
  short: "efmABC",
  long: ["after-context", "before-context", "context", "max-count", "max-depth", "threads"],
};

function readGitGrep(args: readonly string[]): Search {
  const { options, operands } = readOptions(args, GIT_GREP_VALUES);
  const specs = has(options, "-e", "-f") ? operands : operands.slice(1);
  const read = (index: number) => {
    const magic = /^:(?:([!^])|\(([^)]*)\))([\s\S]*)$/.exec(args[index]!);
    const words = magic?.[2]?.split(",") ?? [];
    const value = (magic ? magic[3]! : args[index]!).replace(/^\.\//, "").replace(/\/$/, "");
    const glob = globToRegExp(value, { slash: words.includes("glob") });
    return {
      index,
      excludes: magic?.[1] !== undefined || words.includes("exclude"),
      isGlob: magic !== null || /[*?[]/.test(value),
      matches: (path: string) =>
        value === "." || path === value || path.startsWith(`${value}/`) || glob?.test(path),
    };
  };
  const all = specs.map(read);
  const globs = all.filter((spec) => spec.isGlob && !spec.excludes);
  const excluded = all.filter((spec) => spec.excludes);
  const anyFile = has(options, "--no-index", "--no-exclude-standard");
  return {
    patternFiles: options.filter(({ name }) => name === "-f").map(({ value }) => value),
    // The rest can also be a commit, which no folder has the name of.
    operands: all.filter((spec) => !spec.isGlob).map((spec) => spec.index),
    recursive: true,
    async reaches(file) {
      if (file.link) return false;
      const path = slashes(relative(file.cwd, file.path));
      if (excluded.some((spec) => spec.matches(path))) return false;
      if (globs.length > 0 && !globs.some((spec) => spec.matches(path))) return false;
      if (anyFile) return true;
      if (await isTracked(file.path)) return true;
      return has(options, "--untracked") && !(await isIgnored(file.path));
    },
    exclude: forEachName((name) => `':(exclude,glob)**/${name.replace(/'/g, `'\\''`)}'`),
  };
}

export const SEARCHERS = new Set(["ag", "egrep", "fgrep", "grep", "rg", "rgrep", "ugrep"]);

export function readSearch(
  program: string,
  args: readonly string[],
  context: { piped: boolean; ripgrepConfig: readonly string[] },
): Search {
  if (program === "rg") return readRipgrep(args, context.ripgrepConfig, context.piped);
  if (program === "ag") return readAg(args, context.piped);
  if (program === "git") return readGitGrep(args);
  return readGrep(program, args);
}

/** The Grep tool of Claude Code runs ripgrep with `--hidden`, and git's ignore list applies. */
export function readGrepTool(input: { glob: string; type: string }): Search {
  const globs = input.glob
    .split(/\s+/)
    .flatMap((glob) => (/\{.*\}/.test(glob) ? [glob] : glob.split(",")))
    .filter(Boolean);
  const scope: RipgrepScope = {
    globs: globs.map((glob) => readPathGlob(glob)),
    types: input.type ? [input.type] : [],
    hidden: true,
    ignoreFiles: true,
    follows: false,
  };
  return {
    operands: [],
    recursive: true,
    reaches: (file) => ripgrepReaches(file, scope),
    exclude(names) {
      const escaped = names.map(globEscape);
      const added = escaped.length === 1 ? `!${escaped[0]}` : `!{${escaped.join(",")}}`;
      return `glob: ${JSON.stringify([...globs, added].join(" "))}`;
    },
  };
}

/** Paths of `git ls-files`: what is tracked below the current folder. */
export const trackedFiles: Search = {
  operands: [],
  recursive: true,
  namesOnly: true,
  reaches: (file) => isTracked(file.path),
  exclude: () => "",
};

/** True, false, or null for a test that this doesn't know. */
type Answer = boolean | null;

interface Visit {
  path: string;
  name: string;
  type: "d" | "f" | "l";
  depth: number;
  /** False behind a test with an unknown answer. */
  certain: boolean;
  /** `-exec` with a program that reads. */
  read: boolean;
  pruned: boolean;
}

type FindTest = (visit: Visit) => Answer;

/** Tests of `find` that take one argument and that this doesn't answer. */
const FIND_UNKNOWN = new Set(
  (
    "-amin -anewer -atime -cmin -cnewer -context -ctime -fls -fprint -fprint0 -fstype -gid -group " +
    "-ilname -inum -iregex -links -lname -mmin -mtime -newer -perm -printf -regex -regextype -samefile " +
    "-size -uid -used -user -xtype"
  ).split(" "),
);
const FIND_TRUE = new Set("-d -depth -follow -mount -noleaf -print -print0 -true -xdev".split(" "));

export interface FindSearch extends Search {
  /** Whether it hands the file to a program that reads it. */
  readsFile(file: SearchCandidate): Promise<boolean>;
}

/** Reads a `find` command. `isHarmless` says if a program after `-exec` leaves the content alone. */
export function readFind(
  args: readonly string[],
  isHarmless: (command: readonly string[]) => boolean,
): FindSearch {
  const operands: number[] = [];
  let at = 0;
  let follows = false;
  for (; /^-(?:[HLPEXdsx]+|O\d)$/.test(args[at] ?? "") && args[at] !== "-d"; at++) {
    if (args[at]!.includes("L")) follows = true;
  }
  for (; at < args.length && !/^(?:-.*|[(!),])$/.test(args[at]!); at++) operands.push(at);

  let maxDepth = Number.POSITIVE_INFINITY;
  let minDepth = 0;
  const glob = (options: { ignoreCase: boolean }) => globToRegExp(args[at++] ?? "", options);

  const primary = (): FindTest => {
    const word = args[at++]!;
    const name = word.toLowerCase();
    if (word === "(") {
      const inner = list();
      if (args[at] === ")") at++;
      return inner;
    }
    if (word === "!" || word === "-not") {
      const inner = primary();
      return (visit) => {
        const answer = inner(visit);
        return answer === null ? null : !answer;
      };
    }
    if (name === "-name" || name === "-iname") {
      const pattern = glob({ ignoreCase: name === "-iname" });
      return (visit) => pattern?.test(visit.name) ?? null;
    }
    if (/^-i?(?:path|wholename)$/.test(name)) {
      const pattern = glob({ ignoreCase: name.startsWith("-i") });
      return (visit) => pattern?.test(visit.path) ?? null;
    }
    if (word === "-type") {
      const types = args[at++] ?? "";
      return (visit) => types.includes(visit.type);
    }
    if (word === "-maxdepth" || word === "-mindepth") {
      const depth = Number(args[at++]);
      if (word === "-maxdepth" && depth >= 0) maxDepth = depth;
      if (word === "-mindepth" && depth >= 0) minDepth = depth;
      return () => true;
    }
    if (word === "-prune") {
      return (visit) => {
        if (visit.certain) visit.pruned = true;
        return true;
      };
    }
    if (/^-(?:exec|ok)(?:dir)?$/.test(word)) {
      const start = at;
      while (at < args.length && args[at] !== ";" && !(args[at] === "+" && args[at - 1] === "{}")) {
        at++;
      }
      const harmless = isHarmless(args.slice(start, at++));
      return (visit) => {
        if (!harmless) visit.read = true;
        return null;
      };
    }
    if (word === "-false") return () => false;
    if (FIND_TRUE.has(word)) return () => true;
    if (FIND_UNKNOWN.has(word) || word.startsWith("-newer")) at++;
    return () => null;
  };

  const and = (): FindTest => {
    let left = primary();
    while (at < args.length && !/^(?:-o|-or|,|\))$/.test(args[at]!)) {
      if (args[at] === "-a" || args[at] === "-and") at++;
      if (at >= args.length) break;
      const first = left;
      const second = primary();
      left = (visit) => {
        const answer = first(visit);
        if (answer === false) return false;
        const next = guarded(second, visit, answer);
        return next === false ? false : answer === null ? null : next;
      };
    }
    return left;
  };

  const or = (): FindTest => {
    let left = and();
    while (args[at] === "-o" || args[at] === "-or") {
      at++;
      if (at >= args.length) break;
      const first = left;
      const second = and();
      left = (visit) => {
        const answer = first(visit);
        if (answer === true) return true;
        const next = guarded(second, visit, answer);
        return next === true ? true : answer === null ? null : next;
      };
    }
    return left;
  };

  const list = (): FindTest => {
    let left = or();
    while (args[at] === ",") {
      at++;
      const first = left;
      const second = or();
      left = (visit) => {
        first(visit);
        return second(visit);
      };
    }
    return left;
  };

  const test: FindTest = at < args.length ? list() : () => true;

  const visitFile = (file: SearchCandidate): { read: boolean; listed: boolean } => {
    const below = pathsBelow(file);
    const start = file.given.replace(/(?<=.)\/+$/, "");
    for (const [depth, path] of ["", ...below].entries()) {
      const isFile = depth === below.length;
      const visit: Visit = {
        path: path ? `${start}/${path}` : start,
        name: basename(path || start),
        type: !isFile ? "d" : file.link && !follows ? "l" : "f",
        depth,
        certain: true,
        read: false,
        pruned: false,
      };
      if (depth > maxDepth) break;
      const answer = depth < minDepth ? false : test(visit);
      if (isFile) return { read: visit.read, listed: answer !== false };
      if (visit.pruned) break;
    }
    return { read: false, listed: false };
  };

  return {
    operands,
    recursive: true,
    namesOnly: true,
    reaches: async (file) => visitFile(file).listed,
    readsFile: async (file) => visitFile(file).read,
    exclude: (names) =>
      `${forEachName((name) => `-not -name ${shellQuote(name)}`)(names)} before -exec`,
  };
}

function guarded(test: FindTest, visit: Visit, before: Answer): Answer {
  if (before !== null) return test(visit);
  const { certain } = visit;
  visit.certain = false;
  const answer = test(visit);
  visit.certain = certain;
  return answer;
}
