import { realpathSync } from "node:fs";
import { dirname, relative } from "node:path";
import { parse } from "smol-toml";
import { leaseDuration } from "../lib/db-lease";
import { findRepoRoot, gitText } from "../lib/guard/git";
import {
  BrokenConfigError,
  type ConfigResult,
  findConfigStrict,
  type RelicConfig,
} from "../lib/config";
import {
  isEnvironmentName,
  isProfileName,
  isSafeOutputKey,
  parseBindingPath,
  parseProfiles,
  ProfileError,
  type Profile,
  type ProfileBinding,
  type ResolvedProfile,
} from "../lib/profiles";

export class AgentPolicyError extends Error {
  override name = "AgentPolicyError";
}

export type AgentPolicySelection =
  | { kind: "keys"; bindings: readonly ProfileBinding[] }
  | { kind: "profile"; profile: ResolvedProfile };

export const AGENT_OUTPUTS = ["redacted-tail"] as const;
export type AgentOutput = (typeof AGENT_OUTPUTS)[number];

/** What an entry asks for beyond its keys. The approval window shows both. */
export interface AgentRunSettings {
  /** How long a temporary database role may sign in, as written: "15m". */
  lease?: string;
  /** Lets the agent see the end of the output of a failed command. */
  output?: AgentOutput;
}

export interface AgentCommandRule extends AgentRunSettings {
  command: readonly string[];
  environment: string;
  selection: AgentPolicySelection;
}

export interface AgentPolicy {
  projectId: string | null;
  rules: readonly AgentCommandRule[];
}

export interface AgentPolicyRequest {
  command: readonly string[];
  environment?: string;
  folder?: string;
  scope?: string;
  projectId?: string;
}

export type AgentPolicyResolution =
  | {
      allowed: true;
      environment: string;
      /** Policy-pinned project. Absent when a caller supplies its own policy decision. */
      projectId?: string;
      /** Absent only for callers that bypass the file policy, such as legacy tests. */
      selection?: AgentPolicySelection;
      /** Position of the matching entry in relic.toml, from 1. */
      rule?: number;
      settings?: AgentRunSettings;
    }
  | { allowed: false; message: string };

const MAX_COMMANDS = 100;
const MAX_KEYS = 1000;
const MAX_COMMAND_ARGS = 128;
const MAX_ARG_LENGTH = 4096;
const AGENT_FIELDS = new Set(["commands"]);
const COMMAND_FIELDS = new Set(["command", "environment", "keys", "profile", "lease", "output"]);

type Table = Record<string, unknown>;

function isTable(value: unknown): value is Table {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  );
}

function fail(message: string): never {
  throw new AgentPolicyError(message);
}

function quoteField(name: string): string {
  return /^[A-Za-z0-9_-]{1,64}$/.test(name) ? `"${name}"` : "an unsupported field";
}

/** Mirrors the backend's folder name-to-slug lookup. */
function folderSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

function projectIdOf(config: RelicConfig): string | null {
  return typeof config.project_id === "string" && config.project_id.length > 0
    ? config.project_id
    : null;
}

function parseCommand(where: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(`relic.toml: ${where}.command must be a non-empty array of strings`);
  }
  if (value.length > MAX_COMMAND_ARGS) {
    fail(`relic.toml: ${where}.command lists more than ${MAX_COMMAND_ARGS} arguments`);
  }
  const command: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const arg = value[index];
    if (typeof arg !== "string") {
      fail(`relic.toml: ${where}.command[${index}] must be a string`);
    }
    if (arg.length > MAX_ARG_LENGTH) {
      fail(`relic.toml: ${where}.command[${index}] is too long`);
    }
    if (arg.includes("\0")) {
      fail(`relic.toml: ${where}.command[${index}] must not contain NUL`);
    }
    command.push(arg);
  }
  if (command[0]!.length === 0) {
    fail(`relic.toml: ${where}.command[0] must not be empty`);
  }
  return command;
}

