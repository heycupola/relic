import { parse } from "smol-toml";
import { type AgentPolicy, parseAgentPolicy } from "../../mcp/policy";
import type { RelicConfig } from "../config";

export function parsePolicyText(text: string): AgentPolicy {
  return parseAgentPolicy(parse(text) as unknown as RelicConfig);
}

interface Statement {
  kind: "header" | "pair";
  /** The header as written, or the key before `=`. */
  name: string;
  start: number;
  /** After the line break that ends it. */
  end: number;
}

interface Entry {
  header: Statement;
  pairs: Statement[];
}

const ENTRY_HEADER =
  /^\[\[\s*(?:agent|"agent"|'agent')\s*\.\s*(?:commands|"commands"|'commands')\s*\]\]/;

/** The index after the string that starts at `at`. */
function skipString(text: string, at: number): number {
  const quote = text[at]!;
  const long = text.startsWith(quote.repeat(3), at);
  const close = long ? quote.repeat(3) : quote;
  let index = at + close.length;
  while (index < text.length) {
    if (quote === '"' && text[index] === "\\") index += 2;
    else if (text.startsWith(close, index)) {
      index += close.length;
      // A long string can end with up to two more quotes that belong to it.
      while (long && text[index] === quote) index++;
      return index;
    } else index++;
  }
  return text.length;
}

function lineEnd(text: string, at: number): number {
  const index = text.indexOf("\n", at);
  return index === -1 ? text.length : index + 1;
}

/** Splits a valid TOML document into headers and pairs, with their place in the text. */
function statements(text: string): Statement[] {
  const found: Statement[] = [];
  let at = 0;
  while (at < text.length) {
    const start = at;
    while (text[at] === " " || text[at] === "\t") at++;
    const first = text[at];
    if (first === undefined) break;
    if (first === "\n" || first === "\r" || first === "#") {
      at = lineEnd(text, at);
      continue;
    }
    if (first === "[") {
      const end = lineEnd(text, at);
      found.push({ kind: "header", name: text.slice(at, end).trim(), start, end });
      at = end;
      continue;
    }
    const nameStart = at;
    let name: string | undefined;
    let depth = 0;
    while (at < text.length) {
      const char = text[at]!;
      if (char === '"' || char === "'") {
        at = skipString(text, at);
        continue;
      }
      if (char === "#") {
        at = lineEnd(text, at);
        if (depth === 0) break;
        continue;
      }
      if (char === "=" && name === undefined) name = text.slice(nameStart, at).trim();
      else if (char === "[" || char === "{") depth++;
      else if (char === "]" || char === "}") depth--;
      at++;
      if (char === "\n" && depth === 0) break;
    }
    found.push({ kind: "pair", name: name ?? "", start, end: at });
  }
  return found;
}

function entries(text: string): Entry[] {
  const found: Entry[] = [];
  let current: Entry | null = null;
  for (const statement of statements(text)) {
    if (statement.kind === "header") {
      current = ENTRY_HEADER.test(statement.name) ? { header: statement, pairs: [] } : null;
      if (current) found.push(current);
    } else {
      current?.pairs.push(statement);
    }
  }
  return found;
}

/** The line of each [[agent.commands]] header, from 1. Empty for other ways to write the list. */
export function entryLines(text: string): number[] {
  return entries(text).map(({ header }) => text.slice(0, header.start).split("\n").length);
}

/** Cuts an entry with the comment directly above it and the blank lines after it. */
function cutEntry(text: string, entry: Entry): string {
  let { start } = entry.header;
  while (start > 0) {
    const previous = text.lastIndexOf("\n", start - 2) + 1;
    if (!text.slice(previous, start).trimStart().startsWith("#")) break;
    start = previous;
  }
  let end = (entry.pairs.at(-1) ?? entry.header).end;
  while (end < text.length) {
    const next = lineEnd(text, end);
    if (text.slice(end, next).trim() !== "") break;
    end = next;
  }
  const before = text.slice(0, start);
  const after = text.slice(end);
  return after === "" ? before.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1") : before + after;
}

/** Cuts one string from the `keys` array of an entry. Null when the array is written unusually. */
function cutKey(text: string, pair: Statement, source: string): string | null {
  let at = text.indexOf("=", pair.start) + 1;
  let comma = -1;
  while (at < pair.end) {
    const char = text[at]!;
    if (char === "#") {
      at = lineEnd(text, at);
      continue;
    }
    if (char === ",") comma = at;
    if (char !== '"' && char !== "'") {
      at++;
      continue;
    }
    const start = at;
    at = skipString(text, at);
    if (text.slice(start + 1, at - 1) !== source) continue;

    const following = /^\s*,[ \t]*/.exec(text.slice(at, pair.end));
    let cutStart = start;
    let cutEnd = following ? at + following[0].length : at;
    if (!following && comma !== -1) {
      // A comment can stand between the comma and the last key. Then only the key goes.
      if (text.slice(comma + 1, start).trim() === "") cutStart = comma;
    }
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const rest = text.slice(cutEnd, lineEnd(text, cutEnd)).trim();
    if (
      following &&
      text.slice(lineStart, start).trim() === "" &&
      (rest === "" || rest[0] === "#")
    ) {
      // The key had the line to itself, so its line and the comment about it go too.
      cutStart = lineStart;
      cutEnd = lineEnd(text, cutEnd);
    }
    return text.slice(0, cutStart) + text.slice(cutEnd);
  }
  return null;
}

