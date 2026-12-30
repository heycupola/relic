import { appendFileSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";

export interface AgentCommandEntry {
  command: string[];
  environment: string;
  /** `KEY`, or `folder/KEY` for a secret in a folder. */
  keys: string[];
  lease?: string;
  output?: string;
}

export interface AgentRun {
  id: string;
  status: "requested" | "approved" | "denied" | "finished";
  /** What came of the run, in a word or two, as `relic agent log` prints it. */
  result: string;
  requestedAt: number;
  environment: string | null;
  folder: string | null;
  keys: string[];
  allKeys: boolean;
  rule: number | null;
  exitCode: number | null;
  userEmail: string | null;
}

/** Whether a run ended the way it should not have. A refusal is a normal answer. */
export function agentRunFailed(run: AgentRun): boolean {
  return run.status === "finished" && run.exitCode !== 0;
}

export function agentRunKeys(run: AgentRun): string {
  return run.allKeys ? "All keys" : run.keys.join(", ");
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

/** The policy names a secret by its key, so two chosen folders can't hold the same one. */
export function repeatedKey(keys: string[]): string | null {
  const seen = new Set<string>();
  for (const path of keys) {
    const key = path.slice(path.lastIndexOf("/") + 1);
    if (seen.has(key.toUpperCase())) return key;
    seen.add(key.toUpperCase());
  }
  return null;
}

// A TOML basic string has the same escapes as JSON, except that DEL needs one too.
const text = (value: string) => JSON.stringify(value).replaceAll("\u007f", "\\u007f");
const list = (values: string[]) => `[${values.map(text).join(", ")}]`;

function entryToml(existing: string, entry: AgentCommandEntry): string {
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

export interface PolicyFile {
  path: string;
  projectId: string;
}

function parsePolicy(content: string) {
  try {
    return parse(content) as { project_id?: unknown; agent?: { commands?: unknown } };
  } catch {
    // The parser quotes the line it stopped at, so its message is left out.
    throw new Error("relic.toml is not valid TOML.");
  }
}

/** Finds relic.toml from the file itself or the folder that holds it. */
export function readPolicyFile(chosen: string): PolicyFile {
  let path = chosen;
  let content: string;
  try {
    if (statSync(chosen).isDirectory()) path = join(chosen, "relic.toml");
    content = readFileSync(path, "utf8");
  } catch {
    throw new Error("There is no relic.toml here. Run relic init in this folder.");
  }
  const { project_id: projectId } = parsePolicy(content);
  if (typeof projectId !== "string" || !projectId) {
    throw new Error("This relic.toml has no project_id. Run relic init in this folder.");
  }
  return { path, projectId };
}

/** Appends an entry, so that comments and formatting in relic.toml stay as they are. */
export function addAgentCommand({ path, projectId }: PolicyFile, entry: AgentCommandEntry): void {
  const content = readFileSync(path, "utf8");
  const { project_id: currentId, agent } = parsePolicy(content);
  if (currentId !== projectId) throw new Error("relic.toml now belongs to another project.");
  const commands = Array.isArray(agent?.commands) ? agent.commands : [];
  // The CLI refuses the whole policy when a command is in it twice.
  if (commands.some(({ command }) => JSON.stringify(command) === JSON.stringify(entry.command))) {
    throw new Error("relic.toml already has an entry for this command.");
  }
  const added = entryToml(content, entry);
  try {
    parse(content + added);
  } catch {
    throw new Error("relic.toml lists its commands in another form. Add this one by hand.");
  }
  appendFileSync(path, added);
}