function parseKeys(where: string, value: unknown): ProfileBinding[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(`relic.toml: ${where}.keys must be a non-empty array of "KEY" or "folder/KEY" strings`);
  }
  if (value.length > MAX_KEYS) {
    fail(`relic.toml: ${where}.keys lists more than ${MAX_KEYS} keys`);
  }

  const bindings: ProfileBinding[] = [];
  const outputs = new Set<string>();
  const folderBySlug = new Map<string, string>();
  for (const entry of value) {
    const path = parseBindingPath(entry);
    if (!path) {
      fail(`relic.toml: ${where}.keys entries must be strings of the form "KEY" or "folder/KEY"`);
    }
    if (!isSafeOutputKey(path.key)) {
      fail(`relic.toml: ${where}.keys references a reserved name and cannot be injected`);
    }
    const upper = path.key.toUpperCase();
    if (outputs.has(upper)) {
      fail(
        `relic.toml: ${where}.keys lists ${path.key} more than once (names differ only by case)`,
      );
    }
    outputs.add(upper);
    if (path.folder !== undefined) {
      const slug = folderSlug(path.folder);
      const spelling = folderBySlug.get(slug);
      if (spelling !== undefined && spelling !== path.folder) {
        fail(
          `relic.toml: ${where}.keys refers to the same folder as "${spelling}" and "${path.folder}"; use one spelling`,
        );
      }
      folderBySlug.set(slug, path.folder);
    }
    bindings.push(
      path.folder === undefined
        ? { key: path.key, as: path.key }
        : { key: path.key, folder: path.folder, as: path.key },
    );
  }
  return bindings;
}

function parseSettings(where: string, entry: Table): AgentRunSettings {
  const settings: AgentRunSettings = {};
  if (Object.hasOwn(entry, "lease")) {
    if (typeof entry.lease !== "string" || leaseDuration(entry.lease) === null) {
      fail(`relic.toml: ${where}.lease must be a duration such as "15m", from 1s to 24h`);
    }
    settings.lease = entry.lease;
  }
  if (Object.hasOwn(entry, "output")) {
    if (!AGENT_OUTPUTS.includes(entry.output as AgentOutput)) {
      fail(`relic.toml: ${where}.output must be "redacted-tail"`);
    }
    settings.output = entry.output as AgentOutput;
  }
  return settings;
}

