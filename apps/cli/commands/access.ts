import * as p from "@clack/prompts";
import { getPasswordFromStorage } from "@repo/auth";
import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import {
  type AccessDeps,
  AccessRequestError,
  type AccessRequestApi,
  type AccessRequestSummary,
  approveAccessRequest,
  createAccessRequestApi,
  formatDuration,
  formatFingerprint,
  type IncomingAccessRequest,
  loadGrantedSecrets,
  parseDuration,
  parseKeyList,
  parseOverrideDuration,
  submitAccessRequest,
  submitOverride,
  toTerminalText,
  type VerifiedReview,
} from "../lib/access-request";
import { getApi, UPGRADE_URL } from "../lib/api";
import {
  failWithUpgradePrompt,
  hasActiveSession,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { buildChildEnv } from "../lib/env";
import ora, { type Ora } from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import { commandExists, getAuthMode, isCiEnvironment, runWithEnv } from "./run";

const log = createLogger("cli");

const COMMAND_NOT_FOUND_EXIT_CODE = 127;

export interface AccessRequestOptions {
  environment: string;
  folder?: string;
  project?: string;
  keys?: string;
  all?: boolean;
  duration?: string;
  reason?: string;
  json?: boolean;
}

export interface AccessListOptions {
  project?: string;
  all?: boolean;
  json?: boolean;
}

export interface AccessApproveOptions {
  duration?: string;
}

export interface AccessRunOptions {
  inheritEnv?: boolean;
}

export interface AccessProtectOptions {
  environment: string;
  project?: string;
}

export interface AccessOverrideOptions {
  environment: string;
  folder?: string;
  project?: string;
  keys?: string;
  all?: boolean;
  duration?: string;
  reason: string;
  json?: boolean;
}

class AccessCommandError extends Error {}

/** Grants belong to a person's own login: never to API keys, service tokens or CI. */
async function requireSession(): Promise<void> {
  if (getAuthMode() !== "session") {
    throw new AccessCommandError(
      "Access requests use your own Relic login. Unset RELIC_API_KEY and RELIC_SERVICE_TOKEN, then run `relic login`.",
    );
  }
  if (!(await hasActiveSession())) throw new AccessCommandError(NOT_LOGGED_IN_MESSAGE);
}

function sessionDeps(): AccessDeps {
  const protectedApi = getApi();
  return {
    api: createAccessRequestApi(protectedApi),
    now: () => Date.now(),
    async identity() {
      const user = await protectedApi.getFullUser();
      if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) {
        throw new AccessCommandError(NO_KEYS_MESSAGE);
      }
      return {
        userId: user.id,
        publicKey: user.publicKey,
        encryptedPrivateKey: user.encryptedPrivateKey,
        salt: user.salt,
      };
    },
    async unlockPrivateKey(identity) {
      const password = await getPasswordFromStorage();
      if (!password) throw new AccessCommandError(NO_PASSWORD_MESSAGE);
      return await decryptPrivateKeyWithPassword(
        identity.encryptedPrivateKey,
        password,
        identity.salt,
      );
    },
  };
}

function accessApi(): AccessRequestApi {
  return createAccessRequestApi(getApi());
}

export function isProPlanErrorCode(code?: string): boolean {
  return code === "PRO_PLAN_REQUIRED" || code === "PROTECTED_ENVIRONMENT_PRO_REQUIRED";
}

async function fail(spinner: Ora | null, err: unknown): Promise<never> {
  log.error("Access command failed", err);
  const parsed = parseConvexError(err);
  const code = parsed.code ?? (err instanceof AccessRequestError ? err.code : undefined);
  const message = toTerminalText(parsed.message);
  if (isProPlanErrorCode(code) && spinner) {
    await failWithUpgradePrompt(spinner, message, UPGRADE_URL);
  }
  if (spinner) spinner.fail(pc.red(message));
  else console.error(pc.red(message));
  return exitWithTelemetry(1);
}

