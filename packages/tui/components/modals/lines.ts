import { breakText, clip, printable } from "../ui/segments";

/**
 * The lines that fit in `rows`. When some are left out, the last one shown ends with the mark of
 * a cut, so a short terminal cuts a text instead of drawing it over what is under it. Every line
 * is safe to draw.
 */
export function fitLines(lines: readonly string[], rows: number, width: number): string[] {
  if (lines.length <= rows) return lines.map(printable);
  const kept = lines.slice(0, Math.max(0, rows)).map(printable);
  const last = kept.length - 1;
  if (last >= 0) kept[last] = clip(`${kept[last]}…`, width);
  return kept;
}

/**
 * A link in at most `rows` rows of `width` cells. It has no spaces, so it breaks where a row
 * ends. A link that does not fit ends with the mark of a cut.
 */
export function linkRows(url: string, width: number, rows: number): string[] {
  const all = breakText(url, width);
  if (all.length <= rows) return all;
  const kept = all.slice(0, Math.max(0, rows));
  const last = kept.length - 1;
  if (last >= 0) kept[last] = clip(`${kept[last]}…`, width);
  return kept;
}
