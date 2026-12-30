import { z } from "zod";
import { findConfig } from "../lib/config";
import { isEnvironmentName, isSafeOutputKey } from "../lib/profiles";
import type { ApprovalMode } from "./approval";

export type AgentMode = "check" | "review";

export interface McpOptions {
  mode?: AgentMode;
  environment?: string;
  folder?: string;
  approval?: ApprovalMode;
}

export interface AgentTarget {
  readonly mode: AgentMode;
  readonly projectId: string;
  readonly environment: string;
  readonly folder?: string;
}

/** Check mode in a folder that isn't linked yet. Its one tool answers with the next step. */
export interface UnlinkedTarget {
  readonly mode: "check";
  readonly projectId: null;
}

export class McpSetupError extends Error {}

/** Bind once at startup. Tool arguments and subsequent edits to relic.toml cannot retarget a run. */
export async function resolveAgentTarget(
  options: McpOptions,
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): Promise<AgentTarget | UnlinkedTarget | undefined> {
  const { mode, folder, environment = "development" } = options;
  if (mode === undefined) {
    if (options.environment !== undefined || folder !== undefined) {
      throw new McpSetupError("--environment and --folder require --mode check or --mode review.");
    }
    return undefined;
  }
  if (mode !== "check" && mode !== "review") {
    throw new McpSetupError("Expected --mode check or --mode review.");
  }
  if (options.approval !== undefined) {
    throw new McpSetupError("--mode sets its own approval policy. Remove --approval.");
  }
  if (!isEnvironmentName(environment) || (folder !== undefined && !isEnvironmentName(folder))) {
    throw new McpSetupError("Expected a non-empty environment and, if specified, folder name.");
  }
  if (env.RELIC_SERVICE_TOKEN || env.RELIC_API_KEY) {
    throw new McpSetupError(
      "Agent modes require a local login without service tokens or API keys.",
    );
  }
  const config = await findConfig(cwd);
  // The Claude Code plugin starts the server before anyone has run `relic init`.
  if (!config && mode === "check") return Object.freeze({ mode, projectId: null });
  const projectId = config?.config.project_id;
  if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(projectId)) {
    throw new McpSetupError("Start the MCP server in a project linked with `relic init`.");
  }
  if (env.RELIC_PROJECT_ID && env.RELIC_PROJECT_ID !== projectId) {
    throw new McpSetupError("RELIC_PROJECT_ID does not match the project in relic.toml.");
  }
  return Object.freeze({ mode, projectId, environment, folder });
}

export const agentKeys = z
  .array(
    z
      .string()
      .max(128)
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
      .refine(isSafeOutputKey, "Reserved key name"),
  )
  .min(1)
  .max(32)
  .refine(
    (keys) => new Set(keys.map((key) => key.toUpperCase())).size === keys.length,
    "Use distinct key names",
  )
  .describe("1–32 environment variable names required by this task. Never send values.");

// Do not inherit unrelated credentials from the MCP client. Use the Unix runner's baseline.
const BASE_ENV = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "TERM",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TZ",
];

export function reviewedEnvironment(
  parent: NodeJS.ProcessEnv,
  secrets: Record<string, string>,
  keys: readonly string[],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of BASE_ENV) {
    if (parent[name] !== undefined) env[name] = parent[name];
  }
  for (const key of keys) {
    if (!Object.hasOwn(secrets, key) || typeof secrets[key] !== "string") {
      throw new Error("Missing approved key");
    }
    env[key] = secrets[key];
  }
  return env;
}
