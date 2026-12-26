import type { Tone } from "../../theme/types";

/** A run of text in one role. Rows are made of these so a selected row can recolor them. */
export interface Seg {
  text: string;
  tone?: Tone;
  bold?: boolean;
}

/**
 * What a terminal acts on instead of drawing. A control character starts a command: an escape
 * sequence in a name could write to the clipboard or set the window title. A format character,
 * such as a right-to-left override, makes one name look like another. The two joiners are left
 * out, because Persian and emoji are written with them.
 */
const UNSAFE = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/u;
const UNSAFE_ALL = new RegExp(UNSAFE.source, "gu");

/**
 * Text that is safe to draw. Names and messages come from the backend and values from other
 * people, so everything that is not written in this package passes through here on its way to
 * the screen: `cells`, `clip` and `clipSegs` call it, and so must any text drawn without them.
 * A tab becomes a space and every other unsafe character a "?", as in the CLI.
 */
export function printable(text: string): string {
  if (!UNSAFE.test(text)) return text;
  return text.replace(UNSAFE_ALL, (character) => (character === "\t" ? " " : "?"));
}

/** Whether a multiline text is safe in the editor, which draws line breaks and tabs itself. */
export function editable(text: string): boolean {
  return !UNSAFE.test(text.replace(/[\t\n\r]/g, ""));
}

/** The cells a text takes once it is drawn. */
export function cells(text: string): number {
  return Bun.stringWidth(printable(text));
}

export function segsWidth(segs: readonly Seg[]): number {
  return segs.reduce((sum, seg) => sum + cells(seg.text), 0);
}

/** Cuts plain text to `max` cells and marks the cut. What it returns is safe to draw. */
export function clip(raw: string, max: number): string {
  if (max <= 0) return "";
  const text = printable(raw);
  if (cells(text) <= max) return text;
  let kept = "";
  for (const character of text) {
    if (cells(kept + character) > max - 1) break;
    kept += character;
  }
  return `${kept}…`;
}

/**
 * Cuts a row of segments to `max` cells. The cut falls in the segment that crosses the edge.
 * Every segment it returns is safe to draw.
 */
export function clipSegs(segs: readonly Seg[], max: number): Seg[] {
  const kept: Seg[] = [];
  let room = Math.max(0, max);
  for (const seg of segs) {
    if (room <= 0) break;
    const text = printable(seg.text);
    const size = cells(text);
    if (size <= room) {
      kept.push(text === seg.text ? seg : { ...seg, text });
      room -= size;
    } else {
      kept.push({ ...seg, text: clip(text, room) });
      room = 0;
    }
  }
  return kept;
}

/**
 * Text without spaces, such as a link, in lines of at most `width` cells. It breaks where a line
 * is full. Every line it returns is safe to draw.
 */
export function breakText(raw: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const character of printable(raw)) {
    if (line && cells(line + character) > width) {
      lines.push(line);
      line = character;
    } else {
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}
