import * as p from "@clack/prompts";
import { getPasswordFromStorage } from "@repo/auth";
import { DEFAULT_BREAK_GLASS_DURATION_MS } from "@repo/backend/convex/lib/accessRequestSchema";
import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import type { Command } from "commander";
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
  prepareApproval,
  submitAccessRequest,
  submitOverride,
  toApproveAction,
  toTerminalText,
  validateOverrideInput,
  validateRequestInput,
  type VerifiedReview,
} from "../lib/access-request";
import { type Environment, type Folder, getApi, type Project, UPGRADE_URL } from "../lib/api";
import {
  convexErrorData,
  failWithUpgradePrompt,
  hasActiveSession,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import {
  assertDesktopAllowed,
  type ConsentAction,
  type DesktopFlags,
  desktopMode,
  guardedMode,
  needsTerminalMessage,
  readTicket,
  requestDesktopConsent,
} from "../lib/desktop-consent";
import { buildChildEnv } from "../lib/env";
import { changedSinceReview, type Failure, sharedFailure, toFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import ora, { type Ora } from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { commandExists, getAuthMode, isCiEnvironment, runWithEnv } from "./run";

const log = createLogger("cli");

const COMMAND_NOT_FOUND_EXIT_CODE = 127;

/** Where a command acts: an environment by name or ID, and for some a folder by name or ID. */
interface LocationOptions {
  environment?: string;
  environmentId?: string;
  folder?: string;
  folderId?: string;
}

export interface AccessRequestOptions extends LocationOptions {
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

export interface AccessApproveOptions extends DesktopFlags {
  duration?: string;
}

export interface AccessRunOptions {
  inheritEnv?: boolean;
}

export interface AccessProtectOptions extends Pick<
  LocationOptions,
  "environment" | "environmentId"
> {
  project?: string;
  json?: boolean;
}

export interface AccessUnprotectOptions
  extends DesktopFlags, Pick<LocationOptions, "environment" | "environmentId"> {
  project?: string;
}

export interface AccessDecisionOptions {
  json?: boolean;
}

export interface AccessOverrideOptions extends DesktopFlags, LocationOptions {
  project?: string;
  keys?: string;
  all?: boolean;
  duration?: string;
  reason: string;
}

class AccessCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
  }
}

/** Runs a check of the flags. What it rejects is an option of the user, not a failed request. */
function checkOptions<T>(check: () => T): T {
  try {
    return check();
  } catch (err) {
    if (err instanceof AccessRequestError) {
      throw new AccessCommandError(err.message, "invalid_option");
    }
    throw err;
  }
}

/** Grants belong to a person's own login: never to API keys, service tokens or CI. */
async function requireSession(): Promise<void> {
  if (getAuthMode() !== "session") {
    throw new AccessCommandError(
      "Access requests use your own Relic login. Unset RELIC_API_KEY and RELIC_SERVICE_TOKEN, then run `relic login`.",
      "invalid_option",
    );
  }
  if (!(await hasActiveSession())) {
    throw new AccessCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
}

async function requireProjectId(projectOption?: string): Promise<string> {
  const projectId = await resolveProjectIdWithConfig(projectOption);
  if (!projectId) throw new AccessCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

function sessionDeps(): AccessDeps {
  const protectedApi = getApi();
  return {
    api: createAccessRequestApi(protectedApi),
    now: () => Date.now(),
    accountId: async () => (await protectedApi.getFullUser()).id,
    async identity() {
      const user = await protectedApi.getFullUser();
      if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) {
        throw new AccessCommandError(NO_KEYS_MESSAGE, "no_keys");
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
      if (!password) throw new AccessCommandError(NO_PASSWORD_MESSAGE, "password_required");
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

function parseAccessError(err: unknown): { code?: string; message: string } {
  const parsed = parseConvexError(err);
  return {
    code: parsed.code ?? (err instanceof AccessRequestError ? err.code : undefined),
    message: toTerminalText(parsed.message),
  };
}

function toAccessFailure(err: unknown): Failure {
  const shared = sharedFailure(err);
  if (shared) return shared;
  const { code, message } = parseAccessError(err);
  if (isProPlanErrorCode(code)) {
    return {
      code: "plan_required",
      message: `${message} Upgrade at ${UPGRADE_URL}`,
      upgradeUrl: UPGRADE_URL,
    };
  }
  if (code === "REVIEW_MISMATCH" || changedSinceReview(err)) {
    return { code: "review_changed", message };
  }
  // The server uses this code for other things too, so only these commands can name it.
  if (code === "REQUEST_NOT_FOUND") return { code: "request_not_found", message };
  const data = convexErrorData(err);
  if (data?.requestClosed === true) return { code: "request_closed", message };
  // The server's sentence sends people to the terminal UI, which the standalone binary lacks.
  if (data?.noKeys === true) return { code: "no_keys", message: NO_KEYS_MESSAGE };
  if (code === "RESOURCE_ALREADY_EXISTS" && typeof data?.requestId === "string") {
    return { code: "request_exists", message, requestId: data.requestId };
  }
  return { ...toFailure(err), message };
}

function printFailure(err: unknown): void {
  printJsonError(toAccessFailure(err));
}

/** For the commands whose `--json` failure is the envelope alone, without text on stderr. */
async function failWithJson(err: unknown): Promise<never> {
  log.error("Access command failed", err);
  printFailure(err);
  return exitWithTelemetry(1);
}

/** No spinner means `--json`: the text stays on stderr and the envelope goes to stdout. */
async function fail(spinner: Ora | null, err: unknown): Promise<never> {
  log.error("Access command failed", err);
  const { code, message } = parseAccessError(err);
  if (isProPlanErrorCode(code) && spinner) {
    await failWithUpgradePrompt(spinner, message, UPGRADE_URL);
  }
  if (spinner) {
    spinner.fail(message);
  } else {
    ui.err.fail(message);
    printFailure(err);
  }
  return exitWithTelemetry(1);
}

function location(request: { environment: string; folder: string | null }): string {
  const text = request.folder ? `${request.environment}/${request.folder}` : request.environment;
  return toTerminalText(text);
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

function statusLabel(request: AccessRequestSummary, now: number): string {
  switch (request.status) {
    case "approved":
      return `approved, ${formatDuration((request.expiresAt ?? now) - now)} left`;
    case "invalidated":
      return `invalidated${request.endReason ? ` (${request.endReason.replaceAll("_", " ")})` : ""}`;
    default:
      return request.status;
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
    reason: request.reason ?? null,
    endReason: request.endReason ?? null,
    createdAt: request.createdAt,
    requestedDurationMs: request.requestedDurationMs,
    pendingUntil: request.pendingUntil,
    expiresAt: request.expiresAt,
    recipientKeyFingerprint: request.recipientKeyFingerprint,
    ...locationIds(request),
  };
}

/** Null for the root, for names that nobody resolved yet, and from an older server. */
function locationIds(request: AccessRequestSummary) {
  return {
    environmentId: request.environmentId ?? null,
    folderId: request.folderId ?? null,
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
      throw new AccessCommandError("Use either --keys or --all, not both.", "invalid_option");
    }
    return { keys: [], allKeys: true };
  }
  if (options.keys === undefined) {
    throw new AccessCommandError("Provide --keys <names> or --all.", "invalid_option");
  }
  return { keys: checkOptions(() => parseKeyList(options.keys!)), allKeys: false };
}

/** What was given for the environment and the folder: a name or an ID, never both. */
function givenLocation(options: LocationOptions): { environment: string; folder?: string } {
  if (options.environment !== undefined && options.environmentId !== undefined) {
    throw new AccessCommandError(
      "Use either --environment or --environment-id, not both.",
      "invalid_option",
    );
  }
  if (options.folder !== undefined && options.folderId !== undefined) {
    throw new AccessCommandError("Use either --folder or --folder-id, not both.", "invalid_option");
  }
  const environment = options.environment ?? options.environmentId;
  if (environment === undefined) {
    throw new AccessCommandError(
      "Provide --environment <name> or --environment-id <id>.",
      "invalid_option",
    );
  }
  return { environment, folder: options.folder ?? options.folderId };
}

async function resolveEnvironment(
  api: ReturnType<typeof getApi>,
  projectId: string,
  options: LocationOptions,
  { matchSlug = false } = {},
): Promise<Environment> {
  const { environment: name } = givenLocation(options);
  const environments = await api.getProjectEnvironments(projectId);
  const typed = name.trim().toLowerCase();
  const match = environments.find((e) =>
    options.environmentId === undefined
      ? e.name.toLowerCase() === typed || (matchSlug && e.slug === typed)
      : e.id === options.environmentId,
  );
  if (!match) {
    const available = environments.map((e) => e.name).join(", ");
    throw new AccessCommandError(
      `Environment "${name}" not found.${available ? ` Available: ${available}` : ""}`,
      "environment_not_found",
    );
  }
  return match;
}

/** The folder that was given, by its ID or by its name as the server matches it. Null for the root. */
async function resolveFolder(
  api: ReturnType<typeof getApi>,
  environment: Environment,
  options: Pick<LocationOptions, "folder" | "folderId">,
): Promise<Folder | null> {
  const given = options.folderId ?? options.folder?.trim();
  if (given === undefined) return null;
  const { folders } = await api.getEnvironmentData(environment.id);
  const typed = given.toLowerCase();
  const matches = folders.filter((f) =>
    options.folderId === undefined
      ? f.name.toLowerCase() === typed || f.slug === typed
      : f.id === options.folderId,
  );
  if (matches.length !== 1) {
    const available = folders.map((f) => f.name).join(", ");
    throw new AccessCommandError(
      `Folder "${given}" not found in environment "${environment.name}".${available ? ` Available: ${available}` : ""}`,
      "folder_not_found",
    );
  }
  return matches[0]!;
}

export function renderSentRequest(request: AccessRequestSummary, to: ui.Printer = ui.out): void {
  const id = toTerminalText(request.id);
  to.blank();
  to.kv([
    ["ID", id],
    ["Source", location(request)],
    ["Keys", selectionLabel(request)],
    ["Duration", `${formatDuration(request.requestedDurationMs)} once approved`],
    ["Your key", formatFingerprint(request.recipientKeyFingerprint)],
  ]);
  to.blank();
  to.hint(
    `Send the ID and your key fingerprint to the project owner. They approve with \`relic access approve ${id}\`.`,
  );
  to.hint(`Once approved, run your command with \`relic access run ${id} -- <command>\`.`);
}

export function renderOverride(request: AccessRequestSummary, to: ui.Printer = ui.out): void {
  to.blank();
  to.kv([
    ["ID", toTerminalText(request.id)],
    ["Source", location(request)],
    ["Keys", selectionLabel(request)],
    ["Expires", formatTime(request.expiresAt ?? Date.now())],
    ["Reason", toTerminalText(request.reason ?? "")],
  ]);
  to.blank();
  to.hint("Every project owner was notified and the override was written to the audit log.");
}

export async function accessRequest(options: AccessRequestOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    const { keys, allKeys } = parseSelection(options);
    const given = givenLocation(options);
    const durationMs = checkOptions(() => parseDuration(options.duration));
    await requireSession();

    const projectId = await requireProjectId(options.project);

    const input = {
      projectId,
      ...given,
      keys,
      allKeys,
      durationMs,
      reason: options.reason,
    };
    checkOptions(() => validateRequestInput(input));

    // Names go to the server as they were typed: someone outside the project can't look them up.
    if (options.environmentId !== undefined || options.folderId !== undefined) {
      const api = getApi();
      const environment = await resolveEnvironment(api, projectId, options, { matchSlug: true });
      input.environment = environment.name;
      if (options.folderId !== undefined) {
        input.folder = (await resolveFolder(api, environment, options))?.name;
      }
    }

    if (spinner) spinner.text = "Sending access request...";
    const request = await submitAccessRequest(accessApi(), input);
    trackEvent("cli_access_requested", {
      key_count: keys.length,
      all_keys: allKeys,
      has_folder: !!input.folder,
    });

    if (options.json) {
      printJson(toRequestJson(request));
      return;
    }

    spinner?.succeed("Access request sent");
    renderSentRequest(request);
  } catch (err) {
    await fail(spinner, err);
  }
}

interface Guard {
  mode: ReturnType<typeof guardedMode>;
  /** Empty unless the mode is `desktop`. */
  ticket: string;
}

/** The checks of a guarded command that come before any request to Relic. */
async function openGuard(options: DesktopFlags, what: string): Promise<Guard> {
  const mode = guardedMode(options, what);
  if (mode === "terminal" && (!process.stdin.isTTY || !process.stdout.isTTY || isCiEnvironment())) {
    throw new AccessCommandError(needsTerminalMessage(what));
  }
  if (mode !== "desktop") return { mode, ticket: "" };
  assertDesktopAllowed();
  return { mode, ticket: await readTicket() };
}

/**
 * Prints the action for `--review`, or gets a person's consent to it. Only true lets the command
 * go on. A refusal by Relic Desktop throws.
 */
async function passGuard(
  { mode, ticket }: Guard,
  action: ConsentAction,
  terminal: { spinner: Ora | null; render: () => void; expected: string; question: string },
): Promise<boolean> {
  if (mode === "review") {
    printJson({ action });
    return false;
  }
  if (mode === "desktop") {
    await requestDesktopConsent(action, ticket);
    return true;
  }
  terminal.spinner?.stop();
  terminal.render();
  const confirmed = await confirmByTyping(terminal.expected, terminal.question);
  if (!confirmed) ui.out.note("Cancelled. Nothing was changed.");
  return confirmed;
}

async function setProtection(
  api: ReturnType<typeof getApi>,
  environment: Environment,
  isProtected: boolean,
) {
  const result = await api.setEnvironmentProtection(environment.id, isProtected);
  trackEvent("cli_environment_protection_updated", {
    protected: isProtected,
    environment_id: environment.id,
  });
  return result;
}

export async function accessProtect(options: AccessProtectOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    givenLocation(options);
    await requireSession();
    const projectId = await requireProjectId(options.project);
    const api = getApi();
    if (spinner) spinner.text = "Protecting environment...";
    const environment = await resolveEnvironment(api, projectId, options);
    const result = await setProtection(api, environment, true);
    if (options.json) {
      printJson({ projectId, environment: environment.name, isProtected: result.isProtected });
      return;
    }
    spinner?.succeed(
      `"${toTerminalText(environment.name)}" is now protected. Reads need an approved grant or break-glass override.`,
    );
  } catch (err) {
    await (options.json ? failWithJson(err) : fail(spinner, err));
  }
}

function toUnprotectAction(project: Project, environment: Environment) {
  return {
    kind: "access.unprotect",
    projectId: project.id,
    projectName: project.name,
    environmentId: environment.id,
    environment: environment.name,
  };
}

export function renderUnprotectReview(
  action: ReturnType<typeof toUnprotectAction>,
  to: ui.Printer = ui.out,
): void {
  to.kv([
    ["Project", toTerminalText(action.projectName)],
    ["Environment", toTerminalText(action.environment)],
  ]);
  to.blank();
  to.hint("Every member of the project can then read this environment without a grant.");
  to.blank();
}

/** The server's own check, made before a person is asked. */
function assertCanChangeProtection(project: Project): void {
  if (project.canManage !== false) return;
  throw new AccessCommandError(
    `Only the project owner${project.organizationId ? " or an organization admin" : ""} can change environment protection`,
    "permission_denied",
  );
}

export async function accessUnprotect(options: AccessUnprotectOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    givenLocation(options);
    const guard = await openGuard(options, "Removing protection");
    await requireSession();
    const projectId = await requireProjectId(options.project);
    const api = getApi();
    if (spinner) spinner.text = "Loading environment...";
    const project = await api.getProject(projectId);
    assertCanChangeProtection(project);
    const environment = await resolveEnvironment(api, projectId, options);

    const action = toUnprotectAction(project, environment);
    const confirmed = await passGuard(guard, action, {
      spinner,
      render: () => renderUnprotectReview(action),
      expected: action.environment,
      question: `Type ${toTerminalText(action.environment)} to remove its protection (anything else cancels)`,
    });
    if (!confirmed) return;

    spinner?.start("Removing protection...");
    const result = await setProtection(api, environment, false);
    if (options.json) {
      printJson({ projectId, environment: environment.name, isProtected: result.isProtected });
      return;
    }
    spinner?.succeed(`"${toTerminalText(environment.name)}" is no longer protected`);
  } catch (err) {
    await (options.json ? failWithJson(err) : fail(spinner, err));
  }
}

function toOverrideAction(
  project: Project,
  environment: Environment,
  folder: Folder | null,
  selection: {
    keys: string[];
    allKeys: boolean;
    durationMs: number;
    reason: string;
  },
) {
  return {
    kind: "access.override",
    projectId: project.id,
    projectName: project.name,
    environmentId: environment.id,
    environment: environment.name,
    folderId: folder?.id ?? null,
    folder: folder?.name ?? null,
    keys: [...selection.keys].sort(),
    allKeys: selection.allKeys,
    durationMs: selection.durationMs,
    reason: selection.reason,
  };
}

export function renderOverrideReview(
  action: ReturnType<typeof toOverrideAction>,
  to: ui.Printer = ui.out,
): void {
  to.kv([
    ["Project", toTerminalText(action.projectName)],
    ["Environment", toTerminalText(action.environment)],
    ["Folder", action.folder === null ? null : toTerminalText(action.folder)],
    ["Keys", selectionLabel(action)],
    ["Duration", formatDuration(action.durationMs)],
    ["Reason", toTerminalText(action.reason)],
  ]);
  to.blank();
  to.hint("Every project owner is notified and the override is written to the audit log.");
  to.blank();
}

export async function accessOverride(options: AccessOverrideOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    const given = givenLocation(options);
    const guard = await openGuard(options, "A break-glass override");
    const { keys, allKeys } = parseSelection(options);
    // The server's default, sent as a number so that it is the duration that was confirmed.
    const durationMs =
      checkOptions(() => parseOverrideDuration(options.duration)) ??
      DEFAULT_BREAK_GLASS_DURATION_MS;
    await requireSession();
    const projectId = await requireProjectId(options.project);

    const input = {
      projectId,
      environment: given.environment,
      folder: given.folder?.trim(),
      keys,
      allKeys,
      durationMs,
      reason: options.reason.trim(),
    };
    checkOptions(() => validateOverrideInput(input));

    const api = getApi();
    if (spinner) spinner.text = "Loading environment...";
    const project = await api.getProject(projectId);
    // The server takes a slug here too.
    const environment = await resolveEnvironment(api, projectId, options, { matchSlug: true });
    if (!environment.isProtected) {
      throw new AccessCommandError("This environment is not protected");
    }
    const folder = await resolveFolder(api, environment, options);
    // The stored names, so that the review shows what the server then finds.
    input.environment = environment.name;
    input.folder = folder?.name;
    checkOptions(() => validateOverrideInput(input));

    const action = toOverrideAction(project, environment, folder, input);
    const confirmed = await passGuard(guard, action, {
      spinner,
      render: () => renderOverrideReview(action),
      expected: action.environment,
      question: `Type ${toTerminalText(action.environment)} to record the override (anything else cancels)`,
    });
    if (!confirmed) return;

    spinner?.start("Recording break-glass override...");
    // With the IDs, the server refuses names that point somewhere else by now.
    const request = await submitOverride(accessApi(), {
      ...input,
      environmentId: environment.id,
      folderId: folder?.id,
    });
    trackEvent("cli_access_override", { key_count: keys.length, all_keys: allKeys });

    if (options.json) {
      printJson(toRequestJson(request));
      return;
    }

    spinner?.succeed("Break-glass override recorded");
    renderOverride(request);
  } catch (err) {
    await fail(spinner, err);
  }
}

function kindLabel(request: AccessRequestSummary): string | null {
  if (request.kind !== "protected_read") return null;
  return request.via === "break_glass" ? "break-glass override" : "protected environment";
}

function renderIncoming(request: IncomingAccessRequest, to: ui.Printer, now: number): void {
  const who = toTerminalText(request.requester.email ?? request.requester.id);
  to.kv([
    ["ID", toTerminalText(request.id)],
    ["Status", statusLabel(request, now)],
    ["Type", kindLabel(request)],
    ["From", request.requester.emailVerified ? who : `${who} (email not verified)`],
    ["Key", formatFingerprint(request.recipientKeyFingerprint, 4)],
    ["Project", toTerminalText(request.projectName)],
    ["Asked for", `${location(request)} ${ui.secondary("(as typed by the requester)")}`],
    ["Keys", selectionLabel(request)],
    ["Reason", request.reason ? toTerminalText(request.reason) : null],
    ["Filed", formatTime(request.createdAt)],
  ]);
}

function renderOwn(request: AccessRequestSummary, to: ui.Printer, now: number): void {
  to.kv([
    ["ID", toTerminalText(request.id)],
    ["Status", statusLabel(request, now)],
    ["Type", kindLabel(request)],
    ["Project", toTerminalText(request.projectId)],
    ["Source", location(request)],
    ["Keys", selectionLabel(request)],
    ["Filed", formatTime(request.createdAt)],
  ]);
}

/**
 * One block for each request, not a table: a table cuts wide cells in a narrow terminal, and the
 * ID is the only way to name a request, while the keys are what the owner is asked for.
 */
export function renderAccessList(
  incoming: IncomingAccessRequest[],
  own: AccessRequestSummary[],
  to: ui.Printer = ui.out,
  now = Date.now(),
): void {
  if (incoming.length > 0) {
    to.title("Requests to your projects");
    for (const request of incoming) {
      to.blank();
      renderIncoming(request, to, now);
    }
  }
  if (own.length > 0) {
    if (incoming.length > 0) to.blank();
    to.title("Your requests");
    for (const request of own) {
      to.blank();
      renderOwn(request, to, now);
    }
  }
}

export async function accessList(options: AccessListOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    await requireSession();
    if (spinner) spinner.text = "Fetching access requests...";
    const includeClosed = !!options.all;
    const api = accessApi();
    const listed = api.listMine(includeClosed);
    const [mine, incoming] = await Promise.all([
      listed,
      api
        .listForOwner({ projectId: options.project, includeClosed })
        .catch(async (err: unknown) => {
          const { code } = parseConvexError(err);
          if (options.project && code === "INSUFFICIENT_PERMISSION") return [];
          if (options.project && code === "PROJECT_NOT_FOUND") {
            // Someone outside the project who asked for its secrets knows it, also when all of
            // their requests are closed.
            const asked = [...(await listed), ...(includeClosed ? [] : await api.listMine(true))];
            if (asked.some((r) => r.projectId === options.project)) return [];
          }
          throw err;
        }),
    ]);
    const own = options.project ? mine.filter((r) => r.projectId === options.project) : mine;
    spinner?.stop();

    if (options.json) {
      printJson({
        incoming: incoming.map((request) => ({ ...request, ...locationIds(request) })),
        outgoing: own.map(toRequestJson),
      });
      return;
    }

    if (incoming.length === 0 && own.length === 0) {
      ui.out.note(`No ${includeClosed ? "" : "open "}access requests`);
      return;
    }
    renderAccessList(incoming, own);
  } catch (err) {
    await fail(spinner, err);
  }
}

/** What the approver checks. The source is the project's own, with the requester's text beside it. */
export function renderAccessReview(
  { review, recipientKeyFingerprint, durationMs }: VerifiedReview & { durationMs: number },
  to: ui.Printer = ui.out,
): void {
  const { request, source } = review;
  const name = request.requester.name ? `${toTerminalText(request.requester.name)} ` : "";
  const canonical = location({
    environment: source.environmentName ?? "",
    folder: source.folderName,
  });
  const typed = location(request);
  to.kv([
    ["Request", toTerminalText(request.id)],
    ["From", `${name}<${toTerminalText(request.requester.email ?? "")}>`],
    ["Key", formatFingerprint(recipientKeyFingerprint)],
    ["Project", toTerminalText(request.projectName)],
    ["Source", typed === canonical ? canonical : `${canonical} (requested as "${typed}")`],
    ["Keys", selectionLabel(request)],
    ["Duration", `${formatDuration(durationMs)} (until ${formatTime(Date.now() + durationMs)})`],
    ["Reason", request.reason ? toTerminalText(request.reason) : null],
  ]);
  to.blank();
  if (request.kind === "protected_read") {
    to.hint(
      "This grant lets the requester read this protected location until it expires or is revoked.",
    );
  } else {
    to.hint(
      "Check the key fingerprint with the requester over a channel you trust before approving.",
    );
    to.hint("They receive these values only, never the project key, until the grant expires.");
  }
  to.blank();
}

/** Ignores case and surrounding spaces. A cancelled or empty prompt is not a string or not equal. */
async function confirmByTyping(expected: string, message: string): Promise<boolean> {
  const answer = await p.text({ message });
  return typeof answer === "string" && answer.trim().toLowerCase() === expected.toLowerCase();
}

/** `--review` and `--desktop`: one JSON document on stdout, and never a prompt or a spinner. */
async function approveWithDesktop(id: string, options: AccessApproveOptions): Promise<void> {
  try {
    const mode = desktopMode(options);
    let ticket = "";
    if (mode === "desktop") {
      assertDesktopAllowed();
      ticket = await readTicket();
    }
    const durationMs = checkOptions(() => parseDuration(options.duration));
    await requireSession();

    if (mode === "review") {
      printJson({
        action: toApproveAction(await prepareApproval(sessionDeps(), id, durationMs)),
      });
      return;
    }

    let action!: ReturnType<typeof toApproveAction>;
    const outcome = await approveAccessRequest(sessionDeps(), id, {
      durationMs,
      async confirm(verified) {
        action = toApproveAction(verified);
        await requestDesktopConsent(action, ticket);
        return true;
      },
    });
    // A refusal throws in `confirm`, so this only narrows the type.
    if (!outcome.approved) throw new AccessCommandError("Nothing was approved.");
    trackEvent("cli_access_approved", {
      key_count: outcome.keyCount,
      duration_ms: outcome.expiresAt - Date.now(),
    });
    printJson({
      id: action.requestId,
      status: "approved",
      projectId: action.projectId,
      environment: action.environment,
      folder: action.folder,
      keys: action.keys,
      allKeys: action.allKeys,
      expiresAt: new Date(outcome.expiresAt).toISOString(),
    });
  } catch (err) {
    await failWithJson(err);
  }
}

export async function accessApprove(id: string, options: AccessApproveOptions): Promise<void> {
  if (options.json) return await approveWithDesktop(id, options);
  const spinner = ora("Checking authentication...").start();
  try {
    // --review, --desktop and --stdin are refused here, because each needs --json.
    desktopMode(options);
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
        renderAccessReview(verified);
        const email = verified.review.request.requester.email!;
        const confirmed = await confirmByTyping(
          email,
          `Type ${toTerminalText(email)} to approve (anything else cancels)`,
        );
        if (confirmed) spinner.start("Encrypting the selected values for the requester...");
        return confirmed;
      },
    });

    if (!outcome.approved) {
      ui.out.note("Cancelled. Nothing was approved.");
      return;
    }
    trackEvent("cli_access_approved", {
      key_count: outcome.keyCount,
      duration_ms: outcome.expiresAt - Date.now(),
    });
    spinner.succeed(
      outcome.keyCount === 0
        ? `Approved access until ${formatTime(outcome.expiresAt)}`
        : `Approved ${ui.plural(outcome.keyCount, "key")} until ${formatTime(outcome.expiresAt)}`,
    );
    ui.out.detail(`Revoke it early with \`relic access revoke ${id}\``);
  } catch (err) {
    await fail(spinner, err);
  }
}

