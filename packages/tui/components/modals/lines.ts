import { clip } from "../ui/segments";

/**
 * The lines that fit in `rows`. When some are left out, the last one shown ends with the mark of
 * a cut, so a short terminal cuts a text instead of drawing it over what is under it.
 */
export function fitLines(lines: readonly string[], rows: number, width: number): string[] {
  if (lines.length <= rows) return [...lines];
  const kept = lines.slice(0, Math.max(0, rows));
  const last = kept.length - 1;
  if (last >= 0) kept[last] = clip(`${kept[last]}…`, width);
  return kept;
}

/**
 * A link in at most `rows` rows of `width` cells. It has no spaces, so it breaks where a row
 * ends. A link that does not fit ends with the mark of a cut.
 */
export function linkRows(url: string, width: number, rows: number): string[] {
  const size = Math.max(1, width);
  const all: string[] = [];
  for (let at = 0; at < url.length; at += size) all.push(url.slice(at, at + size));
  if (all.length <= rows) return all;
  const kept = all.slice(0, Math.max(0, rows));
  const last = kept.length - 1;
  if (last >= 0) kept[last] = `${kept[last]?.slice(0, size - 1)}…`;
  return kept;
}
