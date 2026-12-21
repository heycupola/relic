import { MultiPatternMatcher, type PatternMatch } from "../guard/matcher";
import type { SecretPatterns, SecretSource } from "../guard/patterns";

export interface TextMatch {
  line: number;
  column: number;
  secrets: SecretSource[];
}

export interface LineFinding {
  line: number;
  secrets: SecretSource[];
}

function dropContainedMatches(matches: PatternMatch[]): PatternMatch[] {
  const sorted = [...matches].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: PatternMatch[] = [];
  let coveredUntil = -1;
  for (const match of sorted) {
    if (match.end <= coveredUntil) continue;
    kept.push(match);
    coveredUntil = Math.max(coveredUntil, match.end);
  }
  return kept;
}

class LineIndex {
  private readonly starts: number[] = [0];

  constructor(private readonly text: string) {
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
      this.starts.push(i + 1);
    }
  }

  lineOf(offset: number): number {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.starts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  lineStart(line: number): number {
    return this.starts[line]!;
  }
}

export class TextScanner {
  private readonly matcher: MultiPatternMatcher;

  constructor(private readonly patterns: SecretPatterns) {
    this.matcher = new MultiPatternMatcher(patterns.values);
  }

  scan(text: string, options: { startLine?: number } = {}): TextMatch[] {
    if (text.length === 0 || this.patterns.values.length === 0) return [];

    const matches = this.matcher.findAll(text);
    if (matches.length === 0) return [];

    const lines = new LineIndex(text);
    const startLine = options.startLine ?? 1;
    const seen = new Set<string>();
    const findings: TextMatch[] = [];

    for (const match of dropContainedMatches(matches)) {
      const line = lines.lineOf(match.start);
      const dedupeKey = `${line}:${match.patternIndex}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      findings.push({
        line: startLine + line,
        column: match.start - lines.lineStart(line) + 1,
        secrets: this.patterns.sources[match.patternIndex]!,
      });
    }

    return findings;
  }
}

export function scanText(
  text: string,
  patterns: SecretPatterns,
  options: { startLine?: number } = {},
): TextMatch[] {
  return new TextScanner(patterns).scan(text, options);
}

/** Groups matches that share a line so each line is reported once with all affected keys. */
export function groupMatchesByLine(matches: TextMatch[]): LineFinding[] {
  const byLine = new Map<number, { line: number; secrets: SecretSource[]; seen: Set<string> }>();

  for (const match of matches) {
    let entry = byLine.get(match.line);
    if (!entry) {
      entry = { line: match.line, secrets: [], seen: new Set() };
      byLine.set(match.line, entry);
    }
    for (const secret of match.secrets) {
      const id = `${secret.environment}\0${secret.key}`;
      if (entry.seen.has(id)) continue;
      entry.seen.add(id);
      entry.secrets.push(secret);
    }
  }

  return [...byLine.values()]
    .sort((a, b) => a.line - b.line)
    .map(({ line, secrets }) => ({ line, secrets }));
}