export interface PolicyReduction {
  /** Positions of entries to remove, from 1. */
  entries: readonly number[];
  /** Keys to remove from an entry that stays, as written in the file. */
  keys: ReadonlyArray<{ entry: number; sources: readonly string[] }>;
}

function reduced(policy: AgentPolicy, reduction: PolicyReduction): AgentPolicy {
  const removed = new Set(reduction.entries);
  const keys = new Map(reduction.keys.map(({ entry, sources }) => [entry, new Set(sources)]));
  return {
    ...policy,
    rules: policy.rules.flatMap((rule, index) => {
      if (removed.has(index + 1)) return [];
      const cut = keys.get(index + 1);
      if (!cut || rule.selection.kind !== "keys") return [rule];
      const bindings = rule.selection.bindings.filter(
        ({ folder, key }) => !cut.has(folder ? `${folder}/${key}` : key),
      );
      return [{ ...rule, selection: { kind: "keys" as const, bindings } }];
    }),
  };
}

/**
 * The file without what the reduction names. Everything else stays as written. Null when the
 * edited text would not mean exactly that, for example when the list is an inline array.
 */
export function reducePolicyText(text: string, reduction: PolicyReduction): string | null {
  const expected = reduced(parsePolicyText(text), reduction);
  // No entries means no policy at all, so a smaller policy always keeps one.
  if (expected.rules.length === 0) return null;
  const removed = new Set(reduction.entries);
  const edits = [
    ...reduction.entries.map((entry) => ({ entry, sources: [] as readonly string[] })),
    ...reduction.keys.filter(({ entry }) => !removed.has(entry)),
  ].sort((a, b) => b.entry - a.entry);

  let result = text;
  for (const { entry, sources } of edits) {
    if (removed.has(entry)) {
      const target = entries(result)[entry - 1];
      if (!target) return null;
      result = cutEntry(result, target);
      continue;
    }
    for (const source of sources) {
      const pair = entries(result)[entry - 1]?.pairs.find(({ name }) => name === "keys");
      const next = pair ? cutKey(result, pair, source) : null;
      if (next === null) return null;
      result = next;
    }
  }
  try {
    return Bun.deepEquals(parsePolicyText(result), expected) ? result : null;
  } catch {
    return null;
  }
}

const CONTEXT = 3;

/** A unified diff that `git apply` accepts. Empty when nothing changed. */
export function unifiedDiff(path: string, before: string, after: string): string {
  if (before === after) return "";
  const split = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = split(before);
  const b = split(after);
  // Longest common subsequence. relic.toml is small, so the table is too.
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] =
        a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const lines: Array<{ mark: " " | "-" | "+"; text: string; a: number; b: number }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const at = { a: i, b: j };
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ mark: " ", text: a[i]!, ...at });
      i++;
      j++;
    } else if (i < a.length && (j === b.length || table[i + 1]![j]! >= table[i]![j + 1]!)) {
      lines.push({ mark: "-", text: a[i++]!, ...at });
    } else {
      lines.push({ mark: "+", text: b[j++]!, ...at });
    }
  }

  const changed = lines.flatMap((line, index) => (line.mark === " " ? [] : [index]));
  const hunks: Array<[from: number, to: number]> = [];
  for (const index of changed) {
    const last = hunks.at(-1);
    const to = Math.min(lines.length, index + CONTEXT + 1);
    if (last && index - CONTEXT <= last[1]) last[1] = to;
    else hunks.push([Math.max(0, index - CONTEXT), to]);
  }
  const output = [`--- a/${path}`, `+++ b/${path}`];
  for (const [from, to] of hunks) {
    const part = lines.slice(from, to);
    const oldCount = part.filter(({ mark }) => mark !== "+").length;
    const newCount = part.filter(({ mark }) => mark !== "-").length;
    const first = part[0]!;
    const start = (line: number, count: number) => (count === 0 ? line : line + 1);
    output.push(
      `@@ -${start(first.a, oldCount)},${oldCount} +${start(first.b, newCount)},${newCount} @@`,
    );
    for (const { mark, text } of part) {
      output.push(mark + text.replace(/\n$/, ""));
      if (!text.endsWith("\n")) output.push("\\ No newline at end of file");
    }
  }
  return `${output.join("\n")}\n`;
}
