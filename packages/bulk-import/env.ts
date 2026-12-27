import {
  type BulkImportSecret,
  detectType,
  EMPTY_VALUE_MESSAGE,
  INVALID_KEY_MESSAGE,
  isValidKey,
} from "./validate";

export interface InvalidLine {
  line: number;
  message: string;
}

export interface DotenvParseResult {
  secrets: BulkImportSecret[];
  /** The 1-based line on which each entry of `secrets` starts. */
  lines: number[];
  invalidLines: InvalidLine[];
}

export const MULTILINE_VALUE_MESSAGE = "A value that spans lines needs quotes";
const NOT_AN_ASSIGNMENT_MESSAGE = "Expected KEY=value";
const ASSIGNMENT = /^(?:export\s+)?([^\s=#]+)[ \t]*=[ \t]*/;
const PEM_HEADER = /^-----BEGIN ([^-]+)-----$/;

const DOUBLE_QUOTE_ESCAPES: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  '"': '"',
  "\\": "\\",
};

function findClosingQuote(text: string, start: number, quote: string): number {
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quote === '"' && char === "\\") {
      i++;
      continue;
    }
    if (char === quote) return i;
  }
  return -1;
}

function unescapeDoubleQuoted(value: string): string {
  return value.replace(/\\([nrt"\\])/g, (_, char: string) => DOUBLE_QUOTE_ESCAPES[char] ?? char);
}

function countNewlines(text: string, start: number, end: number): number {
  let count = 0;
  for (let i = start; i < end; i++) {
    if (text[i] === "\n") count++;
  }
  return count;
}

/** What stands after the `=` of an unquoted value, without its inline comment. */
function readUnquoted(raw: string): string {
  const commentIndex = raw.startsWith("#") ? 0 : raw.search(/\s#/);
  return (commentIndex === -1 ? raw : raw.slice(0, commentIndex)).trim();
}

/** The tail of a Base64 block, such as the `==` of `NAME==`, is not a value. */
function isPadding(value: string): boolean {
  return /^=+$/.test(value);
}

/** A valid name, `=`, and a value after it. No line of a PEM block is one. */
function startsAssignment(line: string): boolean {
  const match = ASSIGNMENT.exec(line);
  if (!match?.[1] || !isValidKey(match[1])) return false;
  const rest = readUnquoted(line.slice(match[0].length));
  return rest !== "" && !isPadding(rest);
}

/**
 * Returns the index just after the line that ends the PEM block, without its newline. Returns -1
 * when an assignment comes first, so that a header without its END line hides nothing below it.
 */
function findPemEnd(text: string, start: number, label: string): number {
  const footer = `-----END ${label}-----`;
  let pos = start;
  while (pos < text.length) {
    const newlineIndex = text.indexOf("\n", pos);
    const lineEnd = newlineIndex === -1 ? text.length : newlineIndex;
    const line = text.slice(pos, lineEnd).trim();
    if (line === footer) return lineEnd;
    if (startsAssignment(line)) return -1;
    pos = lineEnd + 1;
  }
  return -1;
}

/**
 * Parses dotenv files written for other tools: `export` prefixes, inline
 * comments, single/double/backtick quotes, multiline quoted values, and
 * `\n`, `\r`, `\t`, `\"`, `\\` escapes inside double quotes.
 *
 * Only a whole assignment is imported: a valid name, `=`, and a value that is
 * not empty. Any other line is reported by number, without its text. Names are
 * stored in plaintext, so a piece of a value (such as a line of an unquoted
 * private key) must never be taken for a name.
 */
export function parseDotenv(content: string): DotenvParseResult {
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const secrets: BulkImportSecret[] = [];
  const lines: number[] = [];
  const invalidLines: InvalidLine[] = [];

  let pos = 0;
  let line = 1;

  while (pos < text.length) {
    const newlineIndex = text.indexOf("\n", pos);
    const lineEnd = newlineIndex === -1 ? text.length : newlineIndex;
    const rawLine = text.slice(pos, lineEnd);
    const trimmed = rawLine.trimStart();

    const nextLine = () => {
      pos = lineEnd + 1;
      line++;
    };

    if (trimmed === "" || trimmed.startsWith("#")) {
      nextLine();
      continue;
    }

    const match = ASSIGNMENT.exec(trimmed);
    if (!match?.[1]) {
      invalidLines.push({ line, message: NOT_AN_ASSIGNMENT_MESSAGE });
      nextLine();
      continue;
    }

    const key = match[1];
    const valueStart = pos + (rawLine.length - trimmed.length) + match[0].length;
    const quote = text[valueStart];
    let value: string;
    let entryEnd = lineEnd;
    let problem: string | undefined;

    if (quote === '"' || quote === "'" || quote === "`") {
      const closeIndex = findClosingQuote(text, valueStart + 1, quote);
      if (closeIndex === -1) {
        invalidLines.push({ line, message: `Unterminated ${quote} quote` });
        nextLine();
        continue;
      }

      const inner = text.slice(valueStart + 1, closeIndex);
      value = quote === '"' ? unescapeDoubleQuoted(inner) : inner;

      const closeLineEnd = text.indexOf("\n", closeIndex);
      entryEnd = closeLineEnd === -1 ? text.length : closeLineEnd;
    } else {
      value = readUnquoted(text.slice(valueStart, lineEnd));

      const pemLabel = PEM_HEADER.exec(value)?.[1];
      if (pemLabel) {
        problem = MULTILINE_VALUE_MESSAGE;
        const pemEnd = findPemEnd(text, lineEnd + 1, pemLabel);
        if (pemEnd !== -1) entryEnd = pemEnd;
      } else if (isPadding(value)) {
        problem = NOT_AN_ASSIGNMENT_MESSAGE;
      }
    }

    if (!problem && !isValidKey(key)) problem = INVALID_KEY_MESSAGE;
    if (!problem && value === "") problem = EMPTY_VALUE_MESSAGE;

    if (problem) {
      invalidLines.push({ line, message: problem });
    } else {
      secrets.push({ key, value, type: detectType(value) });
      lines.push(line);
    }

    line += countNewlines(text, pos, entryEnd) + 1;
    pos = entryEnd + 1;
  }

  return { secrets, lines, invalidLines };
}
