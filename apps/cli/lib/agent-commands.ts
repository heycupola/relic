/**
 * Relic commands that only a person may run: each turns the key on this device into something that
 * works elsewhere, locks the person out, or records a person's word on an app. They ask for a
 * terminal, and an agent can imitate one, so the guard refuses them by name.
 */
const PERSON_COMMANDS = [
  "recovery create",
  "recovery remove",
  "password change",
  "password reset",
  "device approve",
  "unlock --device",
  "usage confirm",
  "usage retire",
  "usage recording",
];

/**
 * Relic commands that print secret values or start a program with them. The agent policy and the
 * approval apply to `run-with-secrets` of the MCP server, and these go around both.
 */
const VALUE_COMMANDS = [
  "run",
  "export",
  "shell",
  "access run",
  "env run",
  "env use",
  "secrets get",
  "history --reveal",
  "vault reveal",
  "mcp --approval off",
];

const GUARDED_COMMANDS = [
  ...PERSON_COMMANDS.map((line) => ({ kind: "person" as const, parts: line.split(" ") })),
  ...VALUE_COMMANDS.map((line) => ({ kind: "values" as const, parts: line.split(" ") })),
];

/** A Relic command that an agent may not run. */
export type GuardedCommand =
  | { kind: "person"; command: string }
  | { kind: "values"; command: string }
  /** The name of the command comes from a variable that the guard doesn't know. */
  | { kind: "unclear" };

/** The terminal UI alone can do all that a person can. */
const TERMINAL_UI: GuardedCommand = { kind: "person", command: "relic" };

/** Programs that run a line of text, mostly in a terminal of their own. */
const LAUNCHERS = new Set(
  (
    "abduco at awk bash batch bunx byobu cmd dash dtach empty entr env eval expect fish gawk ksh mawk npx open osascript parallel " +
    "powershell pwsh runuser screen script sh socat ssh start-process su tmux ttyd unbuffer watch zellij zsh"
  ).split(" "),
);
const INTERPRETERS = /^(?:bun|deno|node|osascript|perl|php|python|ruby|tclsh|wish)[\d.]*$/;
const CODE_OPTION = /^(?:-[a-z]*[cepr]|--(?:eval|print)|exec)$/i;
/** `script -qec relic` and `tmux new -d relic` run it. In `tmux new -s relic` it is a name. */
const COMMAND_OPTION = /^-\w*[cdm]$/;
const HELP = new Set(["--help", "-h", "--version", "-V"]);

const programName = (word: string): string =>
  (word.split(/[\\/]/).at(-1) ?? "").toLowerCase().replace(/\.(?:exe|cmd|bat|js)$/, "");
export const isRelic = (word: string): boolean => programName(word).replace(/@.*$/, "") === "relic";

/** Options of a command group that take the next word, as in `relic secrets -e dev get KEY`. */
const VALUE_OPTIONS = new Set(
  "-e --environment -f --folder -p --project --profile -s --scope".split(" "),
);
/** `pnpm --filter relic run build` and `make -C relic export` name a folder or a package. */
const BUILD_TOOLS = new Set(["bun", "make", "npm", "pnpm", "turbo", "yarn"]);
const PLACE_OPTION = /^(?:-[CFw]|--(?:cwd|dir|directory|filter|prefix|workspace)|workspace)$/;

/** The command that starts at a `relic` in a list of words, when an agent may not run it. */
function commandAfter(words: readonly string[], relic: number): GuardedCommand | null {
  const rest = words
    .slice(relic + 1)
    .flatMap((word) => (word.startsWith("--") && word.includes("=") ? word.split("=") : [word]));
  // Relic reads `relic -- run` as `relic run`.
  while (rest[0] === "--") rest.shift();
  if (HELP.has(rest[0] ?? "")) return null;
  const names = rest
    .map((word, index) => ({ word, index }))
    .filter(
      ({ word, index }) => !word.startsWith("-") && !VALUE_OPTIONS.has(rest[index - 1] ?? ""),
    );
  if (names[0]?.word.startsWith("$")) return { kind: "unclear" };
  const end = rest.indexOf("--");
  const own = end === -1 ? rest : rest.slice(0, end);

  for (const { kind, parts } of GUARDED_COMMANDS) {
    const [command, action, value] = parts;
    if (names[0]?.word !== command) continue;
    let last = names[0]!.index;
    if (action?.startsWith("-")) {
      const at = own.indexOf(action);
      if (at === -1 || (value && own[at + 1] !== value)) continue;
    } else if (action) {
      if (names[1]?.word.startsWith("$")) return { kind: "unclear" };
      if (names[1]?.word !== action) continue;
      last = names[1].index;
    }
    // Further back, `--help` can be the value of an option or belong to the command that it starts.
    if (HELP.has(rest[last + 1] ?? "")) return null;
    return { kind, command: `relic ${parts.join(" ")}` };
  }
  return null;
}