export async function accessDeny(id: string, options: AccessDecisionOptions = {}): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    await requireSession();
    if (spinner) spinner.text = "Denying request...";
    const { status } = await accessApi().deny(id);
    trackEvent("cli_access_denied", {});
    if (options.json) {
      printJson({ id, status });
      return;
    }
    spinner?.succeed("Request denied");
  } catch (err) {
    await (options.json ? failWithJson(err) : fail(spinner, err));
  }
}

export async function accessRevoke(id: string, options: AccessDecisionOptions = {}): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();
  try {
    await requireSession();
    if (spinner) spinner.text = "Revoking...";
    const { status } = await accessApi().revoke(id);
    trackEvent("cli_access_revoked", { status });
    if (options.json) {
      printJson({ id, status });
      return;
    }
    const messages = {
      revoked: "Grant revoked. Values already read can't be recalled; rotate them if needed.",
      denied: "Request denied",
      cancelled: "Request withdrawn",
    };
    spinner?.succeed(messages[status]);
  } catch (err) {
    await (options.json ? failWithJson(err) : fail(spinner, err));
  }
}

export async function accessRun(
  id: string,
  command: string[],
  options: AccessRunOptions,
): Promise<void> {
  if (command.length === 0) {
    ui.err.fail("No command specified");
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
      spinner.fail(`Command not found: "${program}"`);
      return exitWithTelemetry(COMMAND_NOT_FOUND_EXIT_CODE);
    }

    const count = grant.keys.length;
    spinner.succeed(
      `Injected ${ui.plural(count, "granted secret")}, ${formatDuration(grant.expiresAt - Date.now())} left`,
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
  deny(id: string, options: AccessDecisionOptions): Promise<void>;
  revoke(id: string, options: AccessDecisionOptions): Promise<void>;
  run(id: string, command: string[], options: AccessRunOptions): Promise<void>;
  protect(options: AccessProtectOptions): Promise<void>;
  unprotect(options: AccessUnprotectOptions): Promise<void>;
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
    .option("-e, --environment <name>", "Environment name (required unless --environment-id)")
    .option("--environment-id <id>", "Environment ID, instead of the name")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option("--folder-id <id>", "Folder ID, instead of the name")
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
    .option("-e, --environment <name>", "Environment name (required unless --environment-id)")
    .option("--environment-id <id>", "Environment ID, instead of the name")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((options: AccessProtectOptions) => handlers.protect(options));

  access
    .command("unprotect")
    .description("Remove protection from an environment (owner only)")
    .option("-e, --environment <name>", "Environment name (required unless --environment-id)")
    .option("--environment-id <id>", "Environment ID, instead of the name")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Output machine-readable JSON")
    .action((options: AccessUnprotectOptions) => handlers.unprotect(options));

  access
    .command("override")
    .description("Record a break-glass override for a protected environment")
    .option("-e, --environment <name>", "Environment name (required unless --environment-id)")
    .option("--environment-id <id>", "Environment ID, instead of the name")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option("--folder-id <id>", "Folder ID, instead of the name")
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
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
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
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Print the result as JSON")
    .action((id: string, options: AccessApproveOptions) => handlers.approve(id, options));

  access
    .command("deny")
    .description("Deny a pending request (owner, or an eligible project member)")
    .argument("<id>", "Access request ID")
    .option("--json", "Output machine-readable JSON")
    .action((id: string, options: AccessDecisionOptions) => handlers.deny(id, options));

  access
    .command("revoke")
    .description("Revoke a grant (owner) or withdraw your own request")
    .argument("<id>", "Access request ID")
    .option("--json", "Output machine-readable JSON")
    .action((id: string, options: AccessDecisionOptions) => handlers.revoke(id, options));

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
