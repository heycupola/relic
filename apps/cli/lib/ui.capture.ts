/** For tests: what a command prints, the way a log or a pipe gets it. */
import { stripVTControlCharacters } from "node:util";
import { createPrinter, type Printer } from "./ui";

/** Text without its styles. A command is bold where there is color and in backticks elsewhere. */
export function plain(text: string): string {
  return stripVTControlCharacters(text).replaceAll("`", "");
}

/**
 * A printer that keeps its lines. Give it to a render function in place of `ui.out`.
 * The symbol in front of a status line depends on the terminal, so match it with `\S`.
 */
export function capturePrinter(): { lines: string[]; to: Printer } {
  const lines: string[] = [];
  return { lines, to: createPrinter({}, (line) => lines.push(plain(line))) };
}