/** The words of code in any language: `['relic', 'recovery']` and `relic recovery` read the same. */
const wordsOf = (code: string): string[] => code.split(/[\s,;|&"'`()[\]{}<>\\]+/).filter(Boolean);

/** A guarded command anywhere in a piece of code. */
export function guardedCommandInCode(code: string): GuardedCommand | null {
  for (const line of code.split(/\n|;|&&|\|\|/)) {
    const words = wordsOf(line);
    for (const [index, word] of words.entries()) {
      const found = isRelic(word) ? commandAfter(words, index) : null;
      if (found) return found;
    }
    if (words.length === 1 && isRelic(words[0]!)) return TERMINAL_UI;
  }
  return null;
}

export const runsCode = (program: string): boolean =>
  LAUNCHERS.has(programName(program)) || INTERPRETERS.test(programName(program));

/**
 * The Relic command that a call would run although an agent may not, or null. `words` is the whole
 * command, `program` the index of what it starts after wrappers such as `sudo`, and `input` what an
 * earlier command prints into it.
 */
export function guardedCommand(
  words: readonly string[],
  program: number,
  input: readonly string[],
): GuardedCommand | null {
  const isBuild = BUILD_TOOLS.has(programName(words[program] ?? ""));
  // Any program can be one that starts the rest of its arguments.
  for (const [index, word] of words.entries()) {
    if (!isRelic(word)) continue;
    if (isBuild && index > program && PLACE_OPTION.test(words[index - 1]!)) continue;
    const found = commandAfter(words.slice(index).flatMap(wordsOf), 0);
    if (found) return found;
  }
  let last = words.length - 1;
  while (words[last] === "--") last--;
  const isLastRelic = last >= program && isRelic(words[last] ?? "");
  if (isLastRelic && last === program) return TERMINAL_UI;

  const launchers = words.filter((word) => LAUNCHERS.has(programName(word)));
  const isInterpreter = INTERPRETERS.test(programName(words[program] ?? ""));
  if (launchers.length === 0 && !isInterpreter) return null;
  if (launchers.length > 0 && isRelicStarted(words)) return TERMINAL_UI;
  for (const text of input) {
    const found = guardedCommandInCode(text);
    if (found) return found;
  }
  if (launchers.length === 0 && !words.some((word) => CODE_OPTION.test(word))) return null;
  for (const word of words) {
    const found = /[\s,]/.test(word) ? guardedCommandInCode(word) : null;
    if (found) return found;
  }
  return null;
}

const isRelicStarted = (words: readonly string[]): boolean =>
  words.some((word, index) => index > 0 && isRelic(word) && COMMAND_OPTION.test(words[index - 1]!));

/** The here-documents and here-strings that a line gives to a shell or another launcher. */
export function guardedCommandInHeredocs(line: string): GuardedCommand | null {
  const documents = line.matchAll(
    /([^\n]*)<<-?\s*(["']?)(\w+)\2([^\n]*)\n([\s\S]*?)\n[\t ]*\3(?=\n|$)/g,
  );
  for (const [, before = "", , , after = "", body = ""] of documents) {
    if (!wordsOf(`${before} ${after}`).some(runsCode)) continue;
    const found = guardedCommandInCode(body);
    if (found) return found;
  }
  for (const [, before = "", quoted, plain] of line.matchAll(
    /([^\n]*)<<<\s*(?:(["'][^"']*["'])|(\S+))/g,
  )) {
    if (!wordsOf(before).some(runsCode)) continue;
    const found = guardedCommandInCode(quoted ?? plain ?? "");
    if (found) return found;
  }
  return null;
}
