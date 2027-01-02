import * as p from "@clack/prompts";
import {
  api,
  type Id,
  isEmailAddress,
  UNKNOWN_MEMBER_MESSAGE,
  unknownRecipientMessage,
} from "@repo/backend";
import {
  buildRotationPayload,
  type RotationInput,
  type RotationPayload,
  wrapProjectKeyFor,
} from "@repo/crypto";
import { trackEvent } from "@repo/logger";
import { emailLookupForms } from "@repo/tui/utils/email";
import { ConvexError } from "convex/values";
import type { Command } from "commander";
import { fingerprintPublicKey, formatFingerprint, toTerminalText } from "../lib/access-request";
import { getApi, type FullUser, type Project, type ServiceAccount } from "../lib/api";
import {
  convexErrorData,
  hasActiveSession,
  isAuthError,
  NO_KEYS_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { getProjectKey } from "../lib/crypto";
import {
  assertDesktopAllowed,
  DesktopConsentError,
  type DesktopFlags,
  guardedMode,
  needsTerminalMessage,
  readTicket,
  requestDesktopConsent,
} from "../lib/desktop-consent";
import { type Failure, toJsonFailure } from "../lib/failure";
import { type JsonErrorCode, type JsonErrorDetails, printJson, printJsonError } from "../lib/json";
import ora, { type Ora } from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { isCiEnvironment } from "./run";

const ADD_WHAT = "Adding a collaborator";
const ALREADY_MEMBER_MESSAGE = "This person already has access to this project.";
const OWN_ACCOUNT_MESSAGE = "You already have access to this project.";
const MAX_ROTATION_ATTEMPTS = 3;

export type MemberRole = "viewer" | "editor" | "admin";

export interface MemberRecord {
  id: string;
  email: string;
  name: string;
  publicKey: string | null;
  sharedAt: number;
  role?: MemberRole;
}

export type ShareRole = Exclude<MemberRole, "admin">;

export interface ShareLimits {
  hasPro: boolean;
  freeShareLimit: number;
  purchasedSharesCount: number;
  totalSharesCount: number;
  unusedShares: number;
}

export type ShareProjectResult =
  | { success: true; shareId: string }
  | { success: false; requiresProPlan: true; checkoutUrl: string | null; message: string }
  | { success: false; requiresConfirmation: true; freeLimit: number; message: string }
  | { success: false; message: string }
  | { status: "success"; shareId?: string; message?: string }
  | { status: "requiresProPlan"; checkoutUrl: string | null; message?: string }
  | { status: "requiresConfirmation"; freeLimit?: number; message?: string };

export interface AllowedLookup {
  email: string;
  allowedAt: number;
}

export interface MemberApi {
  listMembers(projectId: string): Promise<MemberRecord[]>;
  getShareLimits(projectId: string): Promise<ShareLimits>;
  getProPlan(): Promise<{ url: string; hasPro: boolean }>;
  getUserPublicKeyByEmail(email: string): Promise<{ publicKey: string } | null>;
  getFullUser(): Promise<FullUser>;
  getProject(projectId: string): Promise<Project>;
  shareProject(args: {
    projectId: string;
    userEmail: string;
    encryptedProjectKey: string;
    confirmPayment: boolean;
    role?: ShareRole;
  }): Promise<ShareProjectResult>;
  setShareRole(args: { shareId: string; role: ShareRole }): Promise<void>;
  revokeShare(shareId: string): Promise<void>;
  revokeShareWithRotation(args: { shareId: string } & RotationPayload): Promise<void>;
  completePendingKeyRotation(args: { pendingRotationId: string } & RotationPayload): Promise<void>;
  listServiceAccounts(projectId: string): Promise<ServiceAccount[]>;
  getAllSecretsForProject(projectId: string): Promise<RotationInput["secrets"]>;
  getAllSecretHistoryForProject(projectId: string): Promise<NonNullable<RotationInput["history"]>>;
  allowKeyLookup(email: string): Promise<{ email: string; hasKeys: boolean }>;
  disallowKeyLookup(email: string): Promise<{ removed: boolean }>;
  listAllowedKeyLookups(): Promise<AllowedLookup[]>;
}

export interface MemberDeps {
  api: MemberApi;
  hasSession(): Promise<boolean>;
  resolveProjectId(project?: string): Promise<string | null>;
  unlockProjectKey(
    encryptedProjectKey: string,
    encryptedPrivateKey: string,
    salt: string,
    publicKey?: string,
  ): Promise<CryptoKey>;
  wrapProjectKeyFor(projectKey: CryptoKey, publicKey: string): Promise<string>;
  buildRotationPayload(input: RotationInput): Promise<RotationPayload>;
  confirm(message: string): Promise<boolean>;
  /** What the person typed, or null when they cancelled. */
  askText(message: string): Promise<string | null>;
  isInteractive(): boolean;
  isCi(): boolean;
  assertDesktopAllowed(): void;
  readTicket(): Promise<string>;
  requestConsent: typeof requestDesktopConsent;
  sleep(ms: number): Promise<void>;
  exit(code: number): Promise<never>;
}

export class MemberCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
    readonly details: JsonErrorDetails = {},
  ) {
    super(message);
    this.name = "MemberCommandError";
  }
}