/** Validates `[agent]` in relic.toml. Errors name the offending entry but never echo its value. */
export function parseAgentPolicy(config: RelicConfig): AgentPolicy {
  if (!isTable(config) || !Object.hasOwn(config, "agent") || config.agent === undefined) {
    return { projectId: isTable(config) ? projectIdOf(config) : null, rules: [] };
  }

  const raw = config.agent;
  if (!isTable(raw)) fail("relic.toml: [agent] must be a table");
  for (const field of Object.keys(raw)) {
    if (!AGENT_FIELDS.has(field)) {
      fail(`relic.toml: [agent] has ${quoteField(field)}; only "commands" is allowed`);
    }
  }

  const projectId = projectIdOf(config);
  const rawCommands = Object.hasOwn(raw, "commands") ? raw.commands : undefined;
  if (rawCommands === undefined) return { projectId, rules: [] };
  if (!Array.isArray(rawCommands)) {
    fail("relic.toml: [agent] commands must be an array of [[agent.commands]] tables");
  }
  if (rawCommands.length > MAX_COMMANDS) {
    fail(`relic.toml: [agent] declares more than ${MAX_COMMANDS} commands`);
  }
  if (rawCommands.length > 0 && !projectId) {
    fail("relic.toml must set project_id to use [agent]");
  }

  let profiles: Profile[] | null = null;
  const getProfiles = (): Profile[] => {
    if (profiles === null) {
      try {
        profiles = parseProfiles(config);
      } catch (err) {
        if (err instanceof ProfileError) fail(err.message);
        throw err;
      }
    }
    return profiles;
  };

  const rules: AgentCommandRule[] = [];
  const seenCommands = new Map<string, number>();
  for (let index = 0; index < rawCommands.length; index++) {
    const entry = rawCommands[index];
    const where = `agent.commands[${index}]`;
    if (!isTable(entry)) fail(`relic.toml: ${where} must be a table`);
    for (const field of Object.keys(entry)) {
      if (!COMMAND_FIELDS.has(field)) {
        fail(
          `relic.toml: ${where} has ${quoteField(field)}; this version knows "command", "environment", "keys", "profile", "lease" and "output". If the field is new, run \`relic upgrade\``,
        );
      }
    }
    if (!Object.hasOwn(entry, "command")) fail(`relic.toml: ${where}.command is required`);
    const command = parseCommand(where, entry.command);
    const commandKey = JSON.stringify(command);
    const previous = seenCommands.get(commandKey);
    if (previous !== undefined) {
      fail(`relic.toml: ${where}.command duplicates agent.commands[${previous}]`);
    }
    seenCommands.set(commandKey, index);

    const settings = parseSettings(where, entry);

    let environment: string | undefined;
    if (Object.hasOwn(entry, "environment")) {
      if (typeof entry.environment !== "string" || !isEnvironmentName(entry.environment)) {
        fail(`relic.toml: ${where}.environment must be a non-empty environment name`);
      }
      environment = entry.environment;
    }

    const hasKeys = Object.hasOwn(entry, "keys");
    const hasProfile = Object.hasOwn(entry, "profile");
    if (hasKeys && hasProfile) {
      fail(`relic.toml: ${where} must set either keys or profile, not both`);
    }
    if (!hasKeys && !hasProfile) {
      fail(`relic.toml: ${where} must set keys or profile`);
    }

    if (hasKeys) {
      if (environment === undefined) {
        fail(`relic.toml: ${where} must set environment when keys is used`);
      }
      const bindings = parseKeys(where, entry.keys);
      rules.push({ command, environment, selection: { kind: "keys", bindings }, ...settings });
      continue;
    }

    if (typeof entry.profile !== "string" || !isProfileName(entry.profile)) {
      fail(`relic.toml: ${where}.profile must be a valid profile name`);
    }
    const profileName = entry.profile;
    const profile = getProfiles().find((candidate) => candidate.name === profileName);
    if (!profile) {
      fail(`relic.toml: ${where}.profile "${profileName}" is not defined in [profiles]`);
    }
    if (profile.environment !== undefined) {
      if (
        environment !== undefined &&
        environment.toLowerCase() !== profile.environment.toLowerCase()
      ) {
        fail(
          `relic.toml: ${where}.environment "${environment}" does not match profile "${profileName}" pinned to "${profile.environment}"`,
        );
      }
      environment = profile.environment;
    } else if (environment === undefined) {
      fail(
        `relic.toml: ${where} must set environment because profile "${profileName}" does not pin one`,
      );
    }
    const resolved: ResolvedProfile = { ...profile, environment: environment! };
    rules.push({
      command,
      environment,
      selection: { kind: "profile", profile: resolved },
      ...settings,
    });
  }

  return { projectId, rules };
}

function sameCommand(expected: readonly string[], actual: readonly string[]): boolean {
  return expected.length === actual.length && expected.every((arg, index) => arg === actual[index]);
}

/** Matches one MCP request against the file policy and returns the selection it may receive. */
export function resolveAgentPolicyRequest(
  configResult: ConfigResult | null,
  request: AgentPolicyRequest,
): AgentPolicyResolution {
  // The policy is opt-in: without [[agent.commands]], requests behave as before it existed.
  const unrestricted = (): AgentPolicyResolution =>
    request.environment
      ? { allowed: true, environment: request.environment }
      : { allowed: false, message: "environment is required." };
  if (!configResult) return unrestricted();

  let policy: AgentPolicy;
  try {
    policy = parseAgentPolicy(configResult.config);
  } catch (err) {
    return { allowed: false, message: err instanceof Error ? err.message : String(err) };
  }
  if (policy.rules.length === 0) return unrestricted();

  const index = policy.rules.findIndex((candidate) =>
    sameCommand(candidate.command, request.command),
  );
  const rule = policy.rules[index];
  if (!rule) {
    return {
      allowed: false,
      message:
        "This command is not allowed by the agent policy in relic.toml. Add an [[agent.commands]] entry whose command array matches it exactly.",
    };
  }

  if (request.folder !== undefined || request.scope !== undefined) {
    return {
      allowed: false,
      message:
        "The agent policy selects keys for each command, so folder and scope cannot be set on run-with-secrets.",
    };
  }
  if (
    request.environment !== undefined &&
    request.environment.toLowerCase() !== rule.environment.toLowerCase()
  ) {
    return {
      allowed: false,
      message: `Environment "${request.environment}" is not allowed for this command by the agent policy (allowed: "${rule.environment}").`,
    };
  }
  if (policy.projectId === null) {
    return { allowed: false, message: "relic.toml must set project_id to use [agent]." };
  }
  if (request.projectId !== undefined && request.projectId !== policy.projectId) {
    return {
      allowed: false,
      message: `Project ID "${request.projectId}" does not match the agent policy project "${policy.projectId}".`,
    };
  }

  return {
    allowed: true,
    environment: rule.environment,
    projectId: policy.projectId,
    selection: rule.selection,
    rule: index + 1,
    ...((rule.lease || rule.output) && { settings: settingsOf(rule) }),
  };
}

