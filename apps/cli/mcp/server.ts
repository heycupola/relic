import { realpathSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { canUnlock, getUserKeyCacheDb } from "@repo/auth";
import { z } from "zod";
import {
  prepareSecrets,
  prepareSecretsWithApiKey,
  prepareSecretsWithServiceToken,
  type RunOptions,
  type SecretFetchOptions,
} from "../commands/run";
import { getCacheDb } from "../helpers/cache";
import { getApi, getPlanLabel, type ProtectedApi } from "../lib/api";
import {
  getErrorMessage,
  hasActiveSession,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { type ConfigResult, findConfig } from "../lib/config";
import { isPostgresUrl } from "../lib/connect";
import {
  createDatabaseLeaseFromUrl,
  type DatabaseLease,
  DbLeaseError,
  leaseDuration,
} from "../lib/db-lease";
import { buildChildEnv } from "../lib/env";
import { toFailure } from "../lib/failure";
import {
  bindingSource,
  parseProfiles,
  type Profile,
  ProfileError,
  projectProfile,
} from "../lib/profiles";
import { loadProjectTree } from "../lib/projects";
import * as ui from "../lib/ui";
import pkg from "../package.json";
import {
  agentKeys,
  type AgentTarget,
  type McpOptions,
  resolveAgentTarget,
  type UnlinkedTarget,
  reviewedEnvironment,
} from "./agent";
import {
  ApprovalGate,
  type ApprovalMode,
  type CredentialSource,
  DEFAULT_APPROVAL_MODE,
  parseApprovalMode,
} from "./approval";
import { type JobPasses, type PassClaim } from "./job-pass";
import { listApprovalKeyNames } from "./key-names";
import { createPasses, endPassWithProcess, registerPassTools } from "./pass-tools";
import {
  type AgentPolicy,
  type AgentPolicyRequest,
  type AgentPolicyResolution,
  type AgentPolicySelection,
  type AgentRunSettings,
  findPolicyCommit,
  loadAgentPolicy,
  resolveAgentPolicyFile,
  resolveReviewedFile,
  type resolveReviewedSettings,
} from "./policy";
import {
  assertEnvDumpAllowed,
  DEFAULT_TIMEOUT_SECONDS,
  EnvDumpBlockedError,
  isDangerousEnvDumpAllowed,
  MAX_TIMEOUT_SECONDS,
  RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP,
  runCommandCaptured,
} from "./run-command";
import {
  AgentRunRecord,
  type AgentRunRequest,
  type AgentRunStore,
  agentRunStore,
  denialReason,
} from "./run-record";

export { McpSetupError } from "./agent";

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

function json(value: unknown) {
  return text(JSON.stringify(value, null, 2));
}

function errorText(value: string) {
  return { ...text(value), isError: true };
}

function failure(action: string, err: unknown) {
  return errorText(`Failed to ${action}: ${getErrorMessage(err)}`);
}

async function requireAuth(): Promise<string | null> {
  if (!(await hasActiveSession())) {
    return NOT_LOGGED_IN_MESSAGE;
  }
  return null;
}

export interface RunWithSecretsArgs {
  command: string[];
  environment: string;
  folder?: string;
  scope?: "client" | "server" | "shared";
  projectId?: string;
  timeoutSeconds?: number;
}

export interface RunWithSecretsDeps {
  env: NodeJS.ProcessEnv;
  cwd: () => string;
  requireAuth: () => Promise<string | null>;
  canUnlock: () => Promise<boolean>;
  resolveProjectId: (explicit?: string) => Promise<string | null>;
  resolveAgentPolicy: (request: AgentPolicyRequest) => Promise<AgentPolicyResolution>;
  /** The settings of the policy entry for a reviewed run. Throws when the policy is not valid. */
  resolveReviewed?: (
    request: Parameters<typeof resolveReviewedSettings>[1],
  ) => Promise<ReturnType<typeof resolveReviewedSettings>>;
  createLease?: (url: string, ttlMs: number) => Promise<DatabaseLease>;
  fetchSecrets: (
    source: CredentialSource,
    projectId: string | null,
    options: RunOptions,
    selection?: SecretFetchOptions,
  ) => Promise<Record<string, string>>;
  runCommand: typeof runCommandCaptured;
  /** Names-only lookup for the approval prompt; failures fall back to not listing names. */
  listKeyNames?: (
    source: CredentialSource,
    projectId: string | null,
    options: RunOptions,
  ) => Promise<string[] | null>;
  /** Where agent runs are recorded. Runs with a service token or an API key are not. */
  runStore?: AgentRunStore;
  /** The job pass of this server. Absent where every run needs its own approval. */
  passes?: JobPasses;
  loadPolicy?: () => Promise<AgentPolicy>;
  /** The commit that has this policy, for the receipt of a pass. */
  policyCommit?: (policy: AgentPolicy) => Promise<string | null>;
}

export interface AgentDeps extends RunWithSecretsDeps {
  listNames: (target: AgentTarget) => Promise<string[]>;
}

const defaultRunDeps: AgentDeps = {
  env: process.env,
  cwd: () => process.cwd(),
  requireAuth,
  canUnlock,
  resolveProjectId: resolveProjectIdWithConfig,
  async listNames({ projectId, environment, folder }) {
    const { secrets } = await getApi().listSecretNames({
      projectId,
      environmentName: environment,
      folderName: folder,
    });
    return secrets.map(({ key }) => key);
  },
  resolveAgentPolicy: (request) => resolveAgentPolicyFile(request),
  resolveReviewed: (request) => resolveReviewedFile(request),
  createLease: createDatabaseLeaseFromUrl,
  loadPolicy: () => loadAgentPolicy(),
  policyCommit: (policy) => findPolicyCommit(policy),
  async fetchSecrets(source, projectId, options, given) {
    const selection: SecretFetchOptions = { ...given, reader: "agent" };
    if (source === "service-token") {
      return (await prepareSecretsWithServiceToken(options, selection)).secrets;
    }
    if (!projectId) throw new Error("No project ID resolved");
    if (source === "api-key") {
      return (await prepareSecretsWithApiKey(projectId, options, selection)).secrets;
    }
    const db = await getCacheDb(projectId);
    const userKeyDb = await getUserKeyCacheDb();
    return (await prepareSecrets(projectId, options, db, userKeyDb, getApi(), selection)).secrets;
  },
  runCommand: runCommandCaptured,
  listKeyNames: (source, projectId, options) =>
    listApprovalKeyNames(source, projectId, options, process.env),
  runStore: agentRunStore,
};

function credentialSource(env: NodeJS.ProcessEnv): CredentialSource {
  if (env.RELIC_SERVICE_TOKEN) return "service-token";
  return env.RELIC_API_KEY ? "api-key" : "session";
}

/** Names what a run receives. The command stays out, because its arguments can contain secrets. */
function describeSelection(
  keys: readonly string[] | undefined,
  selection: AgentPolicySelection | undefined,
): Pick<AgentRunRequest, "keys" | "allKeys" | "profile"> {
  if (keys) return { keys };
  if (!selection) return { allKeys: true };
  if (selection.kind === "keys") return { keys: selection.bindings.map(({ key }) => key) };
  const { name, bindings } = selection.profile;
  return { keys: [...new Set(bindings.map(({ key }) => key))], profile: name };
}

/** The keys that a policy entry gives, for the approval prompt. */
function policyKeyNames(selection: AgentPolicySelection): string[] {
  const { bindings } = selection.kind === "keys" ? selection : selection.profile;
  return [...new Set(bindings.map(({ folder, key }) => (folder ? `${folder}/${key}` : key)))];
}

/** Records a request that Relic refused by itself, before anyone was asked. */
async function recordRefusal(args: RunWithSecretsArgs, deps: RunWithSecretsDeps): Promise<void> {
  if (!deps.runStore || credentialSource(deps.env) !== "session") return;
  if (await deps.requireAuth()) return;
  const projectId = await deps.resolveProjectId(args.projectId);
  if (!projectId) return;
  const record = new AgentRunRecord(deps.runStore, {
    projectId,
    environment: args.environment,
    folder: args.folder,
  });
  record.add({ type: "denied", reason: "policy" });
  await record.flush();
}

/** Fetches only the keys or profile outputs selected by the agent policy. */
async function fetchPolicySecrets(
  selection: AgentPolicySelection,
  source: CredentialSource,
  projectId: string | null,
  environment: string,
  deps: RunWithSecretsDeps,
): Promise<Record<string, string>> {
  const profileEnvironment =
    selection.kind === "profile" ? selection.profile.environment : environment;
  const profile: Profile =
    selection.kind === "profile"
      ? selection.profile
      : {
          name: "agent policy",
          environment: profileEnvironment,
          bindings: [...selection.bindings],
        };

  const keysByFolder = new Map<string | undefined, Set<string>>();
  for (const binding of profile.bindings) {
    const keys = keysByFolder.get(binding.folder) ?? new Set<string>();
    keys.add(binding.key);
    keysByFolder.set(binding.folder, keys);
  }

  try {
    return await projectProfile(profile, async (folder) => {
      const secrets = await deps.fetchSecrets(
        source,
        projectId,
        { environment: profileEnvironment, folder },
        { keys: keysByFolder.get(folder), allowEmpty: true },
      );
      return new Map(Object.entries(secrets));
    });
  } catch (err) {
    if (selection.kind === "keys" && err instanceof ProfileError) {
      throw new Error(err.message.replace(/^Profile "agent policy"/, "Agent policy"));
    }
    throw err;
  }
}

/** Puts a temporary role in the place of the one PostgreSQL URL that the command would get. */
async function leaseDatabase(
  secrets: Record<string, string>,
  lease: string,
  deps: RunWithSecretsDeps,
  maxTtlMs = Number.POSITIVE_INFINITY,
): Promise<{ lease: DatabaseLease; key: string }> {
  const keys = Object.keys(secrets).filter((key) => isPostgresUrl(secrets[key]!));
  const [key] = keys;
  if (key === undefined || keys.length > 1) {
    throw new DbLeaseError(
      `A lease needs exactly one PostgreSQL URL among the keys of the command, and there ${
        keys.length === 0 ? "is none" : `are ${keys.length}`
      }.`,
    );
  }
  const ttlMs = leaseDuration(lease);
  if (ttlMs === null || !deps.createLease) throw new DbLeaseError("Database leases are off.");
  const ttl = Math.max(1_000, Math.min(ttlMs, maxTtlMs));
  return { lease: await deps.createLease(secrets[key]!, ttl), key };
}

/** The job pass that covers this run, or null when the person has to approve it. */
async function claimPass(
  request: { command: string[]; environment: string; projectId: string; folder?: string },
  keys: readonly string[] | undefined,
  deps: RunWithSecretsDeps,
): Promise<PassClaim | null> {
  if (!deps.passes?.current() || !deps.loadPolicy) return null;
  try {
    const cwd = realpathSync(deps.cwd());
    return await deps.passes.claim({ ...request, keys, cwd }, await deps.loadPolicy());
  } catch {
    // Without a policy that can be read, nothing is covered.
    return null;
  }
}

/**
 * With approval enabled, the operator sees the exact request after the local checks and
 * before any secret is fetched; only the approved snapshot is executed.
 */
export async function runWithSecrets(
  args: RunWithSecretsArgs,
  gate: ApprovalGate,
  signal?: AbortSignal,
  deps: RunWithSecretsDeps = defaultRunDeps,
  reviewKeys?: readonly string[],
) {
  let record: AgentRunRecord | undefined;
  let approved = false;
  let lease: DatabaseLease | undefined;
  let pass: PassClaim | null = null;
  let ran: Awaited<ReturnType<typeof runCommandCaptured>> | undefined;
  let leaseDropped: boolean | null = null;
  const isStopped = () => !!signal?.aborted || !!pass?.signal.aborted;
  const stoppedText = () =>
    pass?.signal.aborted
      ? "The job pass ended. The command was not run."
      : "Request cancelled. The command was not run.";
  const endLease = async (): Promise<boolean> => {
    if (!lease) return true;
    const dropped = await lease.drop().catch(() => false);
    lease = undefined;
    leaseDropped = dropped;
    if (!dropped) {
      ui.err.warn(
        "Could not drop the temporary PostgreSQL role. It can't sign in after its lease ends, and Relic drops it on the next run with a lease for this database.",
      );
    }
    return dropped;
  };
  try {
    // A restricted request may never fall back to the full environment, an approval
    // cache, or credentials supplied by the parent process.
    const keys = reviewKeys === undefined ? undefined : Object.freeze(agentKeys.parse(reviewKeys));
    if (keys && (gate.mode !== "ask" || deps.env.RELIC_API_KEY || deps.env.RELIC_SERVICE_TOKEN)) {
      return errorText("Reviewed runs require a local login and per-command approval.");
    }
    const allowDangerousEnvDump = !keys && isDangerousEnvDumpAllowed(deps.env);
    try {
      assertEnvDumpAllowed(args.command, keys ? {} : deps.env);
    } catch (err) {
      if (err instanceof EnvDumpBlockedError) {
        await recordRefusal(args, deps);
        return errorText(
          keys ? "Environment dumps are not available in review mode." : err.message,
        );
      }
      throw err;
    }

    // Reviewed runs already name their exact keys and need per-run approval, so the
    // relic.toml agent policy governs only the unrestricted run-with-secrets tool.
    let reviewed: { rule: number; settings: AgentRunSettings } | null | undefined;
    if (keys && deps.resolveReviewed) {
      try {
        reviewed = await deps.resolveReviewed({
          command: args.command,
          environment: args.environment,
          projectId: args.projectId,
        });
      } catch {
        // Without the policy, nobody can tell whether this run was meant to have a lease.
        await recordRefusal(args, deps);
        return errorText(
          "The agent policy in relic.toml is not valid, so the command was not run. Ask the user to fix it.",
        );
      }
    }
    const policy: AgentPolicyResolution = keys
      ? { allowed: true, environment: args.environment, ...reviewed }
      : await deps.resolveAgentPolicy({
          command: args.command,
          environment: args.environment,
          folder: args.folder,
          scope: args.scope,
          projectId: args.projectId,
        });
    if (!policy.allowed) {
      await recordRefusal(args, deps);
      return errorText(policy.message);
    }

    const timeoutSeconds = args.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
    let command = args.command;
    let options: RunOptions = {
      environment: policy.environment,
      folder: args.folder,
      scope: args.scope,
    };

    const source = credentialSource(deps.env);
    let projectId: string | null = null;

    if (source !== "service-token") {
      const authError = await deps.requireAuth();
      if (authError) return errorText(authError);

      if (!(await deps.canUnlock())) {
        return errorText(NO_PASSWORD_MESSAGE);
      }

      projectId = policy.projectId ?? (await deps.resolveProjectId(args.projectId));
      if (!projectId) {
        return errorText(
          "No project ID provided and no relic.toml found. Use the projectId parameter or run `relic init`.",
        );
      }
    }

    if (gate.enabled && source === "session" && projectId) {
      pass = await claimPass(
        { command, environment: options.environment, projectId, folder: options.folder },
        keys,
        deps,
      );
    }
    // What the person approved counts, not what relic.toml says by now.
    const settings: AgentRunSettings = pass
      ? {
          ...(pass.entry.lease && { lease: pass.entry.lease }),
          ...(pass.entry.output && { output: pass.entry.output }),
        }
      : (policy.settings ?? {});
    const selection = pass && !keys ? pass.entry.selection : policy.selection;

    if (deps.runStore && source === "session" && projectId) {
      record = new AgentRunRecord(deps.runStore, {
        projectId,
        environment: options.environment,
        folder: options.folder,
        rule: policy.rule,
        ...describeSelection(keys, selection),
      });
    }

    let cwd: string | undefined;
    let approval: "asked" | "session" | "off" | "pass" = "off";
    if (pass) {
      cwd = realpathSync(deps.cwd());
      approval = "pass";
    } else if (gate.enabled) {
      if (source === "service-token" && args.projectId) {
        return errorText(
          "projectId is ignored when RELIC_SERVICE_TOKEN is set, so this request is ambiguous. " +
            "Omit projectId. The command was not run.",
        );
      }
      try {
        cwd = realpathSync(deps.cwd());
      } catch {
        record?.add({ type: "denied", reason: "failed" });
        return errorText(
          "Cannot resolve the working directory for approval. The command was not run.",
        );
      }

      let keyNames: readonly string[] | null =
        keys ?? (selection ? policyKeyNames(selection) : null);
      if (!keyNames && deps.listKeyNames) {
        try {
          keyNames = await deps.listKeyNames(source, projectId, options);
        } catch {
          keyNames = null;
        }
      }
      const snapshot = Object.freeze({
        command: Object.freeze([...command]),
        cwd,
        projectId,
        environment: options.environment,
        folder: options.folder ?? null,
        scope: options.scope ?? null,
        keys,
        credentialSource: source,
        allowDangerousEnvDump,
        timeoutSeconds,
        keyNames,
        ...settings,
      });
      const decision = await gate.authorize(snapshot, signal);
      if (!decision.approved) {
        record?.add({ type: "denied", reason: denialReason(decision.reason) });
        return errorText(`Operator approval required: ${decision.message}`);
      }
      approval = decision.reused ? "session" : "asked";
      command = [...snapshot.command];
      options = {
        environment: snapshot.environment,
        folder: snapshot.folder ?? undefined,
        scope: (snapshot.scope ?? undefined) as RunOptions["scope"],
      };
    }

    if (isStopped()) {
      record?.add({ type: "denied", reason: "cancelled" });
      return errorText(stoppedText());
    }
    record?.add({ type: "approved", approval });
    approved = true;
    const secrets = selection
      ? await fetchPolicySecrets(selection, source, projectId, options.environment, deps)
      : await deps.fetchSecrets(source, projectId, options, keys && { keys: new Set(keys) });
    if (isStopped()) {
      record?.add({ type: "finished", started: false });
      return errorText(stoppedText());
    }

    // The command gets the leased URL. Both URLs are removed from what the agent can see.
    let injected = secrets;
    let redacted = secrets;
    if (settings.lease) {
      const created = await leaseDatabase(secrets, settings.lease, deps, pass?.remainingMs());
      lease = created.lease;
      if (lease.staleCleanupFailed) {
        ui.err.warn("Could not drop a temporary PostgreSQL role of an earlier run.");
      }
      injected = { ...secrets, [created.key]: lease.url };
      redacted = {
        ...secrets,
        [`${created.key}\0lease`]: lease.url,
        [`${created.key}\0password`]: lease.password,
      };
      if (isStopped()) {
        await endLease();
        record?.add({ type: "finished", started: false });
        return errorText(stoppedText());
      }
    }

    const tail = settings.output === "redacted-tail";
    const startedAt = performance.now();
    const result = (ran = await deps.runCommand({
      command,
      env: keys ? reviewedEnvironment(deps.env, injected, keys) : buildChildEnv(deps.env, injected),
      discardOutput: !!keys && !tail,
      ...(tail && { tailOnFailure: true }),
      secrets: redacted,
      timeoutMs: timeoutSeconds * 1000,
      ...(cwd ? { cwd } : {}),
      ...(pass && { signal: pass.signal }),
    }));
    record?.add({
      type: "finished",
      exitCode: result.exitCode ?? undefined,
      signal: result.signal ?? undefined,
      timedOut: result.timedOut || undefined,
      durationMs: Math.round(performance.now() - startedAt),
    });
    const isDropped = await endLease();
    const failed = result.exitCode !== 0 || result.timedOut;

    return json({
      exitCode: result.exitCode,
      ...(result.signal ? { signal: result.signal } : {}),
      ...(result.timedOut ? { timedOut: true, timeoutSeconds } : {}),
      ...(!isDropped && { leaseDropped: false }),
      ...(pass &&
        (pass.endedBy()
          ? { passEnded: pass.endedBy() }
          : { pass: { id: pass.passId, runsLeft: pass.runsLeft() } })),
      ...(tail
        ? failed && { outputTail: { stdout: result.stdout, stderr: result.stderr } }
        : !keys && { stdout: result.stdout, stderr: result.stderr }),
    });
  } catch (err) {
    record?.add(
      approved ? { type: "finished", started: false } : { type: "denied", reason: "failed" },
    );
    // Lease errors are fixed texts, and the person needs them to set the lease up.
    if (err instanceof DbLeaseError) return errorText(`${err.message} The command was not run.`);
    // Backend and process-launch errors can contain details that don't belong in a prompt.
    if (reviewKeys)
      return errorText("Reviewed run failed. Check the requested keys and command locally.");
    return failure("run command", err);
  } finally {
    await endLease();
    pass?.done(ran, leaseDropped);
    await record?.flush();
  }
}

const NOT_LINKED_MESSAGE =
  "No keys were checked, because this folder is not linked to a Relic project yet. " +
  "Ask the user to do this in their own terminal, in this folder: " +
  "1. Run `relic scan --agents` to see which .env and key files an agent can read here. " +
  "2. Run `relic init` to link the folder to a project. " +
  "3. Restart this MCP server.";

/** Why the names could not be read. The environment and folder come from the operator, not the agent. */
function checkFailureMessage(err: unknown, { environment, folder }: AgentTarget): string {
  const { code } = toFailure(err);
  const next = (option: string) =>
    `Ask the user to create it with \`relic\`, or to start this MCP server with \`${option} <name>\` ` +
    "for one that exists, and then to restart it.";
  if (code === "environment_not_found") {
    return (
      `No keys were checked, because the linked project has no environment ${JSON.stringify(environment)}. ` +
      next("--environment")
    );
  }
  if (code === "folder_not_found") {
    return (
      `No keys were checked, because the environment ${JSON.stringify(environment)} has no folder ${JSON.stringify(folder)}. ` +
      next("--folder")
    );
  }
  return (
    `Could not check keys in the environment ${JSON.stringify(environment)}. ` +
    "Ask the user to check their login with `relic whoami`, and the project and its environments with `relic projects`."
  );
}

function registerAgentTools(
  server: McpServer,
  target: AgentTarget | UnlinkedTarget,
  gate: ApprovalGate,
  deps: AgentDeps,
) {
  server.registerTool(
    "check-keys",
    {
      description:
        "Check required environment variable names in the linked project. Returns the number checked and only the missing names. Does not request values or run code.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: z.strictObject({ keys: agentKeys }),
    },
    async ({ keys }) => {
      if (target.projectId === null) return errorText(NOT_LINKED_MESSAGE);
      try {
        const authError = await deps.requireAuth();
        if (authError) return errorText(authError);
        const names = new Set(await deps.listNames(target));
        const missing = keys.filter((key) => !names.has(key));
        return json({ ok: missing.length === 0, checked: keys.length, missing });
      } catch (err) {
        return errorText(checkFailureMessage(err, target));
      }
    },
  );

  if (target.mode !== "review") return;
  registerPassTools(server, gate, deps, target);

  server.registerTool(
    "run-with-secrets",
    {
      description:
        "Request a trusted command with exactly the named keys. The local operator must approve each run, unless an active job pass covers it. Returns the exit status, and never the full output. When the operator allowed it for this command, a failed run also returns outputTail, the redacted end of its output. Stop on refusal.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.strictObject({
        keys: agentKeys,
        command: z.array(z.string()).min(1).describe('Exact argument list, e.g. ["npm", "test"]'),
        timeoutSeconds: z.number().int().min(1).max(MAX_TIMEOUT_SECONDS).optional(),
      }),
    },
    async ({ keys, command, timeoutSeconds }, extra) =>
      runWithSecrets(
        {
          command,
          timeoutSeconds,
          projectId: target.projectId,
          environment: target.environment,
          folder: target.folder,
        },
        gate,
        extra.signal,
        deps,
        keys,
      ),
  );
}