function toRotationArgs(payload: RotationPayload) {
  return {
    newEncryptedProjectKey: payload.newEncryptedProjectKey,
    wrappedForOwnerId: payload.wrappedForOwnerId,
    rewrappedShares: payload.rewrappedShares.map((share) => ({
      shareId: share.shareId as Id<"projectShare">,
      newEncryptedProjectKey: share.newEncryptedProjectKey,
    })),
    reEncryptedSecrets: payload.reEncryptedSecrets.map((secret) => ({
      secretId: secret.secretId as Id<"secret">,
      newEncryptedValue: secret.newEncryptedValue,
    })),
    rewrappedServiceAccounts: payload.rewrappedServiceAccounts.map((account) => ({
      serviceAccountId: account.serviceAccountId as Id<"serviceAccount">,
      newEncryptedProjectKey: account.newEncryptedProjectKey,
    })),
    reEncryptedHistory: payload.reEncryptedHistory.map((entry) => ({
      historyId: entry.historyId as Id<"secretHistory">,
      newEncryptedValue: entry.newEncryptedValue,
    })),
  };
}

export function createMemberApi(): MemberApi {
  const client = () => getApi();
  return {
    async listMembers(projectId) {
      const result = await client().withClient((convex) =>
        convex.query(api.projectShare.listActiveProjectSharesByProject, {
          projectId: projectId as Id<"project">,
        }),
      );
      return result.shares.map((share) => ({
        id: String(share.id),
        email: share.userEmail,
        name: share.userName,
        publicKey: share.userPublicKey,
        sharedAt: share.sharedAt,
        // The owner has no share, so only the other roles can appear here.
        role: share.role as MemberRole,
      }));
    },
    async getShareLimits(projectId) {
      return await client().withClient((convex) =>
        convex.action(api.projectShare.getShareLimits, {
          projectId: projectId as Id<"project">,
        }),
      );
    },
    async getProPlan() {
      const result = await client().withClient((convex) => convex.action(api.user.getProPlan, {}));
      return { url: result.checkoutLink ?? "", hasPro: result.hasPro };
    },
    async getUserPublicKeyByEmail(email) {
      return await client().withClient((convex) =>
        convex.query(api.user.getUserPublicKeyByEmail, { email }),
      );
    },
    getFullUser: () => client().getFullUser(),
    getProject: (projectId) => client().getProject(projectId),
    async shareProject(args) {
      const result: unknown = await client().withClient((convex) =>
        convex.action(api.projectShare.shareProject, {
          projectId: args.projectId as Id<"project">,
          userEmail: args.userEmail,
          encryptedProjectKey: args.encryptedProjectKey,
          confirmPayment: args.confirmPayment,
          role: args.role,
        }),
      );
      return result as ShareProjectResult;
    },
    async setShareRole(args) {
      await client().withClient((convex) =>
        convex.mutation(api.projectShare.setShareRole, {
          shareId: args.shareId as Id<"projectShare">,
          role: args.role,
        }),
      );
    },
    async revokeShare(shareId) {
      await client().withClient((convex) =>
        convex.action(api.projectShare.revokeShare, {
          shareId: shareId as Id<"projectShare">,
        }),
      );
    },
    async revokeShareWithRotation(args) {
      await client().withClient((convex) =>
        convex.action(api.projectShare.revokeShareWithRotation, {
          shareId: args.shareId as Id<"projectShare">,
          ...toRotationArgs(args),
        }),
      );
    },
    async completePendingKeyRotation(args) {
      await client().withClient((convex) =>
        convex.action(api.projectShare.completePendingKeyRotation, {
          pendingRotationId: args.pendingRotationId as Id<"pendingKeyRotation">,
          ...toRotationArgs(args),
        }),
      );
    },
    listServiceAccounts: (projectId) => client().listServiceAccounts(projectId),
    async getAllSecretsForProject(projectId) {
      const result = await client().withClient((convex) =>
        convex.query(api.secret.getAllSecretsForProject, {
          projectId: projectId as Id<"project">,
        }),
      );
      return result.map((secret) => ({
        id: String(secret.id),
        key: secret.key,
        environmentId: String(secret.environmentId),
        folderId: secret.folderId,
        encryptedValue: secret.encryptedValue,
      }));
    },
    async getAllSecretHistoryForProject(projectId) {
      const entries: NonNullable<RotationInput["history"]> = [];
      let cursor: string | null = null;
      let isDone = false;
      while (!isDone) {
        const result = await client().withClient((convex) =>
          convex.query(api.secretHistory.getSecretHistoryForRotation, {
            projectId: projectId as Id<"project">,
            paginationOpts: { numItems: 500, cursor },
          }),
        );
        for (const entry of result.page) {
          entries.push({
            id: String(entry.id),
            key: entry.key,
            environmentId: entry.environmentId,
            folderId: entry.folderId,
            encryptedValue: entry.encryptedValue,
          });
        }
        cursor = result.continueCursor;
        isDone = result.isDone;
      }
      return entries;
    },
    async allowKeyLookup(email) {
      return await client().withClient((convex) =>
        convex.mutation(api.user.allowKeyLookup, { email }),
      );
    },
    async disallowKeyLookup(email) {
      return await client().withClient((convex) =>
        convex.mutation(api.user.disallowKeyLookup, { email }),
      );
    },
    async listAllowedKeyLookups() {
      return await client().withClient((convex) =>
        convex.query(api.user.listAllowedKeyLookups, {}),
      );
    },
  };
}

