/**
 * Scores how well `query` matches `text`: every letter of the query has to appear in order.
 * A match at the start of a word and letters in a row score higher. Null means no match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (!needle) return 0;
  const haystack = text.toLowerCase();

  let score = 0;
  let from = 0;
  let previous = -2;
  for (const letter of needle) {
    const at = haystack.indexOf(letter, from);
    if (at === -1) return null;
    const startsWord = at === 0 || /[\s_\-./:]/.test(haystack[at - 1] ?? "");
    score +=
      1 + (at === previous + 1 ? 3 : 0) + (startsWord ? 2 : 0) - Math.min(at - from, 3) * 0.1;
    previous = at;
    from = at + 1;
  }
  // The same letters in a shorter name are the closer match.
  return score - haystack.length * 0.01;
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