function location(request: { environment: string; folder: string | null }): string {
  const text = request.folder ? `${request.environment}/${request.folder}` : request.environment;
  return toTerminalText(text);
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

function statusLabel(request: AccessRequestSummary, now = Date.now()): string {
  switch (request.status) {
    case "pending":
      return pc.yellow("pending");
    case "approved":
      return pc.green(`approved, ${formatDuration((request.expiresAt ?? now) - now)} left`);
    case "expired":
      return pc.dim("expired");
    case "invalidated":
      return pc.red(
        `invalidated${request.endReason ? ` (${request.endReason.replaceAll("_", " ")})` : ""}`,
      );
    default:
      return pc.red(request.status);
  }
}

function toRequestJson(request: AccessRequestSummary) {
  return {
    id: request.id,
    status: request.status,
    projectId: request.projectId,
    environment: request.environment,
    folder: request.folder,
    keys: request.keys,
    kind: request.kind ?? "secrets",
    allKeys: request.allKeys === true,
    approvedBy: request.approvedBy ?? null,
    via: request.via ?? null,
    requestedDurationMs: request.requestedDurationMs,
    pendingUntil: request.pendingUntil,
    expiresAt: request.expiresAt,
    recipientKeyFingerprint: request.recipientKeyFingerprint,
  };
}

function selectionLabel(request: Pick<AccessRequestSummary, "allKeys" | "keys">): string {
  return request.allKeys === true ? "all keys" : toTerminalText(request.keys.join(", "));
}

function parseSelection(options: { keys?: string; all?: boolean }): {
  keys: string[];
  allKeys: boolean;
} {
  if (options.all) {
    if (options.keys !== undefined) {
      throw new AccessCommandError("Use either --keys or --all, not both.");
    }
    return { keys: [], allKeys: true };
  }
  if (options.keys === undefined) {
    throw new AccessCommandError("Provide --keys <names> or --all.");
  }
  return { keys: parseKeyList(options.keys), allKeys: false };
}

async function resolveEnvironmentByName(
  api: ReturnType<typeof getApi>,
  projectId: string,
  name: string,
) {
  const environments = await api.getProjectEnvironments(projectId);
  const match = environments.find((e) => e.name.toLowerCase() === name.trim().toLowerCase());
  if (!match) {
    const available = environments.map((e) => e.name).join(", ");
    throw new AccessCommandError(
      `Environment "${name}" not found.${available ? ` Available: ${available}` : ""}`,
    );
  }
  return match;
}

export async function accessRequest(options: AccessRequestOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    const { keys, allKeys } = parseSelection(options);
    const durationMs = parseDuration(options.duration);
    await requireSession();

    const projectId = await resolveProjectIdWithConfig(options.project);
    if (!projectId) throw new AccessCommandError(PROJECT_ID_REQUIRED_MESSAGE);

    if (spinner) spinner.text = "Sending access request...";
    const request = await submitAccessRequest(accessApi(), {
      projectId,
      environment: options.environment,
      folder: options.folder,
      keys,
      allKeys,
      durationMs,
      reason: options.reason,
    });
    trackEvent("cli_access_requested", {
      key_count: keys.length,
      all_keys: allKeys,
      has_folder: !!options.folder,
    });

    if (options.json) {
      console.log(JSON.stringify(toRequestJson(request), null, 2));
      return;
    }

    spinner?.succeed(pc.green("Access request sent"));
    const id = toTerminalText(request.id);
    console.log();
    console.log(`  ID        ${pc.cyan(id)}`);
    console.log(`  Source    ${location(request)}`);
    console.log(`  Keys      ${selectionLabel(request)}`);
    console.log(`  Duration  ${formatDuration(request.requestedDurationMs)} once approved`);
    console.log(`  Your key  ${formatFingerprint(request.recipientKeyFingerprint)}`);
    console.log();
    console.log(
      pc.dim("  Send the ID and your key fingerprint to the project owner. They approve with:"),
    );
    console.log(pc.dim(`    relic access approve ${id}`));
    console.log(pc.dim("  Once approved, run your command with:"));
    console.log(pc.dim(`    relic access run ${id} -- <command>`));
    console.log();
  } catch (err) {
    await fail(spinner, err);
  }
}

