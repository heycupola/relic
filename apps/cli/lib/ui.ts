/**
 * What a command prints for a person. `--json` output does not come through here.
 *
 * A status line is a colored drawing and a message in the default color. Text that belongs to it
 * sits under the message, dim. A command to run next is bold. Everything starts at the left edge.
 */
import { stripVTControlCharacters } from "node:util";
import { updateSettings } from "@clack/prompts";
import { DOT_BANG, DOT_CROSS, DOT_POINT, DOT_TICK } from "@repo/tui/utils/dots";
import ora, { type Ora } from "ora";
import pc from "picocolors";

// Prompts start at the left edge too, without the rail clack draws beside them.
updateSettings({ withGuide: false });

export type Status = "ok" | "fail" | "warn" | "note";

/** What the layout needs to know about a stream. A file or a pipe has neither. */
export type Stream = Partial<Pick<NodeJS.WriteStream, "isTTY" | "columns">>;
type Style = (text: string) => string;

const DOTS: Record<Status, string> = {
  ok: pc.green(DOT_TICK),
  fail: pc.red(DOT_CROSS),
  warn: pc.yellow(DOT_BANG),
  note: pc.dim(DOT_POINT),
};

// What ora prints where it does not animate, so its lines and ours match in a log or a pipe.
const SYMBOLS: Record<Status, [unicode: string, plain: string, color: Style]> = {
  ok: ["✔", "√", pc.green],
  fail: ["✖", "×", pc.red],
  warn: ["⚠", "‼", pc.yellow],
  note: ["ℹ", "i", pc.blue],
};

export const GUTTER = "  ";
const MIN_COLUMN = 8;
const MARK = ["█▀▀▀█", "█ █ █", "▀ ▀▀▀"];

/** ora animates here and the terminal draws Unicode: the one test for the dot drawings. */
export function drawsDots(spinner: Pick<Ora, "isEnabled" | "spinner">): boolean {
  return spinner.isEnabled === true && spinner.spinner.frames[0] !== "-";
}

function terminal(stream: Stream): { dots: boolean; unicode: boolean } {
  const probe = ora({ stream: stream as NodeJS.WriteStream }) as Partial<Ora>;
  const unicode = probe.spinner?.frames[0] !== "-";
  return { dots: probe.isEnabled === true && unicode, unicode };
}

function fallback(kind: Status, unicode: boolean): string {
  const [symbol, plain, color] = SYMBOLS[kind];
  return color(unicode ? symbol : plain);
}

/** The drawing in front of a status line: three cells of dots in a terminal, one symbol elsewhere. */
export function glyph(kind: Status, stream: Stream = process.stderr): string {
  const { dots, unicode } = terminal(stream);
  return dots ? DOTS[kind] : fallback(kind, unicode);
}

/** Cells a string takes in the terminal. Color codes take none. */
export function width(text: string): number {
  return Bun.stringWidth(text);
}

/** Columns of a terminal, or nothing for a file or a pipe, where no line is cut. */
export function terminalWidth(stream: Stream = process.stdout): number | undefined {
  return stream.isTTY && stream.columns ? stream.columns : undefined;
}

/** Cuts plain text to `max` cells and marks the cut. */
export function truncate(text: string, max: number): string {
  if (width(text) <= max) return text;
  let kept = "";
  for (const character of text) {
    if (width(kept + character) > max - 1) break;
    kept += character;
  }
  return `${kept}…`;
}

function pad(text: string, cells: number, align: "left" | "right" = "left"): string {
  const space = " ".repeat(Math.max(0, cells - width(text)));
  return align === "right" ? space + text : text + space;
}