export const defaultMemberDeps: MemberDeps = {
  api: createMemberApi(),
  hasSession: hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  unlockProjectKey: (encryptedProjectKey, encryptedPrivateKey, salt, publicKey) =>
    getProjectKey(encryptedProjectKey, { encryptedPrivateKey, salt, publicKey }),
  wrapProjectKeyFor,
  buildRotationPayload,
  confirm: async (message) => {
    const answer = await p.confirm({ message, initialValue: false });
    return !p.isCancel(answer) && answer === true;
  },
  askText: async (message) => {
    const answer = await p.text({ message });
    return p.isCancel(answer) ? null : answer;
  },
  isInteractive: () => !!process.stdin.isTTY && !!process.stdout.isTTY,
  isCi: isCiEnvironment,
  assertDesktopAllowed: () => assertDesktopAllowed(),
  readTicket: () => readTicket(),
  requestConsent: requestDesktopConsent,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  exit: exitWithTelemetry,
};

export interface MemberListOptions {
  project?: string;
  json?: boolean;
}

export interface MemberAddOptions extends DesktopFlags {
  project?: string;
  role?: string;
  yes?: boolean;
}

export interface MemberRoleOptions {
  project?: string;
  json?: boolean;
}

export interface MemberRemoveOptions {
  project?: string;
  yes?: boolean;
  rotate?: boolean;
  json?: boolean;
}

export interface MemberAllowOptions {
  json?: boolean;
}

export function resolveMember(
  members: MemberRecord[],
  identifier: string,
): MemberRecord | undefined {
  const trimmed = identifier.trim();
  if (!trimmed) return undefined;
  const byId = members.find((member) => member.id === trimmed);
  if (byId) return byId;
  const email = trimmed.toLowerCase();
  return members.find((member) => member.email.toLowerCase() === email);
}

export function buildMemberListJson(projectId: string, members: MemberRecord[]) {
  return {
    projectId,
    members: members.map((member) => ({
      id: member.id,
      email: member.email,
      name: member.name,
      role: member.role ?? "viewer",
      sharedAt: new Date(member.sharedAt).toISOString(),
    })),
  };
}

export function renderMemberList(members: MemberRecord[], to: ui.Printer = ui.out): void {
  if (members.length === 0) {
    to.note("No collaborators in this project");
    return;
  }
  to.table(
    [
      { header: "EMAIL" },
      { header: "NAME", style: ui.secondary },
      { header: "ROLE" },
      { header: "SHARE ID", style: ui.secondary },
      { header: "SHARED", style: ui.secondary },
    ],
    members.map((member) => [
      member.email,
      member.name,
      member.role ?? "viewer",
      member.id,
      new Date(member.sharedAt).toISOString().slice(0, 10),
    ]),
  );
}

