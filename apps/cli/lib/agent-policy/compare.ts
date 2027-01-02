import { posix } from "node:path";
import { parse } from "smol-toml";
import {
  type AgentCommandRule,
  type AgentPolicy,
  AgentPolicyError,
  parseAgentPolicy,
} from "../../mcp/policy";
import type { RelicConfig } from "../config";
import { leaseDuration } from "../db-lease";
import { slugOf } from "../location";
import { entryLines } from "./toml-edit";

/** relic.toml files by their path in the repository. */
export type PolicyFiles = ReadonlyMap<string, string>;

export type WideningKind =
  | "policy_removed"
  | "project_changed"
  | "command_added"
  | "environment_changed"
  | "keys_added"
  | "lease_removed"
  | "lease_longer"
  | "output_added";

/** One way in which a change lets agents do more. It never holds the command, only its entry. */
export interface Widening {
  kind: WideningKind;
  /** The file that sets the policy after the change, or the one that did before. */
  file: string;
  line: number | null;
  /** Position of the entry in that file, from 1. */
  entry: number | null;
  message: string;
  keys?: string[];
}

export interface InvalidPolicy {
  file: string;
  message: string;
}

export interface PolicyComparison {
  widenings: Widening[];
  invalid: InvalidPolicy[];
}

type State =
  /** No entries. In the default mode an agent can then ask for any command. */
  | { kind: "open"; file: string | null; cause: "no file" | "not TOML" | "no entries" }
  /** The CLI refuses every command. */
  | { kind: "invalid"; file: string; message: string }
  | { kind: "limited"; file: string; policy: AgentPolicy; lines: number[] };

/** Reads a file the way the CLI does: text that is not TOML counts as no file. */
function readState(file: string, text: string): State {
  let config: RelicConfig;
  try {
    config = parse(text) as unknown as RelicConfig;
  } catch {
    return { kind: "open", file, cause: "not TOML" };
  }
  try {
    const policy = parseAgentPolicy(config);
    if (policy.rules.length === 0) return { kind: "open", file, cause: "no entries" };
    return { kind: "limited", file, policy, lines: entryLines(text) };
  } catch (err) {
    if (!(err instanceof AgentPolicyError)) throw err;
    return { kind: "invalid", file, message: err.message };
  }
}

/** The file that counts in a folder: its own, or the nearest one above it. */
function nearest(files: PolicyFiles, folder: string): string | null {
  for (let at = folder; ; at = posix.dirname(at)) {
    for (const path of files.keys()) {
      if (posix.dirname(path) === at) return path;
    }
    if (at === "." || at === "/") return null;
  }
}

function stateIn(files: PolicyFiles, folder: string): State {
  const file = nearest(files, folder);
  return file === null
    ? { kind: "open", file: null, cause: "no file" }
    : readState(file, files.get(file)!);
}

function sourcesOf({ selection }: AgentCommandRule): Map<string, string> {
  const bindings = selection.kind === "keys" ? selection.bindings : selection.profile.bindings;
  return new Map(
    bindings.map(({ folder, key }) =>
      folder === undefined ? [key, key] : [`${slugOf(folder)}/${key}`, `${folder}/${key}`],
    ),
  );
}

function compareRules(
  before: AgentCommandRule | undefined,
  after: AgentCommandRule,
): Array<Pick<Widening, "kind" | "message" | "keys">> {
  const sources = sourcesOf(after);
  if (!before) {
    const keys = [...sources.values()];
    return [
      {
        kind: "command_added",
        message: `allows a new command in ${after.environment} with ${keys.join(", ")}`,
        keys,
      },
    ];
  }
  const found: ReturnType<typeof compareRules> = [];
  if (slugOf(before.environment) !== slugOf(after.environment)) {
    found.push({
      kind: "environment_changed",
      message: `moves a command from ${before.environment} to ${after.environment}`,
    });
  }
  const known = sourcesOf(before);
  const keys = [...sources].filter(([id]) => !known.has(id)).map(([, source]) => source);
  if (keys.length > 0) {
    found.push({ kind: "keys_added", message: `gives a command ${keys.join(", ")} too`, keys });
  }
  if (before.lease && !after.lease) {
    found.push({
      kind: "lease_removed",
      message: "gives a command the database password instead of a lease",
    });
  } else if (before.lease && after.lease) {
    if (leaseDuration(after.lease)! > leaseDuration(before.lease)!) {
      found.push({
        kind: "lease_longer",
        message: `extends a database lease from ${before.lease} to ${after.lease}`,
      });
    }
  }
  if (!before.output && after.output) {
    found.push({
      kind: "output_added",
      message: "shows agents the end of the output when a command fails",
    });
  }
  return found;
}

const OPEN_CAUSES: Record<Extract<State, { kind: "open" }>["cause"], string> = {
  "no file": "removes the relic.toml with the agent policy",
  "not TOML": "makes relic.toml invalid TOML, which turns the agent policy off",
  "no entries": "removes the last [[agent.commands]] entry, which turns the agent policy off",
};

function compareStates(before: State, after: State): Widening[] {
  // Without a policy before the change, agents could already ask for everything.
  if (before.kind === "open" || after.kind === "invalid") return [];
  if (after.kind === "open") {
    return [
      {
        kind: "policy_removed",
        file: after.file ?? before.file,
        line: after.file === null ? null : 1,
        entry: null,
        message: OPEN_CAUSES[after.cause],
      },
    ];
  }

  const widenings: Widening[] = [];
  const old = before.kind === "limited" ? before.policy : null;
  if (old && old.projectId !== after.policy.projectId) {
    widenings.push({
      kind: "project_changed",
      file: after.file,
      line: 1,
      entry: null,
      message: "points the agent policy to another project",
    });
  }
  const rules = new Map(old?.rules.map((rule) => [JSON.stringify(rule.command), rule]));
  after.policy.rules.forEach((rule, index) => {
    for (const found of compareRules(rules.get(JSON.stringify(rule.command)), rule)) {
      widenings.push({
        ...found,
        file: after.file,
        line: after.lines[index] ?? null,
        entry: index + 1,
      });
    }
  });
  return widenings;
}

/**
 * What agents may do after a change and could not do before it. Each folder with a relic.toml
 * on either side is compared by the file that counts there, so a new file that hides the one
 * above it is found too.
 */
export function comparePolicies(before: PolicyFiles, after: PolicyFiles): PolicyComparison {
  const folders = new Set([...before.keys(), ...after.keys()].map((path) => posix.dirname(path)));
  const widenings = new Map<string, Widening>();
  const invalid = new Map<string, InvalidPolicy>();
  for (const folder of [...folders].sort()) {
    const next = stateIn(after, folder);
    if (next.kind === "invalid") {
      invalid.set(next.file, { file: next.file, message: next.message });
    }
    for (const widening of compareStates(stateIn(before, folder), next)) {
      // Two folders can share one file above them, and then it is one change.
      const { kind, file, entry, message } = widening;
      widenings.set(JSON.stringify([kind, file, entry, message]), widening);
    }
  }
  return { widenings: [...widenings.values()], invalid: [...invalid.values()] };
}
