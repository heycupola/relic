/**
 * Relic commands that only a person may run: each turns the key on this device into something that
 * works elsewhere, locks the person out, or records a person's word on an app. They ask for a terminal, and an agent can imitate one,
 * so the guard refuses them by name.
 */
const PERSON_COMMANDS: readonly (readonly string[])[] = [
  ["recovery", "create"],
  ["recovery", "remove"],
  ["password", "change"],
  ["password", "reset"],
  ["device", "approve"],
  ["unlock", "--device"],
  ["usage", "confirm"],
  ["usage", "retire"],
  ["usage", "recording"],
];

/** Programs that run a line of text, mostly in a terminal of their own. */
const LAUNCHERS = new Set(
  (
    "abduco at batch bash byobu cmd dash dtach empty entr eval expect fish ksh open osascript parallel " +
    "powershell pwsh runuser screen script sh socat ssh start-process su tmux ttyd unbuffer watch zellij zsh"
  ).split(" "),
);
const INTERPRETERS = /^(?:bun|deno|node|osascript|perl|php|python|ruby|tclsh|wish)[\d.]*$/;
const CODE_OPTION = /^(?:-[a-z]*[cepr]|--(?:eval|print))$/i;
/** `script -qec relic` and `tmux new -d relic` run it. In `tmux new -s relic` it is a name. */
const COMMAND_OPTION = /^-\w*[cdm]$/;
const HELP = new Set(["--help", "-h", "--version", "-V"]);

const programName = (word: string): string =>
  (word.split(/[\\/]/).at(-1) ?? "").toLowerCase().replace(/\.(?:exe|cmd|bat|js)$/, "");
const isRelic = (word: string): boolean => programName(word).replace(/@.*$/, "") === "relic";

/** The command that starts at a `relic` in a list of words, when a person has to run it. */
function commandAfter(words: readonly string[], relic: number): string | null {
  const rest = words.slice(relic + 1);
  const end = rest.indexOf("--");
  const own = end === -1 ? rest : rest.slice(0, end);
  if (own.some((word) => HELP.has(word))) return null;
  const names = own.filter((word) => !word.startsWith("-"));
  for (const [command, action] of PERSON_COMMANDS) {
    if (names[0] !== command) continue;
    if (action!.startsWith("-") ? own.includes(action!) : names[1] === action) {
      return `relic ${command} ${action}`;
    }
  }
  return null;
}

/** The words of code in any language: `['relic', 'recovery']` and `relic recovery` read the same. */
const wordsOf = (code: string): string[] => code.split(/[\s,;|&"'`()[\]{}<>\\]+/).filter(Boolean);

/** A person's command anywhere in a piece of code. */
export function personCommandInCode(code: string): string | null {
  for (const line of code.split(/\n|;|&&|\|\|/)) {
    const words = wordsOf(line);
    for (const [index, word] of words.entries()) {
      const found = isRelic(word) ? commandAfter(words, index) : null;
      if (found) return found;
    }
    // The terminal UI alone can do all of it.
    if (words.length === 1 && isRelic(words[0]!)) return "relic";
  }
  return null;
}

export const runsCode = (program: string): boolean =>
  LAUNCHERS.has(programName(program)) || INTERPRETERS.test(programName(program));

/**
 * The Relic command that a call would run although it needs a person, or null. `words` is the whole
 * command, `program` the index of what it starts after wrappers such as `sudo`, and `input` what an
 * earlier command prints into it.
 */
export function personCommand(
  words: readonly string[],
  program: number,
  input: readonly string[],
): string | null {
  // Any program can be one that starts the rest of its arguments.
  for (const [index, word] of words.entries()) {
    if (!isRelic(word)) continue;
    const found = commandAfter(words.slice(index).flatMap(wordsOf), 0);
    if (found) return found;
  }
  const last = words.length - 1;
  const isLastRelic = last >= program && isRelic(words[last] ?? "");
  if (isLastRelic && last === program) return "relic";

  const launchers = words.filter((word) => LAUNCHERS.has(programName(word)));
  const isInterpreter = INTERPRETERS.test(programName(words[program] ?? ""));
  if (launchers.length === 0 && !isInterpreter) return null;
  if (launchers.length > 0 && isRelicStarted(words)) return "relic";
  for (const text of input) {
    const found = personCommandInCode(text);
    if (found) return found;
  }
  if (launchers.length === 0 && !words.some((word) => CODE_OPTION.test(word))) return null;
  for (const word of words) {
    const found = /[\s,]/.test(word) ? personCommandInCode(word) : null;
    if (found) return found;
  }
  return null;
}

const isRelicStarted = (words: readonly string[]): boolean =>
  words.some((word, index) => index > 0 && isRelic(word) && COMMAND_OPTION.test(words[index - 1]!));

/** The here-documents and here-strings that a line gives to a shell or another launcher. */
export function personCommandInHeredocs(line: string): string | null {
  const documents = line.matchAll(
    /([^\n]*)<<-?\s*(["']?)(\w+)\2([^\n]*)\n([\s\S]*?)\n[\t ]*\3(?=\n|$)/g,
  );
  for (const [, before = "", , , after = "", body = ""] of documents) {
    if (!wordsOf(`${before} ${after}`).some(runsCode)) continue;
    const found = personCommandInCode(body);
    if (found) return found;
  }
  for (const [, before = "", quoted, plain] of line.matchAll(
    /([^\n]*)<<<\s*(?:(["'][^"']*["'])|(\S+))/g,
  )) {
    if (!wordsOf(before).some(runsCode)) continue;
    const found = personCommandInCode(quoted ?? plain ?? "");
    if (found) return found;
  }
  return null;
}
