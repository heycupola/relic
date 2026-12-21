// Preserve literal names like RELIC_SITE_URL, but keep Markdown syntax out of
// search results, RSS descriptions and share cards.
export function releaseText(source: string) {
  return source
    .replace(/^#{1,6} .+$/gm, "")
    .replace(/^\s*[-*] /gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`|\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function releaseSummary(description: string | null, text: string) {
  const summary = releaseText(description ?? "");
  if (summary && !summary.endsWith("...")) return summary;
  // Synced descriptions can be truncated or contain only an archive notice.
  const sentence = text.match(/^.{36,195}?[.!?](?=\s|$)/)?.[0];
  if (sentence) return sentence;
  if (text.length <= 180) return text || summary;
  const end = text.lastIndexOf(" ", 179);
  return `${text.slice(0, end > 0 ? end : 179)}…`;
}

export function matchingExcerpt(text: string, search: string) {
  const start = text.toLowerCase().indexOf(search);
  if (start < 0) return null;
  const from = Math.max(0, text.lastIndexOf(" ", Math.max(0, start - 52)) + 1);
  const end = text.indexOf(" ", Math.max(start + search.length, from + 145));
  return `${from ? "…" : ""}${end < 0 ? text.slice(from) : `${text.slice(from, end)}…`}`;
}
