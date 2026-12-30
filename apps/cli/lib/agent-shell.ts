/** A part of a shell word. A glob or a `~` counts only in a part without quotes. */
export type ShellPiece =
  | { kind: "text"; text: string; quoted: boolean }
  | { kind: "variable"; name: string; fallback?: string; quoted: boolean }
  | { kind: "commands"; steps: ShellStep[]; quoted: boolean };

export type ShellWord = ShellPiece[];

export interface ShellCommand {
  words: ShellWord[];
  /** Files after `<`, which the shell reads whatever the program is. */
  inputs: ShellWord[];
  /** Whether it reads the output of the command before it. */
  piped: boolean;
}

/** The parentheses are the edges of a subshell, which keeps its own folder and variables. */
export type ShellStep = ShellCommand | "(" | ")";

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

/** The variable that starts at `at`, and where it ends. */
function readVariable(
  source: string,
  at: number,
): { name: string; fallback?: string; end: number } | null {
  const plain = /^\$([A-Za-z_]\w*)/.exec(source.slice(at, at + 256));
  if (plain) return { name: plain[1]!, end: at + plain[0].length - 1 };
  if (source[at + 1] !== "{") return null;
  const end = source.indexOf("}", at);
  const inner = /^([A-Za-z_]\w*)(?::?[-=]([\s\S]*))?$/.exec(source.slice(at + 2, end));
  return end !== -1 && inner ? { name: inner[1]!, fallback: inner[2], end } : null;
}

/**
 * Splits a shell line into its commands. It knows quotes, escapes, comments and here-documents, so
 * that text about a file is not taken for a read of it.
 */
export function parseShell(line: string): ShellStep[] {
  const source = line.replace(
    /(<<-?\s*(["']?)(\w+)\2[^\n]*)\n[\s\S]*?\n[\t ]*\3(?=\n|$)/g,
    (_, first: string) => first.replace(/<<-?\s*(["']?)\w+\1/, " "),
  );
  const steps: ShellStep[] = [];
  let current: ShellCommand = { words: [], inputs: [], piped: false };
  let word: ShellWord | null = null;
  let redirect: "in" | "out" | null = null;
  let quote: string | null = null;

  const add = (text: string, quoted: boolean) => {
    word ??= [];
    const last = word.at(-1);
    if (last?.kind === "text" && last.quoted === quoted) last.text += text;
    else word.push({ kind: "text", text, quoted });
  };
  const endWord = () => {
    if (word !== null) {
      if (redirect === "in") current.inputs.push(word);
      else if (redirect === null) current.words.push(word);
      redirect = null;
    }
    word = null;
  };
  const endCommand = (piped = false) => {
    endWord();
    redirect = null;
    if (current.words.length > 0 || current.inputs.length > 0) steps.push(current);
    current = { words: [], inputs: [], piped };
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    const next = source[i + 1];
    if (quote === "'") {
      if (char === "'") quote = null;
      else add(char, true);
      continue;
    }
    if (char === "\\") {
      i++;
      if (next === undefined || next === "\n") continue;
      add(quote === '"' && !/[$`"\\]/.test(next) ? char + next : next, true);
    } else if (char === "$" && next === "(") {
      const end = closingParen(source, i + 1);
      word ??= [];
      word.push({
        kind: "commands",
        steps: parseShell(source.slice(i + 2, end)),
        quoted: quote !== null,
      });
      i = end;
    } else if (char === "`") {
      const end = source.indexOf("`", i + 1);
      const stop = end === -1 ? source.length : end;
      word ??= [];
      word.push({
        kind: "commands",
        steps: parseShell(source.slice(i + 1, stop)),
        quoted: quote !== null,
      });
      i = stop;
    } else if (char === "$") {
      const variable = readVariable(source, i);
      if (variable) {
        const { end, ...rest } = variable;
        word ??= [];
        word.push({ kind: "variable", ...rest, quoted: quote !== null });
        i = end;
      } else if (quote !== null || !/["']/.test(next ?? "")) {
        add(char, quote !== null);
      }
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else add(char, true);
    } else if (char === '"' || char === "'") {
      quote = char;
      add("", true);
    } else if (char === "#" && word === null) {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end - 1;
    } else if (char === "&" && next === ">") {
      endWord();
    } else if (char === "<" || char === ">") {
      // The number in `2>file` is not a word of the command.
      if (isNumber(word)) word = null;
      endWord();
      redirect = char === "<" ? "in" : "out";
      if (next === "&" || (char === ">" && next === "|")) i++;
    } else if (char === "|") {
      if (next === "|" || next === "&") i++;
      endCommand(next !== "|");
    } else if (/[;&\n()]/.test(char)) {
      const { piped } = current;
      const isEmpty = current.words.length === 0 && word === null;
      // `a | (b)` and a line that ends with `|` go on with the same pipe.
      endCommand((char === "(" || char === "\n") && isEmpty && piped);
      if (char === "(" || char === ")") steps.push(char);
    } else if (/\s/.test(char)) {
      endWord();
    } else {
      add(char, false);
    }
  }
  endCommand();
  return steps;
}

function isNumber(word: ShellWord | null): boolean {
  const [piece, ...rest] = word ?? [];
  return piece?.kind === "text" && !piece.quoted && rest.length === 0 && /^\d+$/.test(piece.text);
}

/** `a{b,c}` as `ab` and `ac`. A backslash protects a brace or a comma. */
export function expandBraces(pattern: string): string[] {
  for (let open = 0; open < pattern.length; open++) {
    if (pattern[open] === "\\") open++;
    if (pattern[open] !== "{" || pattern[open - 1] === "\\") continue;
    const commas: number[] = [];
    let depth = 0;
    for (let i = open; i < pattern.length; i++) {
      if (pattern[i] === "\\") i++;
      else if (pattern[i] === "{") depth++;
      else if (pattern[i] === "," && depth === 1) commas.push(i);
      else if (pattern[i] === "}" && --depth === 0) {
        if (commas.length === 0) break;
        const edges = [open, ...commas, i];
        return edges
          .slice(1)
          .flatMap((edge, index) =>
            expandBraces(
              pattern.slice(0, open) +
                pattern.slice(edges[index]! + 1, edge) +
                pattern.slice(i + 1),
            ),
          );
      }
    }
  }
  return [pattern];
}

export const escapeShellPattern = (text: string) => text.replace(/[\\*?[\]{},~]/g, "\\$&");
export const unescapeShellPattern = (pattern: string) => pattern.replace(/\\([\s\S])/g, "$1");
export const hasGlob = (pattern: string) => /[*?[]/.test(pattern.replace(/\\[\s\S]/g, ""));
