import { createLogger } from "@repo/logger";
import open from "open";
import type { Theme } from "../theme/types";

const logger = createLogger("tui");

export function truncate(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;
  if (maxLength === 1) return "…";
  return `${text.slice(0, maxLength - 1)}…`;
}

export function openUrl(url: string): Promise<void> {
  return open(url).then(
    () => undefined,
    (error: unknown) => {
      logger.error("Failed to open URL in browser:", error);
    },
  );
}

/** What a run of text in the editor is. The editor looks its color up in the theme. */
export type SyntaxRole = keyof Theme["syntax"] | "text";

export interface HighlightedPart {
  text: string;
  role: SyntaxRole;
}

/** Where the part starts that the `.env` reader drops from an unquoted value, or -1. */
function inlineCommentStart(value: string): number {
  return /^["'`]/.test(value.trimStart()) ? -1 : value.search(/(?:^|\s)#/);
}

function highlightEnvLine(line: string): HighlightedPart[] {
  if (line.trimStart().startsWith("#")) {
    return [{ text: line, role: "comment" }];
  }

  if (line.trim() === "") {
    return [{ text: line || " ", role: "text" }];
  }

  const equalsIndex = line.indexOf("=");
  if (equalsIndex > 0) {
    const value = line.slice(equalsIndex + 1);
    const commentStart = inlineCommentStart(value);
    const parts: HighlightedPart[] = [
      { text: line.slice(0, equalsIndex), role: "key" },
      { text: "=", role: "punctuation" },
    ];
    if (commentStart === -1) return [...parts, { text: value, role: "value" }];
    return [
      ...parts,
      { text: value.slice(0, commentStart), role: "value" },
      { text: value.slice(commentStart), role: "comment" },
    ];
  }

  return [{ text: line, role: "text" }];
}

function highlightJsonLine(line: string): HighlightedPart[] {
  const parts: HighlightedPart[] = [];
  let remaining = line;

  while (remaining.length > 0) {
    const wsMatch = remaining.match(/^(\s+)/);
    if (wsMatch?.[1]) {
      parts.push({ text: wsMatch[1], role: "text" });
      remaining = remaining.slice(wsMatch[1].length);
      continue;
    }

    const firstChar = remaining[0];
    if (firstChar && /^[[\]{}:,]/.test(firstChar)) {
      parts.push({ text: firstChar, role: "punctuation" });
      remaining = remaining.slice(1);
      continue;
    }

    const stringMatch = remaining.match(/^"([^"\\]|\\.)*"/);
    if (stringMatch) {
      const str = stringMatch[0];
      const afterStr = remaining.slice(str.length).trim();
      parts.push({ text: str, role: afterStr.startsWith(":") ? "key" : "value" });
      remaining = remaining.slice(str.length);
      continue;
    }

    const numMatch = remaining.match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/);
    if (numMatch) {
      parts.push({ text: numMatch[0], role: "number" });
      remaining = remaining.slice(numMatch[0].length);
      continue;
    }

    const keywordMatch = remaining.match(/^(true|false|null)\b/);
    if (keywordMatch) {
      parts.push({ text: keywordMatch[0], role: "keyword" });
      remaining = remaining.slice(keywordMatch[0].length);
      continue;
    }

    if (firstChar) {
      parts.push({ text: firstChar, role: "text" });
      remaining = remaining.slice(1);
    }
  }

  return parts.length === 0 ? [{ text: " ", role: "text" }] : parts;
}

function findQuote(text: string, from: number, quote: string): number {
  for (let i = from; i < text.length; i++) {
    if (quote === '"' && text[i] === "\\") i++;
    else if (text[i] === quote) return i;
  }
  return -1;
}

/** The quote a line leaves open, so the following lines are colored as part of that value. */
function openQuoteAfter(line: string): string | null {
  if (line.trimStart().startsWith("#")) return null;
  const equalsIndex = line.indexOf("=");
  if (equalsIndex <= 0) return null;
  const value = line.slice(equalsIndex + 1).trimStart();
  const quote = value[0];
  if (quote !== '"' && quote !== "'") return null;
  return findQuote(value, 1, quote) === -1 ? quote : null;
}

function highlightEnvContent(lines: string[]): HighlightedPart[][] {
  const result: HighlightedPart[][] = [];
  let openQuote: string | null = null;
  for (const line of lines) {
    if (openQuote) {
      const closing = findQuote(line, 0, openQuote);
      if (closing === -1) {
        result.push([{ text: line, role: "value" }]);
        continue;
      }
      result.push([
        { text: line.slice(0, closing + 1), role: "value" },
        { text: line.slice(closing + 1), role: "comment" },
      ]);
      openQuote = null;
      continue;
    }
    result.push(highlightEnvLine(line));
    openQuote = openQuoteAfter(line);
  }
  return result;
}

/** The parts of every line of `content` and what each is. An empty line may yield one space. */
export function highlightContent(content: string, format: "env" | "json"): HighlightedPart[][] {
  const lines = content.split("\n");
  return format === "env" ? highlightEnvContent(lines) : lines.map(highlightJsonLine);
}