function toMemberFailure(err: unknown): Failure {
  if (err instanceof MemberCommandError) {
    return { code: err.code, message: err.message, ...err.details };
  }
  if (err instanceof DesktopConsentError) return { code: err.code, message: err.message };
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  const parsed = parseConvexError(err);
  // Too many requests have the same code, but come with a wait and without a maximum.
  const limit = convexErrorData(err)?.limit;
  if (parsed.code === "RATE_LIMIT_EXCEEDED" && typeof limit === "number") {
    return { code: "limit_reached", message: parsed.message, limit };
  }
  const code: JsonErrorCode =
    parsed.code === "PROJECT_NOT_FOUND"
      ? "project_not_found"
      : parsed.code === "SHARE_NOT_FOUND"
        ? "item_not_found"
        : parsed.code === "INVALID_ARGUMENTS"
          ? "invalid_option"
          : "failed";
  return { code, message: parsed.message };
}

async function fail(
  spinner: Ora | null,
  json: boolean,
  err: unknown,
  deps: MemberDeps,
): Promise<never> {
  const failure = toMemberFailure(err);
  if (json) {
    printJsonError(toJsonFailure(err, failure));
  } else if (failure.message.startsWith("Cancelled")) spinner?.info(failure.message);
  else spinner?.fail(failure.message);
  return await deps.exit(1);
}

async function requireSession(deps: MemberDeps): Promise<void> {
  if (!(await deps.hasSession())) {
    throw new MemberCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
}

async function requireProjectId(deps: MemberDeps, project?: string): Promise<string> {
  const projectId = await deps.resolveProjectId(project);
  if (!projectId) throw new MemberCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

type AddOutcome =
  | { kind: "success"; shareId: string }
  | { kind: "requiresProPlan"; message: string; checkoutUrl: string | null }
  | { kind: "requiresConfirmation"; message: string; freeLimit: number }
  | { kind: "failed"; message: string };

function normalizeShareResult(result: ShareProjectResult): AddOutcome {
  if ("status" in result) {
    if (result.status === "success") {
      return { kind: "success", shareId: result.shareId ?? "" };
    }
    if (result.status === "requiresConfirmation") {
      return {
        kind: "requiresConfirmation",
        message: result.message ?? "Confirmation required to add this collaborator.",
        freeLimit: result.freeLimit ?? 0,
      };
    }
    return {
      kind: "requiresProPlan",
      message: result.message ?? "Pro plan required to add collaborators.",
      checkoutUrl: result.checkoutUrl,
    };
  }
  if (result.success) return { kind: "success", shareId: result.shareId };
  if ("requiresConfirmation" in result) {
    return {
      kind: "requiresConfirmation",
      message: result.message,
      freeLimit: result.freeLimit,
    };
  }
  if ("requiresProPlan" in result) {
    return {
      kind: "requiresProPlan",
      message: result.message,
      checkoutUrl: result.checkoutUrl,
    };
  }
  return { kind: "failed", message: result.message };
}

/** The server checks the person again, because the answer can change after the review. */
function toShareError(err: unknown): unknown {
  const { code, message } = parseConvexError(err);
  if (code === "USER_NOT_FOUND") return new MemberCommandError(message, "user_not_found");
  if (code === "RESOURCE_ALREADY_EXISTS") {
    return new MemberCommandError(ALREADY_MEMBER_MESSAGE, "already_member");
  }
  return err;
}

async function shareProject(
  deps: MemberDeps,
  args: Parameters<MemberApi["shareProject"]>[0],
): Promise<AddOutcome> {
  try {
    return normalizeShareResult(await deps.api.shareProject(args));
  } catch (err) {
    throw toShareError(err);
  }
}

export async function withTransientRetry(
  fn: () => Promise<void>,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fn();
      return;
    } catch (error) {
      if (error instanceof ConvexError || attempt >= MAX_ROTATION_ATTEMPTS) throw error;
      await sleep(1000 * 2 ** (attempt - 1));
    }
  }
}

function parseShareRole(value: string): ShareRole {
  const role = value.trim().toLowerCase();
  if (role === "viewer" || role === "editor") return role;
  throw new MemberCommandError(`Invalid role "${value}". Use viewer or editor.`, "invalid_option");
}

/** Re-encrypts a project on this device, for everyone who keeps access. */
export async function prepareRotation(
  deps: Pick<MemberDeps, "api" | "unlockProjectKey" | "buildRotationPayload">,
  args: { projectId: string; members: MemberRecord[]; revokedShareId: string },
): Promise<RotationPayload> {
  const { projectId, members, revokedShareId } = args;
  const [user, project, serviceAccounts, secrets, history] = await Promise.all([
    deps.api.getFullUser(),
    deps.api.getProject(projectId),
    deps.api.listServiceAccounts(projectId),
    deps.api.getAllSecretsForProject(projectId),
    deps.api.getAllSecretHistoryForProject(projectId),
  ]);
  if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) {
    throw new MemberCommandError(NO_KEYS_MESSAGE);
  }
  // An organization admin wraps the new key for the project's owner, not for themselves.
  const isOwner = project.ownerId === user.id;
  const ownerPublicKey = isOwner ? user.publicKey : project.ownerPublicKey;
  if (!ownerPublicKey) {
    throw new MemberCommandError("The project owner has no encryption key. Contact support.");
  }
  const currentProjectKey = await deps.unlockProjectKey(
    project.encryptedProjectKey,
    user.encryptedPrivateKey,
    user.salt,
    user.publicKey,
  );
  return await deps.buildRotationPayload({
    revokedShareId,
    currentProjectKey,
    ownerPublicKey,
    ...(isOwner ? {} : { ownerId: project.ownerId }),
    shares: members,
    serviceAccounts,
    secrets,
    history,
  });
}