export async function accessProtect(
  options: AccessProtectOptions,
  isProtected = true,
): Promise<void> {
  const spinner = ora("Checking authentication...").start();
  try {
    await requireSession();
    const projectId = await resolveProjectIdWithConfig(options.project);
    if (!projectId) throw new AccessCommandError(PROJECT_ID_REQUIRED_MESSAGE);
    const api = getApi();
    spinner.text = isProtected ? "Protecting environment..." : "Removing protection...";
    const environment = await resolveEnvironmentByName(api, projectId, options.environment);
    await api.setEnvironmentProtection(environment.id, isProtected);
    trackEvent("cli_environment_protection_updated", {
      protected: isProtected,
      environment_id: environment.id,
    });
    spinner.succeed(
      pc.green(
        isProtected
          ? `${toTerminalText(environment.name)} is now protected. Reads need an approved grant or break-glass override.`
          : `${toTerminalText(environment.name)} is no longer protected.`,
      ),
    );
  } catch (err) {
    await fail(spinner, err);
  }
}

export async function accessUnprotect(options: AccessProtectOptions): Promise<void> {
  await accessProtect(options, false);
}

export async function accessOverride(options: AccessOverrideOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    const { keys, allKeys } = parseSelection(options);
    const durationMs = parseOverrideDuration(options.duration);
    await requireSession();
    const projectId = await resolveProjectIdWithConfig(options.project);
    if (!projectId) throw new AccessCommandError(PROJECT_ID_REQUIRED_MESSAGE);

    if (spinner) spinner.text = "Recording break-glass override...";
    const request = await submitOverride(accessApi(), {
      projectId,
      environment: options.environment,
      folder: options.folder,
      keys,
      allKeys,
      durationMs,
      reason: options.reason,
    });
    trackEvent("cli_access_override", { key_count: keys.length, all_keys: allKeys });

    if (options.json) {
      console.log(JSON.stringify(toRequestJson(request), null, 2));
      return;
    }

    spinner?.succeed(pc.green("Break-glass override recorded"));
    console.log();
    console.log(`  ID        ${pc.cyan(toTerminalText(request.id))}`);
    console.log(`  Source    ${location(request)}`);
    console.log(`  Keys      ${selectionLabel(request)}`);
    console.log(`  Expires   ${formatTime(request.expiresAt ?? Date.now())}`);
    console.log(`  Reason    ${toTerminalText(request.reason ?? "")}`);
    console.log();
    console.log(
      pc.dim("  Every project owner was notified and the override was written to the audit log."),
    );
    console.log();
  } catch (err) {
    await fail(spinner, err);
  }
}

function kindLabel(request: AccessRequestSummary): string {
  if (request.kind !== "protected_read") return "";
  return request.via === "break_glass" ? " (break-glass override)" : " (protected environment)";
}

function printIncoming(request: IncomingAccessRequest): void {
  const who = request.requester.email ?? request.requester.id;
  const unverified = request.requester.emailVerified ? "" : pc.red(" (email not verified)");
  console.log(
    `  ${pc.bold(toTerminalText(request.id))}  ${statusLabel(request)}${pc.dim(kindLabel(request))}`,
  );
  console.log(
    `    From:     ${toTerminalText(who)}${unverified}  ${pc.dim(formatFingerprint(request.recipientKeyFingerprint, 4))}`,
  );
  console.log(`    Project:  ${toTerminalText(request.projectName)}`);
  console.log(`    Asked:    ${location(request)} ${pc.dim("(as typed by the requester)")}`);
  console.log(`    Keys:     ${selectionLabel(request)}`);
  if (request.reason) console.log(`    Reason:   ${toTerminalText(request.reason)}`);
  console.log(`    Filed:    ${formatTime(request.createdAt)}`);
  console.log();
}

function printOwn(request: AccessRequestSummary): void {
  console.log(
    `  ${pc.bold(toTerminalText(request.id))}  ${statusLabel(request)}${pc.dim(kindLabel(request))}`,
  );
  console.log(`    Project:  ${pc.dim(toTerminalText(request.projectId))}`);
  console.log(`    Source:   ${location(request)}`);
  console.log(`    Keys:     ${selectionLabel(request)}`);
  console.log(`    Filed:    ${formatTime(request.createdAt)}`);
  console.log();
}

