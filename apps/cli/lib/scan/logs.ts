import type { SecretPatterns } from "../guard/patterns";
import { groupMatchesByLine, TextScanner, type LineFinding } from "./text";

export interface LogsScanResult {
  source: string;
  lines: number;
  bytes: number;
  findings: LineFinding[];
}

export function countLines(text: string): number {
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

export function scanLogText(
  source: string,
  text: string,
  patterns: SecretPatterns,
): LogsScanResult {
  const matches = new TextScanner(patterns).scan(text);
  return {
    source,
    lines: countLines(text),
    bytes: new TextEncoder().encode(text).length,
    findings: groupMatchesByLine(matches),
  };
}
