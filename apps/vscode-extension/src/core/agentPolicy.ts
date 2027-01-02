import type { PolicySuggestion } from "./cli";

export interface AgentCommandEntry {
  command: string[];
  environment: string;
  keys: string[];
  lease?: string;
  output?: string;
}

/** Splits a typed command into arguments. Null when a quote is open or a shell would be needed. */
export function splitCommand(line: string): string[] | null {
  const args: string[] = [];
  let current = "";
  let started = false;
  let quote = "";
  for (const char of line.trim()) {
    if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else if (/[|&;<>$`*]/.test(char)) {
      return null;
    } else {
      current += char;
      started = true;
    }
  }
  if (quote) return null;
  if (started) args.push(current);
  return args.length > 0 && args[0] ? args : null;
}

/** The policy looks for a bare name outside of all folders. */
export function policyKey(secret: { name: string; folder: string | null }): string {
  return secret.folder ? `${secret.folder}/${secret.name}` : secret.name;
}

// A TOML basic string has the same escapes as JSON, except that DEL needs one too.
const text = (value: string) => JSON.stringify(value).replaceAll("\u007f", "\\u007f");
const list = (values: readonly string[]) => `[${values.map(text).join(", ")}]`;

/** The entry as text to append, so that comments and formatting in relic.toml stay as they are. */
export function agentCommandToml(existing: string, entry: AgentCommandEntry): string {
  const lines = [
    "[[agent.commands]]",
    `command = ${list(entry.command)}`,
    `environment = ${text(entry.environment)}`,
    `keys = ${list(entry.keys)}`,
    ...(entry.lease ? [`lease = ${text(entry.lease)}`] : []),
    ...(entry.output ? [`output = ${text(entry.output)}`] : []),
  ];
  const gap = existing === "" ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
  return `${gap}${lines.join("\n")}\n`;
}

/** What a suggestion says, with the count behind each part. */
export function suggestionSummary({ days, requests, entries }: PolicySuggestion): string {
  const parts = entries.flatMap(
    ({ entry, environment, requests: count, unused, unusedKeys, profile }) => {
      if (unused) return [`Entry ${entry} (${environment}) had no requests.`];
      if (unusedKeys.length === 0) return [];
      const where = profile ? ` of profile ${profile}` : "";
      return [
        `Entry ${entry} (${environment}): none of ${count} requests named ${unusedKeys.join(", ")}${where}.`,
      ];
    },
  );
  const total = `Agents made ${requests} ${requests === 1 ? "request" : "requests"} in the last ${days} days.`;
  return parts.length > 0
    ? `${total} ${parts.join(" ")}`
    : `${total} There is nothing to remove, or too little to tell.`;
}
