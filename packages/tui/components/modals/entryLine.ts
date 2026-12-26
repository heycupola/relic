import { highlightContent } from "../../utils/ui";

function envEntryLine(content: string, index: number): number | null {
  let seen = -1;
  const lines = highlightContent(content, "env");
  for (let line = 0; line < lines.length; line += 1) {
    const first = lines[line]?.[0];
    // A line of a value that runs on from the line before starts with the value, not a key.
    if (first?.role !== "key" || first.text.trim() === "") continue;
    seen += 1;
    if (seen === index) return line + 1;
  }
  return null;
}

function jsonEntryLine(content: string, index: number): number | null {
  let depth = 0;
  let line = 1;
  let seen = -1;
  let inString = false;
  let atEntry = false;
  for (let at = 0; at < content.length; at += 1) {
    const character = content[at];
    if (character === "\n") {
      line += 1;
      continue;
    }
    if (inString) {
      if (character === "\\") at += 1;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === undefined || /\s/.test(character)) continue;
    if (depth === 1 && atEntry && character !== "]") {
      atEntry = false;
      seen += 1;
      if (seen === index) return line;
    }
    if (character === '"') inString = true;
    else if (character === "[" || character === "{") {
      depth += 1;
      if (depth === 1) atEntry = true;
    } else if (character === "]" || character === "}") depth -= 1;
    else if (character === "," && depth === 1) atEntry = true;
  }
  return null;
}

/**
 * The line of the editor on which the secret at `index` starts, counted from 1. Null when the
 * text does not have that many secrets.
 */
export function entryLine(content: string, format: "env" | "json", index: number): number | null {
  return format === "env" ? envEntryLine(content, index) : jsonEntryLine(content, index);
}