export async function memberList(
  options: MemberListOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    spinner.text = "Loading collaborators...";
    const members = await deps.api.listMembers(projectId);
    spinner.stop();
    trackEvent("cli_command_executed", {
      command: "member",
      action: "list",
      count: members.length,
      json,
    });
    if (json) {
      printJson(buildMemberListJson(projectId, members));
    } else {
      renderMemberList(members);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

/** The key of the account with this email, under the form of the email that found it. */
async function findAccount(
  api: Pick<MemberApi, "getUserPublicKeyByEmail">,
  email: string,
): Promise<{ email: string; publicKey: string } | null> {
  for (const form of emailLookupForms(email)) {
    const found = await api.getUserPublicKeyByEmail(form);
    if (found) return { email: form, publicKey: found.publicKey };
  }
  return null;
}

/** What the person approves. The review and the consent message both carry exactly this. */
function memberAddAction(
  project: Pick<Project, "id" | "name" | "organizationId" | "organizationAccess">,
  email: string,
  role: ShareRole,
  recipientKeyFingerprint: string,
) {
  return {
    kind: "member.add",
    projectId: project.id,
    projectName: project.name,
    email,
    role,
    // What every member of the organization has in this project, whatever the role above says.
    organizationAccess: project.organizationId ? (project.organizationAccess ?? "none") : null,
    recipientKeyFingerprint,
  };
}

export function renderMemberAddReview(
  action: ReturnType<typeof memberAddAction>,
  to: ui.Printer = ui.out,
): void {
  to.kv([
    ["Project", toTerminalText(action.projectName)],
    ["Email", toTerminalText(action.email)],
    ["Role", action.role],
    // Every member of the organization has at least this, so the role above can mean less.
    [
      "Organization access",
      action.organizationAccess === "none" ? null : action.organizationAccess,
    ],
    ["Fingerprint", formatFingerprint(action.recipientKeyFingerprint)],
  ]);
  to.hint("Verify this fingerprint with the recipient using `relic env shares`");
  to.blank();
}

export async function memberAdd(
  email: string,
  options: MemberAddOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const mode = guardedMode(options, ADD_WHAT);
    let ticket = "";
    if (mode === "desktop") {
      deps.assertDesktopAllowed();
      ticket = await deps.readTicket();
    }
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const typedEmail = email.trim();
    if (!typedEmail) throw new MemberCommandError("Email is required.", "invalid_option");
    const role = options.role === undefined ? undefined : parseShareRole(options.role);
    if (mode === "terminal" && (!deps.isInteractive() || deps.isCi())) {
      throw new MemberCommandError(needsTerminalMessage(ADD_WHAT));
    }

    spinner.text = "Checking collaborator limits...";
    const limits = await deps.api.getShareLimits(projectId);
    if (!limits.hasPro) {
      const plan = await deps.api.getProPlan();
      if (!plan.hasPro) {
        throw new MemberCommandError(
          plan.url
            ? `Pro plan required to add collaborators. Upgrade at ${plan.url}`
            : "Pro plan required to add collaborators.",
          "plan_required",
          plan.url ? { upgradeUrl: plan.url } : {},
        );
      }
    }

    spinner.text = "Looking up collaborator...";
    const [members, user, project, collaborator] = await Promise.all([
      deps.api.listMembers(projectId),
      deps.api.getFullUser(),
      deps.api.getProject(projectId),
      findAccount(deps.api, typedEmail),
    ]);
    if (members.some((member) => member.email.toLowerCase() === typedEmail.toLowerCase())) {
      throw new MemberCommandError(ALREADY_MEMBER_MESSAGE, "already_member");
    }
    // The server refuses the account that asks only at the end, after a person has confirmed.
    if (
      user.email.toLowerCase() === typedEmail.toLowerCase() ||
      (collaborator && user.publicKey === collaborator.publicKey)
    ) {
      throw new MemberCommandError(OWN_ACCOUNT_MESSAGE, "already_member");
    }
    if (!collaborator) {
      // The server's one answer for an email that finds nobody, in the words it uses itself.
      throw new MemberCommandError(
        project.organizationId
          ? UNKNOWN_MEMBER_MESSAGE
          : unknownRecipientMessage(toTerminalText(user.email)),
        "user_not_found",
      );
    }

    // From here on the email is the account's, so the review shows who gets the key.
    const { email: userEmail, publicKey } = collaborator;
    const fingerprint = await fingerprintPublicKey(publicKey);

    if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) {
      throw new MemberCommandError(NO_KEYS_MESSAGE);
    }
    // The owner is not in the list of members. Only an organization admin can get here for them.
    if (project.ownerId !== user.id && project.ownerPublicKey === publicKey) {
      throw new MemberCommandError(ALREADY_MEMBER_MESSAGE, "already_member");
    }

    const action = memberAddAction(project, userEmail, role ?? "viewer", fingerprint);
    if (mode === "review") {
      printJson({ action });
      return;
    }
    if (mode === "desktop") {
      await deps.requestConsent(action, ticket);
    } else {
      spinner.stop();
      renderMemberAddReview(action);
      const answer = await deps.askText(
        `Type ${toTerminalText(userEmail)} to add them (anything else cancels)`,
      );
      if (answer?.trim().toLowerCase() !== userEmail.toLowerCase()) {
        ui.out.note("Cancelled. Nothing was added.");
        return;
      }
      spinner.start("Loading project key...");
    }

    const projectKey = await deps.unlockProjectKey(
      project.encryptedProjectKey,
      user.encryptedPrivateKey,
      user.salt,
      user.publicKey,
    );
    const encryptedProjectKey = await deps.wrapProjectKeyFor(projectKey, publicKey);

    spinner.text = "Adding collaborator...";
    let outcome = await shareProject(deps, {
      projectId,
      userEmail,
      encryptedProjectKey,
      confirmPayment: false,
      ...(role === undefined ? {} : { role }),
    });

    let confirmedPayment = false;
    if (outcome.kind === "requiresConfirmation") {
      if (!options.yes) {
        if (json) {
          throw new MemberCommandError(
            `${outcome.message} Re-run with --yes to confirm.`,
            "invalid_option",
            { confirmation: "payment", confirmationMessage: outcome.message },
          );
        }
        spinner.stop();
        const confirmed = await deps.confirm(`${outcome.message} Add ${userEmail}?`);
        if (!confirmed) throw new MemberCommandError("Cancelled. Nothing was added.");
        spinner.start("Adding collaborator...");
      }
      confirmedPayment = true;
      outcome = await shareProject(deps, {
        projectId,
        userEmail,
        encryptedProjectKey,
        confirmPayment: true,
        ...(role === undefined ? {} : { role }),
      });
    }

    if (outcome.kind === "requiresProPlan") {
      throw new MemberCommandError(
        outcome.checkoutUrl
          ? `${outcome.message} Upgrade at ${outcome.checkoutUrl}`
          : outcome.message,
        "plan_required",
        outcome.checkoutUrl ? { upgradeUrl: outcome.checkoutUrl } : {},
      );
    }
    if (outcome.kind === "requiresConfirmation") {
      throw new MemberCommandError(`${outcome.message} Re-run with --yes to confirm.`);
    }
    if (outcome.kind === "failed") {
      throw new MemberCommandError(outcome.message || "Failed to add collaborator.");
    }

    trackEvent("cli_command_executed", {
      command: "member",
      action: "add",
      json,
      confirmed_payment: confirmedPayment,
    });
    if (json) {
      spinner.stop();
      printJson({
        status: "added",
        projectId,
        email: userEmail,
        shareId: outcome.shareId,
        role: role ?? "viewer",
      });
    } else {
      spinner.succeed(
        `Added ${userEmail} as ${role === "editor" ? "an editor" : "a collaborator"}`,
      );
      if (outcome.shareId) ui.out.detail(`Share ID: ${outcome.shareId}`);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

export async function memberRole(
  identifier: string,
  roleValue: string,
  options: MemberRoleOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const role = parseShareRole(roleValue);
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    spinner.text = "Loading collaborators...";
    const target = resolveMember(await deps.api.listMembers(projectId), identifier);
    if (!target) {
      throw new MemberCommandError(
        `Collaborator "${identifier}" not found in this project.`,
        "item_not_found",
      );
    }
    if (target.role === "admin") {
      throw new MemberCommandError(
        `${target.email} is an organization admin and can already manage this project.`,
        "invalid_option",
      );
    }

    spinner.text = "Changing role...";
    await deps.api.setShareRole({ shareId: target.id, role });
    trackEvent("cli_command_executed", { command: "member", action: "role", json });
    if (json) {
      spinner.stop();
      printJson({
        status: "updated",
        projectId,
        member: { id: target.id, email: target.email, role },
      });
    } else {
      spinner.succeed(`${target.email} is now ${role === "editor" ? "an" : "a"} ${role}`);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

export async function memberRemove(
  identifier: string,
  options: MemberRemoveOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    spinner.text = "Loading collaborators...";
    const members = await deps.api.listMembers(projectId);
    const target = resolveMember(members, identifier);
    if (!target) {
      throw new MemberCommandError(
        `Collaborator "${identifier}" not found in this project.`,
        "item_not_found",
      );
    }

    const rotate = options.rotate !== false;
    if (!options.yes) {
      if (json || !deps.isInteractive()) {
        throw new MemberCommandError(
          "Confirmation required. Re-run with --yes to remove this collaborator.",
          "invalid_option",
        );
      }
      spinner.stop();
      const confirmed = await deps.confirm(
        rotate
          ? `Remove ${target.email} and rotate the project key? This re-encrypts all secrets and cannot be undone.`
          : `Remove ${target.email}? They keep the project key they already received.`,
      );
      if (!confirmed) throw new MemberCommandError("Cancelled. Nothing was removed.");
      spinner.start("Removing collaborator...");
    }

    if (!rotate) {
      await deps.api.revokeShare(target.id);
      trackEvent("cli_command_executed", {
        command: "member",
        action: "remove",
        json,
        rotated: false,
      });
      if (json) {
        spinner.stop();
        printJson({
          status: "removed",
          projectId,
          member: { id: target.id, email: target.email },
          rotated: false,
        });
      } else {
        spinner.succeed(`Removed ${target.email}`);
        ui.out.warn(
          "The project key was not rotated. Run a removal without --no-rotate to rotate it.",
        );
      }
      return;
    }

    spinner.text = "Rotating project key...";
    const payload = await prepareRotation(deps, { projectId, members, revokedShareId: target.id });
    await withTransientRetry(
      () => deps.api.revokeShareWithRotation({ shareId: target.id, ...payload }),
      deps.sleep,
    );

    trackEvent("cli_command_executed", {
      command: "member",
      action: "remove",
      json,
      rotated: true,
    });
    if (json) {
      spinner.stop();
      printJson({
        status: "removed",
        projectId,
        member: { id: target.id, email: target.email },
        rotated: true,
      });
    } else {
      spinner.succeed(`Removed ${target.email} and rotated the project key`);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

/** The email in the form that the server stores. */
function parseEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (isEmailAddress(email)) return email;
  throw new MemberCommandError("Enter a valid email address.", "invalid_option");
}

export async function memberAllow(
  value: string,
  options: MemberAllowOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const typedEmail = parseEmail(value);
    await requireSession(deps);
    spinner.text = "Allowing...";
    const { email, hasKeys } = await deps.api.allowKeyLookup(typedEmail);
    trackEvent("cli_command_executed", { command: "member", action: "allow", json });
    if (json) {
      spinner.stop();
      printJson({ status: "allowed", email, hasKeys });
    } else {
      spinner.succeed(`${toTerminalText(email)} can now share with you`);
      // The other side can't be told that the keys are what is missing, so this side is.
      if (!hasKeys) ui.out.warn(NO_KEYS_MESSAGE);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

export function renderAllowedLookups(allowed: AllowedLookup[], to: ui.Printer = ui.out): void {
  if (allowed.length === 0) {
    to.note("Nobody is allowed to find you by email");
    return;
  }
  to.table(
    [{ header: "EMAIL" }, { header: "SINCE", style: ui.secondary }],
    allowed.map(({ email, allowedAt }) => [
      toTerminalText(email),
      new Date(allowedAt).toISOString().slice(0, 10),
    ]),
  );
}

export async function memberAllowed(
  options: MemberAllowOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    await requireSession(deps);
    spinner.text = "Loading allowed emails...";
    const allowed = await deps.api.listAllowedKeyLookups();
    spinner.stop();
    trackEvent("cli_command_executed", {
      command: "member",
      action: "allowed",
      count: allowed.length,
      json,
    });
    if (json) {
      printJson({
        allowed: allowed.map(({ email, allowedAt }) => ({
          email,
          allowedAt: new Date(allowedAt).toISOString(),
        })),
      });
    } else {
      renderAllowedLookups(allowed);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

export async function memberDisallow(
  value: string,
  options: MemberAllowOptions,
  deps: MemberDeps = defaultMemberDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const email = parseEmail(value);
    await requireSession(deps);
    spinner.text = "Removing...";
    const { removed } = await deps.api.disallowKeyLookup(email);
    if (!removed) {
      throw new MemberCommandError(
        `${toTerminalText(email)} is not in your list. Check \`relic member allowed\`.`,
        "item_not_found",
      );
    }
    trackEvent("cli_command_executed", { command: "member", action: "disallow", json });
    if (json) {
      spinner.stop();
      printJson({ status: "removed", email });
    } else {
      spinner.succeed(`${toTerminalText(email)} can no longer find you by email`);
    }
  } catch (err) {
    await fail(spinner, json, err, deps);
  }
}

export interface MemberHandlers {
  list(options: MemberListOptions): Promise<void>;
  add(email: string, options: MemberAddOptions): Promise<void>;
  role(identifier: string, role: string, options: MemberRoleOptions): Promise<void>;
  remove(identifier: string, options: MemberRemoveOptions): Promise<void>;
  allow(email: string, options: MemberAllowOptions): Promise<void>;
  allowed(options: MemberAllowOptions): Promise<void>;
  disallow(email: string, options: MemberAllowOptions): Promise<void>;
}

const defaultHandlers: MemberHandlers = {
  list: memberList,
  add: memberAdd,
  role: memberRole,
  remove: memberRemove,
  allow: memberAllow,
  allowed: memberAllowed,
  disallow: memberDisallow,
};

const MEMBER_HELP = `
Collaborators can read a project's secrets with their own Relic account. In a
project that belongs to an organization, editors can change them too. Adding a
member wraps the project key with their public key, after you check its fingerprint
and type their email. Removing one revokes their share and, by default, rotates the
project key exactly like the TUI: every secret, remaining collaborator key, active
service account, and history entry is re-encrypted on this device before the change
is sent.

Someone outside your organizations and projects can't find your account by email.
Run allow with their email before they add you to a project or share an environment
with you.

Examples:
  $ relic member list --json
  $ relic member add alice@example.com
  $ relic member add alice@example.com --yes
  $ relic member add alice@example.com --role editor
  $ relic member role alice@example.com viewer
  $ relic member remove alice@example.com --yes
  $ relic member remove share_123 --yes --no-rotate
  $ relic member allow alice@example.com
  $ relic member allowed --json
  $ relic member disallow alice@example.com`;

export function registerMemberCommands(
  program: Command,
  handlers: MemberHandlers = defaultHandlers,
): void {
  const member = program
    .command("member")
    .description("Manage project collaborators")
    .addHelpText("after", MEMBER_HELP);

  member
    .command("list")
    .description("List collaborators for a project")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((options: MemberListOptions) => handlers.list(options));

  member
    .command("add")
    .description("Add a collaborator by email, wrapping the project key for their public key")
    .argument("<email>", "Collaborator email address")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--role <role>", "viewer or editor (organization projects only, default: viewer)")
    .option("-y, --yes", "Confirm adding a collaborator beyond the included share limit")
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
    .action((email: string, options: MemberAddOptions) => handlers.add(email, options));

  member
    .command("role")
    .description("Change what a collaborator can do in an organization's project")
    .argument("<member>", "Collaborator email address or share ID from `relic member list`")
    .argument("<role>", "viewer or editor")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((identifier: string, role: string, options: MemberRoleOptions) =>
      handlers.role(identifier, role, options),
    );

  member
    .command("remove")
    .description("Remove a collaborator by email or share ID, rotating the project key by default")
    .argument("<member>", "Collaborator email address or share ID from `relic member list`")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-y, --yes", "Skip the confirmation prompt (required in non-interactive shells)")
    .option("--no-rotate", "Revoke the share without rotating the project key")
    .option("--json", "Output machine-readable JSON")
    .action((identifier: string, options: MemberRemoveOptions) =>
      handlers.remove(identifier, options),
    );

  member
    .command("allow")
    .description("Let the account with this email find you and share with you")
    .argument("<email>", "Email address of the person who wants to share with you")
    .option("--json", "Output machine-readable JSON")
    .action((email: string, options: MemberAllowOptions) => handlers.allow(email, options));

  member
    .command("allowed")
    .description("List the emails you have allowed")
    .option("--json", "Output machine-readable JSON")
    .action((options: MemberAllowOptions) => handlers.allowed(options));

  member
    .command("disallow")
    .description("Stop an account from finding you by email")
    .argument("<email>", "Email address from `relic member allowed`")
    .option("--json", "Output machine-readable JSON")
    .action((email: string, options: MemberAllowOptions) => handlers.disallow(email, options));
}