export async function accessList(options: AccessListOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    await requireSession();
    if (spinner) spinner.text = "Fetching access requests...";
    const includeClosed = !!options.all;
    const api = accessApi();
    const [mine, incoming] = await Promise.all([
      api.listMine(includeClosed),
      api.listForOwner({ projectId: options.project, includeClosed }).catch((err: unknown) => {
        const { code } = parseConvexError(err);
        if (
          options.project &&
          (code === "PROJECT_NOT_FOUND" || code === "INSUFFICIENT_PERMISSION")
        ) {
          return [];
        }
        throw err;
      }),
    ]);
    const own = options.project ? mine.filter((r) => r.projectId === options.project) : mine;
    spinner?.stop();

    if (options.json) {
      console.log(JSON.stringify({ incoming, outgoing: own.map(toRequestJson) }, null, 2));
      return;
    }

    if (incoming.length === 0 && own.length === 0) {
      console.log(pc.dim(`\n  No ${includeClosed ? "" : "open "}access requests.\n`));
      return;
    }
    console.log();
    if (incoming.length > 0) {
      console.log(pc.white("  Requests to your projects"));
      console.log();
      for (const request of incoming) printIncoming(request);
    }
    if (own.length > 0) {
      console.log(pc.white("  Your requests"));
      console.log();
      for (const request of own) printOwn(request);
    }
  } catch (err) {
    await fail(spinner, err);
  }
}

function printReview({
  review,
  recipientKeyFingerprint,
  durationMs,
}: VerifiedReview & { durationMs: number }): void {
  const { request } = review;
  const name = request.requester.name ? `${toTerminalText(request.requester.name)} ` : "";
  console.log();
  console.log(`  ${pc.bold("Access request")} ${pc.dim(toTerminalText(request.id))}`);
  console.log();
  console.log(`  From      ${name}<${toTerminalText(request.requester.email ?? "")}>`);
  console.log(`  Key       ${pc.cyan(formatFingerprint(recipientKeyFingerprint))}`);
  const source = review.source;
  const canonical = location({
    environment: source.environmentName ?? "",
    folder: source.folderName,
  });
  const typed = location(request);
  console.log(`  Project   ${toTerminalText(request.projectName)}`);
  console.log(
    `  Source    ${pc.bold(canonical)}${typed === canonical ? "" : pc.dim(` (requested as "${typed}")`)}`,
  );
  console.log(`  Keys      ${selectionLabel(request)}`);
  console.log(
    `  Duration  ${formatDuration(durationMs)} (until ${formatTime(Date.now() + durationMs)})`,
  );
  if (request.reason) console.log(`  Reason    ${toTerminalText(request.reason)}`);
  console.log();
  if (request.kind === "protected_read") {
    console.log(
      pc.dim(
        "  This grant lets the requester read this protected location until it expires or is revoked.",
      ),
    );
  } else {
    console.log(
      pc.dim(
        "  Check the key fingerprint with the requester over a channel you trust before approving.",
      ),
    );
    console.log(
      pc.dim("  They receive these values only, never the project key, until the grant expires."),
    );
  }
  console.log();
}

async function confirmByTypingEmail(email: string): Promise<boolean> {
  const answer = await p.text({
    message: `Type ${toTerminalText(email)} to approve (anything else cancels)`,
  });
  if (p.isCancel(answer)) return false;
  return answer.trim().toLowerCase() === email.toLowerCase();
}