function settingsOf({ lease, output }: AgentRunSettings): AgentRunSettings {
  return { ...(lease && { lease }), ...(output && { output }) };
}

/**
 * The entry for a reviewed run. The policy doesn't limit those runs, because each one names its
 * keys and needs an approval, but an entry for the same command and environment adds its settings.
 */
export function resolveReviewedSettings(
  configResult: ConfigResult | null,
  request: { command: readonly string[]; environment: string; projectId?: string },
): { rule: number; settings: AgentRunSettings } | null {
  if (!configResult) return null;
  const policy = parseAgentPolicy(configResult.config);
  if (request.projectId !== undefined && policy.projectId !== request.projectId) return null;
  const index = policy.rules.findIndex(
    (rule) =>
      sameCommand(rule.command, request.command) &&
      rule.environment.toLowerCase() === request.environment.toLowerCase(),
  );
  const rule = policy.rules[index];
  return rule ? { rule: index + 1, settings: settingsOf(rule) } : null;
}

/**
 * Applies the policy of the nearest relic.toml. A broken file refuses the request, because it
 * can have had a policy and nobody can tell which.
 */
export async function resolveAgentPolicyFile(
  request: AgentPolicyRequest,
  cwd?: string,
): Promise<AgentPolicyResolution> {
  let config: ConfigResult | null;
  try {
    config = await findConfigStrict(cwd);
  } catch (err) {
    if (!(err instanceof BrokenConfigError)) throw err;
    return {
      allowed: false,
      message: `${err.message}, so the agent policy is unknown and the command was not run. Ask the user to fix the file.`,
    };
  }
  return resolveAgentPolicyRequest(config, request);
}

/** The policy of the nearest relic.toml, without rules when there is none. Throws when it is broken. */
export async function loadAgentPolicy(cwd?: string): Promise<AgentPolicy> {
  const found = await findConfigStrict(cwd);
  return found ? parseAgentPolicy(found.config) : { projectId: null, rules: [] };
}

/**
 * The newest commit of relic.toml on this branch, when it has the same agent policy. Null when the
 * policy isn't committed, so that a receipt never names a commit with other rules.
 */
export async function findPolicyCommit(policy: AgentPolicy, cwd?: string): Promise<string | null> {
  try {
    const found = await findConfigStrict(cwd);
    const root = found && (await findRepoRoot(dirname(found.configPath)));
    if (!root) return null;
    const path = relative(root, realpathSync(found.configPath)).replaceAll("\\", "/");
    const log = await gitText(["log", "-1", "--format=%H", "--", `:(top,literal)${path}`], root);
    const commit = log.trim();
    if (!commit) return null;
    const committed = parseAgentPolicy(
      parse(await gitText(["show", `${commit}:${path}`], root)) as unknown as RelicConfig,
    );
    return Bun.deepEquals(committed, policy) ? commit : null;
  } catch {
    return null;
  }
}

/** The settings of a reviewed run from the nearest relic.toml. Throws when the file is broken. */
export async function resolveReviewedFile(
  request: Parameters<typeof resolveReviewedSettings>[1],
  cwd?: string,
): Promise<ReturnType<typeof resolveReviewedSettings>> {
  return resolveReviewedSettings(await findConfigStrict(cwd), request);
}
