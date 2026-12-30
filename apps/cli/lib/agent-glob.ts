export interface GlobOptions {
  /** `*` and `?` stop at a slash, and `**` crosses it. Otherwise `*` matches everything. */
  slash?: boolean;
  braces?: boolean;
  ignoreCase?: boolean;
}

/** A glob as a regular expression for the whole text, or null when it is not a valid pattern. */
export function globToRegExp(pattern: string, options: GlobOptions = {}): RegExp | null {
  const any = options.slash ? "[^/]" : "[\\s\\S]";
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]!;
    if (char === "\\" && i + 1 < pattern.length) {
      source += literal(pattern[++i]!);
    } else if (char === "*") {
      const start = i;
      while (pattern[i + 1] === "*") i++;
      if (i === start || !options.slash) source += `${any}*`;
      else if (pattern[i + 1] === "/") {
        i++;
        source += "(?:[\\s\\S]*/)?";
      } else source += "[\\s\\S]*";
    } else if (char === "?") {
      source += any;
    } else if (char === "[") {
      const negated = /[!^]/.test(pattern[i + 1] ?? "");
      const first = i + (negated ? 2 : 1);
      const end = pattern.indexOf("]", first + 1);
      if (end === -1) source += "\\[";
      else {
        const members = pattern
          .slice(first, end)
          .replace(/\[:(\w+):\]?/g, (_, name: string) => CLASSES[name] ?? "")
          .replace(/[\\\]^[]/g, "\\$&");
        source += `[${negated ? "^" : ""}${members}]`;
        i = end;
      }
    } else if (options.braces && char === "{") source += "(?:";
    else if (options.braces && char === "}") source += ")";
    else if (options.braces && char === "," && isInBraces(pattern, i)) source += "|";
    else source += literal(char);
  }
  try {
    return new RegExp(`^${source}$`, options.ignoreCase ? "i" : "");
  } catch {
    return null;
  }
}

const CLASSES: Record<string, string> = {
  alnum: "a-zA-Z0-9",
  alpha: "a-zA-Z",
  digit: "0-9",
  lower: "a-z",
  upper: "A-Z",
};

const literal = (char: string) => char.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&");

function isInBraces(pattern: string, index: number): boolean {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    if (pattern[i] === "\\") i++;
    else if (pattern[i] === "{") depth++;
    else if (pattern[i] === "}") depth--;
  }
  return depth > 0;
}