export async function accessApprove(id: string, options: AccessApproveOptions): Promise<void> {
  const spinner = ora("Checking authentication...").start();
  try {
    const durationMs = parseDuration(options.duration);
    await requireSession();
    if (!process.stdin.isTTY || !process.stdout.isTTY || isCiEnvironment()) {
      throw new AccessCommandError(
        "Approving access needs a person at an interactive terminal. Run this command yourself.",
      );
    }

    spinner.text = "Loading request...";
    const outcome = await approveAccessRequest(sessionDeps(), id, {
      durationMs,
      async confirm(verified) {
        spinner.stop();
        printReview(verified);
        const confirmed = await confirmByTypingEmail(verified.review.request.requester.email!);
        if (confirmed) spinner.start("Encrypting the selected values for the requester...");
        return confirmed;
      },
    });

    if (!outcome.approved) {
      p.cancel("Not approved");
      return;
    }
    trackEvent("cli_access_approved", {
      key_count: outcome.keyCount,
      duration_ms: outcome.expiresAt - Date.now(),
    });
    spinner.succeed(
      pc.green(
        outcome.keyCount === 0
          ? `Approved access until ${formatTime(outcome.expiresAt)}`
          : `Approved ${outcome.keyCount} key${outcome.keyCount !== 1 ? "s" : ""} until ${formatTime(outcome.expiresAt)}`,
      ),
    );
    console.log(pc.dim(`  Revoke early with: relic access revoke ${id}`));
  } catch (err) {
    await fail(spinner, err);
  }
}

export async function accessDeny(id: string): Promise<void> {
  const spinner = ora("Checking authentication...").start();
  try {
    await requireSession();
    spinner.text = "Denying request...";
    await accessApi().deny(id);
    trackEvent("cli_access_denied", {});
    spinner.succeed(pc.green("Request denied"));
  } catch (err) {
    await fail(spinner, err);
  }
}

export async function accessRevoke(id: string): Promise<void> {
  const spinner = ora("Checking authentication...").start();
  try {
    await requireSession();
    spinner.text = "Revoking...";
    const { status } = await accessApi().revoke(id);
    trackEvent("cli_access_revoked", { status });
    const messages = {
      revoked: "Grant revoked. Values already read can't be recalled; rotate them if needed.",
      denied: "Request denied",
      cancelled: "Request withdrawn",
    };
    spinner.succeed(pc.green(messages[status]));
  } catch (err) {
    await fail(spinner, err);
  }
}

export async function accessRun(
  id: string,
  command: string[],
  options: AccessRunOptions,
): Promise<void> {
  if (command.length === 0) {
    console.error(pc.red("Error: No command specified"));
    return exitWithTelemetry(1);
  }

  const spinner = ora("Checking authentication...", { landing: false }).start();
  try {
    await requireSession();
    spinner.text = "Fetching grant...";
    const { grant, secrets } = await loadGrantedSecrets(sessionDeps(), id);

    const childEnv = options.inheritEnv ? buildChildEnv(process.env, secrets) : secrets;
    const program = command[0]!;
    if (!commandExists(program, childEnv.PATH ?? process.env.PATH)) {
      spinner.fail(pc.red(`command not found: ${program}`));
      return exitWithTelemetry(COMMAND_NOT_FOUND_EXIT_CODE);
    }

    const count = grant.keys.length;
    spinner.succeed(
      pc.green(
        `Injected ${count} granted secret${count !== 1 ? "s" : ""} ${pc.dim(`(${formatDuration(grant.expiresAt - Date.now())} left)`)}`,
      ),
    );
    trackEvent("cli_access_run", { secret_count: count, inherit_env: !!options.inheritEnv });
    const exitCode = await runWithEnv(command, childEnv);
    await exitWithTelemetry(exitCode);
  } catch (err) {
    await fail(spinner, err);
  }
}

export interface AccessHandlers {
  request(options: AccessRequestOptions): Promise<void>;
  list(options: AccessListOptions): Promise<void>;
  approve(id: string, options: AccessApproveOptions): Promise<void>;
  deny(id: string): Promise<void>;
  revoke(id: string): Promise<void>;
  run(id: string, command: string[], options: AccessRunOptions): Promise<void>;
  protect(options: AccessProtectOptions): Promise<void>;
  unprotect(options: AccessProtectOptions): Promise<void>;
  override(options: AccessOverrideOptions): Promise<void>;
}

const defaultHandlers: AccessHandlers = {
  request: accessRequest,
  list: accessList,
  approve: accessApprove,
  deny: accessDeny,
  revoke: accessRevoke,
  run: accessRun,
  protect: accessProtect,
  unprotect: accessUnprotect,
  override: accessOverride,
};

