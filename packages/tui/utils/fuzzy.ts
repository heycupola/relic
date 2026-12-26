const WORD_START = 2;
const IN_A_ROW = 3;
/** What each skipped character costs, up to `MAX_GAP` of them. */
const GAP = 0.1;
const MAX_GAP = 3;
/** Text longer than this is matched by its start: a name or a title is never that long. */
const MAX_LENGTH = 200;

function startsWord(text: string, at: number): boolean {
  return at === 0 || /[\s_\-./:]/.test(text[at - 1] ?? "");
}

/**
 * Scores how well `query` matches `text`: every letter of the query has to appear in order.
 * Letters at the start of a word and letters in a row score higher, and of all the ways the
 * letters can be found the best one counts, so "the" finds "Switch theme" by its second word.
 * Null means no match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (!needle) return 0;
  const haystack = text.toLowerCase().slice(0, MAX_LENGTH);

  // best[j]: the best score with the last matched letter at `j`.
  let best: number[] = [];
  for (let at = 0; at < haystack.length; at += 1) {
    best[at] =
      haystack[at] === needle[0]
        ? 1 + (startsWord(haystack, at) ? WORD_START : 0) - Math.min(at, MAX_GAP) * GAP
        : Number.NEGATIVE_INFINITY;
  }

  for (let letter = 1; letter < needle.length; letter += 1) {
    const next: number[] = [];
    for (let at = 0; at < haystack.length; at += 1) {
      next[at] = Number.NEGATIVE_INFINITY;
      if (haystack[at] !== needle[letter]) continue;
      const here = 1 + (startsWord(haystack, at) ? WORD_START : 0);
      for (let before = 0; before < at; before += 1) {
        const previous = best[before] ?? Number.NEGATIVE_INFINITY;
        if (previous === Number.NEGATIVE_INFINITY) continue;
        const joined = before === at - 1 ? IN_A_ROW : -Math.min(at - before - 1, MAX_GAP) * GAP;
        next[at] = Math.max(next[at] ?? Number.NEGATIVE_INFINITY, previous + here + joined);
      }
    }
    best = next;
  }

  const score = Math.max(Number.NEGATIVE_INFINITY, ...best);
  // The same letters in a shorter name are the closer match.
  return score === Number.NEGATIVE_INFINITY ? null : score - haystack.length * 0.01;
}

/** The items that match, best first. Without a query they stay in their order. */
export function fuzzyFilter<T>(items: readonly T[], query: string, text: (item: T) => string): T[] {
  if (!query.trim()) return [...items];
  return items
    .map((item, index) => ({ item, index, score: fuzzyScore(query, text(item)) }))
    .filter((entry): entry is { item: T; index: number; score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}