/** Breaks plain text into lines of at most `max` cells. A span in backticks stays on one line. */
export function wrap(text: string, max: number): string[] {
  if (!text) return [];
  return text.split("\n").flatMap((paragraph) => {
    const indent = /^\s*/.exec(paragraph)![0];
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.match(/(?:`[^`\n]*`|\S)+/g) ?? []) {
      const next = line ? `${line} ${word}` : indent + word;
      if (line && width(visible(next)) > max) {
        lines.push(line);
        line = indent + word;
      } else {
        line = next;
      }
    }
    lines.push(line);
    return lines;
  });
}

/** Backticks are dropped where the span is drawn bold instead. */
function visible(text: string): string {
  return pc.isColorSupported ? text.replace(/`([^`\n]+)`/g, "$1") : text;
}

/** A command to run next: bold, or in backticks where there is no color. */
export function cmd(text: string): string {
  return pc.isColorSupported ? pc.bold(text) : `\`${text}\``;
}

/** Styles text, and draws each span in backticks as a command. */
function inline(text: string, style: Style = (plain) => plain): string {
  if (!pc.isColorSupported) return text;
  return text
    .split(/`([^`\n]+)`/)
    .map((part, index) => (index % 2 ? pc.bold(part) : part && style(part)))
    .join("");
}

/** Text in the default color. A span in backticks is a command and turns bold. */
export function primary(text: string): string {
  return inline(text);
}

/** Dim text. A span in backticks is a command and stays bold. */
export function secondary(text: string): string {
  return inline(text, pc.dim);
}

/** "1 secret", "8 secrets". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The first sentence of a message is its status line. The rest is the detail under it.
 * Error messages are written once, as "What happened. What to do.", for people and for `--json`.
 */
export function splitMessage(message: string): [head: string, rest: string] {
  const [first = "", ...lines] = message.split("\n");
  const ends = first.matchAll(/(?<!\b(?:e\.g|i\.e|etc|vs))\.\s+(?=[A-Z`"'(])/g);
  // A period inside a quoted name, as in "Mr. Smith", does not end the sentence.
  const quoted = (index: number) => (first.slice(0, index).match(/"/g)?.length ?? 0) % 2 === 1;
  const end = [...ends].find((match) => !quoted(match.index));
  const head = end ? first.slice(0, end.index) : first.replace(/(?<!\.)\.$/, "");
  const rest = end ? [first.slice(end.index + end[0].length), ...lines] : lines;
  return [head, rest.join("\n")];
}

/** Columns the text under a status line starts at: past the drawing and its space. */
function indentFor(stream: Stream): string {
  return terminal(stream).dots ? "    " : "  ";
}

/** A status line and what belongs to it, laid out for a stream. */
export function statusLines(
  kind: Status,
  message: string,
  stream: Stream = process.stderr,
): string[] {
  const { dots, unicode } = terminal(stream);
  // A log or a pipe gets one line for each event, as ora writes it.
  if (!dots) return [`${fallback(kind, unicode)} ${message}`];

  const [head, rest] = splitMessage(stripVTControlCharacters(message));
  const indent = "    ";
  const room = (stream.columns || 80) - indent.length;
  const [first = "", ...more] = wrap(head, room);
  return [
    `${DOTS[kind]} ${primary(first)}`,
    ...more.map((line) => indent + primary(line)),
    ...wrap(rest, room).map((line) => indent + secondary(line)),
  ];
}

export interface Column {
  header: string;
  align?: "left" | "right";
  /** Styles a cell once it is padded. `row` is its index in the rows. */
  style?: (cell: string, row: number) => string;
}

/** Keys are dim, values start in one column. A row without a value is left out. */
export function formatKv(
  rows: ReadonlyArray<readonly [string, string | null | undefined]>,
): string[] {
  const shown = rows.filter((row): row is [string, string] => !!row[1]);
  const keys = Math.max(0, ...shown.map(([key]) => width(key)));
  return shown.map(([key, value]) => `${pc.dim(pad(key, keys))}${GUTTER}${value}`);
}

/**
 * A dim header row over rows of plain cells, two spaces apart, without borders.
 * Wider than `max`, the widest column gives way first and its cells are cut.
 */
export function formatTable(columns: Column[], rows: string[][], max = Infinity): string[] {
  const widths = columns.map((column, index) =>
    Math.max(width(column.header), ...rows.map((row) => width(row[index] ?? ""))),
  );
  const floor = (index: number) => Math.max(width(columns[index]!.header), MIN_COLUMN);
  let over = widths.reduce((sum, cells) => sum + cells, 0) + GUTTER.length * (columns.length - 1);
  while (over > max) {
    const widest = widths.reduce(
      (best, cells, index) =>
        cells > floor(index) && (best < 0 || cells > widths[best]!) ? index : best,
      -1,
    );
    if (widest < 0) break;
    widths[widest]!--;
    over--;
  }

  const line = (cells: string[], style: (cell: string, column: number) => string) => {
    const last = cells.findLastIndex((cell) => cell !== "");
    return cells
      .slice(0, last + 1)
      .map((cell, index) => {
        const align = columns[index]!.align ?? "left";
        const fitted = truncate(cell, widths[index]!);
        // The last cell of a line is not padded, so no line ends in spaces.
        return style(
          index === last && align === "left" ? fitted : pad(fitted, widths[index]!, align),
          index,
        );
      })
      .join(GUTTER);
  };

  return [
    pc.dim(
      line(
        columns.map((column) => column.header),
        (cell) => cell,
      ),
    ),
    ...rows.map((row, index) =>
      line(
        columns.map((_, column) => row[column] ?? ""),
        (cell, column) => columns[column]!.style?.(cell, index) ?? cell,
      ),
    ),
  ];
}

export interface TreeNode {
  label: string;
  children?: TreeNode[];
}

/** One root at the left edge, and its children on dim guides. */
export function formatTree(root: TreeNode): string[] {
  const lines = [root.label];
  const walk = (nodes: TreeNode[], prefix: string) => {
    nodes.forEach((node, index) => {
      const last = index === nodes.length - 1;
      lines.push(pc.dim(prefix + (last ? "└─ " : "├─ ")) + node.label);
      walk(node.children ?? [], prefix + (last ? "   " : "│  "));
    });
  };
  walk(root.children ?? [], "");
  return lines;
}

/** The Greek key, with up to three lines beside it. Only the root help and the first run show it. */
export function mark(beside: string[] = []): string[] {
  return MARK.map((row, index) => pc.magenta(row) + (beside[index] ? GUTTER + beside[index] : ""));
}

export interface Printer {
  /** One line as given. */
  line(text?: string): void;
  blank(): void;
  /** Status lines: a drawing, the first sentence, and the rest of the message under it. */
  ok(message: string): void;
  fail(message: string): void;
  warn(message: string): void;
  note(message: string): void;
  /** A dim line under the status line it belongs to. Backticks mark a command. */
  detail(text: string): void;
  /** A dim line at the left edge, for the one next step after a block. Backticks mark a command. */
  hint(text: string): void;
  /** A bold title. Only for a screen with more than one block. */
  title(text: string): void;
  kv(rows: ReadonlyArray<readonly [string, string | null | undefined]>): void;
  table(columns: Column[], rows: string[][]): void;
  tree(root: TreeNode): void;
}

/** A printer for one stream. `write` takes a line without its line break. */
export function createPrinter(stream: Stream, write: (line: string) => void): Printer {
  const each = (lines: string[]) => {
    for (const line of lines) write(line);
  };
  const say = (kind: Status) => (message: string) => each(statusLines(kind, message, stream));
  const dim = (text: string, indent: string) => {
    const room = terminalWidth(stream);
    const lines = room ? wrap(text, room - indent.length) : text.split("\n");
    each(lines.map((line) => indent + secondary(line)));
  };
  return {
    line: (text = "") => write(text),
    blank: () => write(""),
    ok: say("ok"),
    fail: say("fail"),
    warn: say("warn"),
    note: say("note"),
    detail: (text) => dim(text, indentFor(stream)),
    hint: (text) => dim(text, ""),
    title: (text) => write(pc.bold(text)),
    kv: (rows) => each(formatKv(rows)),
    table: (columns, rows) => each(formatTable(columns, rows, terminalWidth(stream))),
    tree: (root) => each(formatTree(root)),
  };
}

/** Results, on stdout. */
export const out: Printer = createPrinter(process.stdout, (line) => console.log(line));

/**
 * Progress, warnings and errors, on stderr. Written to the stream itself: Bun colors every
 * `console.error` line red in a terminal, and ora only moves its spinner for stream writes.
 */
export const err: Printer = createPrinter(process.stderr, (line) => {
  process.stderr.write(`${line}\n`);
});