const ACCESS_HELP = `
A request asks for selected secrets for a limited time. The project owner
reviews who is asking and exactly which keys, then encrypts a snapshot of
those values for your key only. You never receive the project key, and the
grant stops working when it expires or is revoked.

A protected environment releases no ciphertext to project members unless a
second member approves a time-limited grant or someone records a break-glass
override with a written reason. relic run, shell, push and
history --reveal use the active grant automatically; pass --grant <id> to
pin one.

Examples:
  $ relic access request -e development -f api --keys DATABASE_URL,STRIPE_SECRET_KEY
  $ relic access request -e production --all --duration 1h
  $ relic access list
  $ relic access approve <id>
  $ relic access run <id> -- npm run dev
  $ relic access protect -e production
  $ relic access override -e production --all --reason "INC-123 hotfix" -d 30m`;

export function registerAccessCommands(
  program: Command,
  handlers: AccessHandlers = defaultHandlers,
): void {
  const access = program
    .command("access")
    .description("Request or grant time-bound access to selected secrets")
    .addHelpText("after", ACCESS_HELP);

  access
    .command("request")
    .description("Ask for selected secrets or a protected environment for a limited time")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-k, --keys <names>", "Comma-separated secret names (required unless --all)")
    .option("--all", "Request every key in the environment or folder")
    .option(
      "-d, --duration <time>",
      "How long access lasts once approved, e.g. 30m or 2h (default: 1h, max: 24h)",
    )
    .option("--reason <text>", "Short note for the owner (max 200 characters)")
    .option("--json", "Print the request as JSON")
    .action((options: AccessRequestOptions) => handlers.request(options));

  access
    .command("protect")
    .description("Mark an environment as protected (owner only)")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .action((options: AccessProtectOptions) => handlers.protect(options));

  access
    .command("unprotect")
    .description("Remove protection from an environment (owner only)")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .action((options: AccessProtectOptions) => handlers.unprotect(options));

  access
    .command("override")
    .description("Record a break-glass override for a protected environment")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-k, --keys <names>", "Comma-separated secret names (required unless --all)")
    .option("--all", "Cover every key in the environment or folder")
    .option(
      "-d, --duration <time>",
      "How long the override lasts, e.g. 30m or 2h (default: 30m, max: 4h)",
    )
    .requiredOption("--reason <text>", "Written reason for the override (required)")
    .option("--json", "Print the override as JSON")
    .action((options: AccessOverrideOptions) => handlers.override(options));

  access
    .command("list")
    .description("List your requests and requests to projects you own")
    .option("-p, --project <id>", "Only show requests for this project")
    .option("-a, --all", "Include closed and expired requests")
    .option("--json", "Output machine-readable JSON")
    .action((options: AccessListOptions) => handlers.list(options));

  access
    .command("approve")
    .description(
      "Review a request and approve it (owner, or another project member for a protected read)",
    )
    .argument("<id>", "Access request ID")
    .option("-d, --duration <time>", "Grant length, e.g. 30m or 2h (default: requested, max: 24h)")
    .action((id: string, options: AccessApproveOptions) => handlers.approve(id, options));

  access
    .command("deny")
    .description("Deny a pending request (owner, or an eligible project member)")
    .argument("<id>", "Access request ID")
    .action((id: string) => handlers.deny(id));

  access
    .command("revoke")
    .description("Revoke a grant (owner) or withdraw your own request")
    .argument("<id>", "Access request ID")
    .action((id: string) => handlers.revoke(id));

  access
    .command("run")
    .description("Run a command with the secrets from an approved grant")
    .argument("<id>", "Access request ID")
    .argument("<command...>", "Command to run")
    .option(
      "--inherit-env",
      "Pass the current environment (except RELIC_* variables) to the command; granted secrets take precedence",
    )
    .addHelpText(
      "after",
      "\nPut the command after --, e.g. relic access run <id> -- npm run dev --port 3000",
    )
    .action((id: string, command: string[], options: AccessRunOptions) =>
      handlers.run(id, command, options),
    );
}