export interface McpServerOptions {
  passes?: JobPasses;
  runDeps?: Partial<AgentDeps>;
  loadConfig?: () => Promise<ConfigResult | null>;
  api?: () => ProtectedApi;
  requireAuth?: () => Promise<string | null>;
}

export function createMcpServer(
  gate: ApprovalGate,
  target?: AgentTarget | UnlinkedTarget,
  options: McpServerOptions = {},
): McpServer {
  const deps: AgentDeps = {
    ...defaultRunDeps,
    passes: gate.enabled ? (options.passes ?? createPasses()) : undefined,
    ...options.runDeps,
  };
  const loadConfig = options.loadConfig ?? findConfig;
  const apiClient = options.api ?? getApi;
  const checkAuth = options.requireAuth ?? requireAuth;
  const server = new McpServer({
    name: "relic",
    version: pkg.version,
  });

  // Restricted sessions never register the account, project or enumeration tools.
  if (target) {
    registerAgentTools(server, target, gate, deps);
    return server;
  }
  server.registerTool(
    "whoami",
    {
      description: "Show the currently authenticated Relic user",
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => {
      const authError = await checkAuth();
      if (authError) return errorText(authError);

      try {
        const user = await apiClient().getCurrentUser();
        return json({ name: user.name, email: user.email, plan: getPlanLabel(user) });
      } catch (err) {
        return failure("fetch user", err);
      }
    },
  );

  server.registerTool(
    "list-projects",
    {
      description: "List all Relic projects with their environments and folders",
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => {
      const authError = await checkAuth();
      if (authError) return errorText(authError);

      try {
        const projects = await loadProjectTree(apiClient());
        return json(
          projects.map((project) => ({
            id: project.id,
            name: project.name,
            slug: project.slug,
            isShared: project.isShared,
            isArchived: project.isArchived,
            organization: project.organizationName ?? null,
            environments: project.environments.map((env) => ({
              id: env.id,
              name: env.name,
              folders: env.folders.map((f) => ({ id: f.id, name: f.name })),
            })),
          })),
        );
      } catch (err) {
        return failure("list projects", err);
      }
    },
  );

  server.registerTool(
    "list-environments",
    {
      description: "List environment names for a project. Returns names only, never secret values.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        projectId: z
          .string()
          .optional()
          .describe("Project ID (defaults to relic.toml or RELIC_PROJECT_ID)"),
      },
    },
    async ({ projectId }) => {
      const authError = await checkAuth();
      if (authError) return errorText(authError);

      try {
        const resolvedProjectId = await resolveProjectIdWithConfig(projectId);
        if (!resolvedProjectId) {
          return errorText(
            "No project ID provided and no relic.toml found. Use the projectId parameter or run `relic init`.",
          );
        }
        const environments = await apiClient().getProjectEnvironments(resolvedProjectId);
        return json({
          projectId: resolvedProjectId,
          count: environments.length,
          environments: environments.map((env) => env.name),
        });
      } catch (err) {
        return failure("list environments", err);
      }
    },
  );

  server.registerTool(
    "list-secrets",
    {
      description:
        "List secret keys for a project environment. Returns names, scopes, and types only, never values.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        projectId: z.string().describe("Project ID"),
        environment: z.string().describe("Environment name (e.g. production, staging)"),
        folder: z.string().optional().describe("Folder name"),
      },
    },
    async ({ projectId, environment, folder }) => {
      const authError = await checkAuth();
      if (authError) return errorText(authError);

      try {
        const api = apiClient();
        const environments = await api.getProjectEnvironments(projectId);
        const env = environments.find((e) => e.name.toLowerCase() === environment.toLowerCase());

        if (!env) {
          const available = environments.map((e) => e.name).join(", ");
          return errorText(
            `Environment "${environment}" not found. Available: ${available || "none"}`,
          );
        }

        const data = await api.getEnvironmentData(env.id);
        let secrets = data.secrets;

        if (folder) {
          const targetFolder = data.folders.find(
            (f) => f.name.toLowerCase() === folder.toLowerCase(),
          );
          if (!targetFolder) {
            const available = data.folders.map((f) => f.name).join(", ");
            return errorText(`Folder "${folder}" not found. Available: ${available || "none"}`);
          }
          secrets = secrets.filter((s) => s.folderId === targetFolder.id);
        }

        const folderMap = new Map(data.folders.map((f) => [f.id, f.name]));

        return json({
          environment: env.name,
          folder: folder ?? null,
          count: secrets.length,
          folders: data.folders.map((f) => f.name),
          secrets: secrets.map((s) => ({
            key: s.key,
            scope: s.scope,
            type: s.valueType,
            folder: s.folderId ? (folderMap.get(s.folderId) ?? null) : null,
          })),
        });
      } catch (err) {
        return failure("list secrets", err);
      }
    },
  );

  server.registerTool(
    "list-profiles",
    {
      description:
        "List application profiles declared in relic.toml. Returns profile names and key names only, never secret values.",
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => {
      try {
        const config = await loadConfig();
        if (!config) {
          return errorText(
            "No relic.toml found in the current directory or any parent. Run `relic init` to initialize.",
          );
        }
        const profiles = parseProfiles(config.config);
        return json({
          count: profiles.length,
          profiles: profiles.map((profile) => ({
            name: profile.name,
            environment: profile.environment ?? null,
            keys: profile.bindings.map((binding) => ({
              name: binding.as,
              source: bindingSource(binding),
            })),
          })),
        });
      } catch (err) {
        return failure("list profiles", err);
      }
    },
  );

  server.registerTool(
    "get-current-project",
    {
      description: "Get the project configuration from relic.toml in the current directory",
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => {
      try {
        const config = await loadConfig();
        if (!config) {
          return errorText(
            "No relic.toml found in the current directory or any parent. Run `relic init` to initialize.",
          );
        }
        return json({
          projectId: config.config.project_id,
          configPath: config.configPath,
          rootDir: config.rootDir,
        });
      } catch (err) {
        return failure("read config", err);
      }
    },
  );

  server.registerTool(
    "run-with-secrets",
    {
      description:
        "Run a command with Relic secrets injected as environment variables and return its exit code, stdout and stderr. " +
        "When relic.toml defines [[agent.commands]], the command must match an entry and only the keys or profile declared for it are injected. " +
        "Secret values are redacted from the returned output on a best-effort basis (verbatim matches of values with 4+ characters become [REDACTED:KEY]); " +
        "encoded, split, or transformed values are not caught. " +
        "Common env-dump commands (env, printenv, bare set, PowerShell Env:, and high-signal interpreter " +
        "environ/`process.env` one-liners) are refused by default. Operators may opt in only by setting " +
        `${RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP}=true on the Relic MCP server process (not via a tool argument). ` +
        "Redaction remains best-effort; custom scripts and encoded dumps can still leak. " +
        "Relic credentials (RELIC_* variables) are not passed to the command. " +
        `The command is killed after timeoutSeconds (default ${DEFAULT_TIMEOUT_SECONDS}s) and partial output is returned.` +
        (gate.enabled
          ? " Each call needs approval from the local operator outside this conversation, unless an active job pass covers it; " +
            "a denial, timeout or unavailable prompt returns an error and the command is not run."
          : ""),
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: {
        command: z
          .array(z.string())
          .min(1)
          .describe('Command and arguments (e.g. ["npm", "test"])'),
        environment: z.string().describe("Environment name (e.g. production, staging)"),
        folder: z.string().optional().describe("Folder name"),
        scope: z.enum(["client", "server", "shared"]).optional().describe("Scope filter"),
        projectId: z
          .string()
          .optional()
          .describe("Project ID (defaults to relic.toml or RELIC_PROJECT_ID)"),
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(MAX_TIMEOUT_SECONDS)
          .optional()
          .describe(
            `Kill the command after this many seconds (default ${DEFAULT_TIMEOUT_SECONDS}, max ${MAX_TIMEOUT_SECONDS})`,
          ),
      },
    },
    async (args, extra) => runWithSecrets(args, gate, extra.signal, deps),
  );
  registerPassTools(server, gate, deps);

  return server;
}

/** Review mode always asks. The original tools ask unless the operator chose another policy. */
export function resolveApprovalMode(
  options: McpOptions,
  target?: AgentTarget | UnlinkedTarget,
): ApprovalMode {
  if (target?.mode === "review") return "ask";
  return parseApprovalMode(options.approval ?? DEFAULT_APPROVAL_MODE);
}

export async function startMcpServer(options: McpOptions = {}): Promise<void> {
  const target = await resolveAgentTarget(options);
  const gate = new ApprovalGate({ mode: resolveApprovalMode(options, target) });
  const passes = createPasses();
  const server = createMcpServer(gate, target, { passes });
  endPassWithProcess(passes);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  ui.err.ok(`Relic MCP server v${pkg.version} started${target ? ` (${target.mode} mode)` : ""}`);
  if (target?.projectId === null) {
    ui.err.note("This folder is not linked yet. Run `relic scan --agents`, then `relic init`.");
  }
  if (gate.enabled && target?.mode !== "check") {
    if (gate.promptKind) {
      ui.err.note(`Operator approval: ${gate.mode} (${gate.promptKind})`);
    } else {
      ui.err.warn(
        `Operator approval: ${gate.mode}, but no trusted prompt is available. The run-with-secrets tool will be refused.`,
      );
    }
    if (!target && options.approval === undefined) {
      ui.err.note(
        "Runs need approval by default. To run without prompts, start the server with --approval off.",
      );
    }
  }
}
