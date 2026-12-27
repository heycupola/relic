/**
 * The line of the JSON text on which the secret at `index` starts, counted from 1. Null when the
 * text does not have that many secrets. In `.env` text the reader gives the lines.
 */
export function entryLine(content: string, index: number): number | null {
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
