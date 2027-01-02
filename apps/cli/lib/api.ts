import { CONVEX_SITE_URL, CONVEX_URL, ensureValidJwt, SITE_URL } from "@repo/auth";
import {
  api,
  type Id,
  type RotationPolicySource,
  type RotationStatus,
  SecretValueType as BackendSecretValueType,
  type TableNames,
} from "@repo/backend";
import { ConvexHttpClient } from "convex/browser";
import type { AgentRunList } from "@repo/tui/utils/agentRuns";
import type { AgentRequest } from "./agent-policy/suggest";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { type ConsumerInfo, describeConsumer, type ReaderKind } from "./consumer";
import { trackCliError } from "./telemetry";
import type { SecretScope } from "./types";

export const UPGRADE_URL = `${SITE_URL}/dashboard?action=upgrade`;

export const REQUEST_TIMEOUT_MS = 30_000;

export class NetworkError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NetworkError";
  }
}

function toNetworkError(err: unknown): NetworkError {
  const name = err instanceof Error ? err.name : "";
  if (name === "TimeoutError") {
    return new NetworkError(
      `Couldn't reach Relic (request timed out after ${REQUEST_TIMEOUT_MS / 1000}s).`,
      { cause: err },
    );
  }
  return new NetworkError("Couldn't reach Relic (network error).", { cause: err });
}

/** `fetch` with a hard timeout; transport failures become a `NetworkError`. */
export async function fetchWithTimeout(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    return await fetch(input, { ...init, signal });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw toNetworkError(err);
  }
}

/** 560 is how Convex carries the error of a function, so its body has to reach the client. */
const CONVEX_FUNCTION_ERROR = 560;
const NULL_BODY_STATUSES = [204, 205, 304];

/**
 * `fetch` for the Convex client, which turns the body of a failed answer into an error message
 * and reads bodies without a check of its own.
 */
export async function convexFetch(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetchWithTimeout(input, init);
  const { status, statusText, headers } = response;
  if (status === 429 || (status >= 500 && status !== CONVEX_FUNCTION_ERROR)) {
    response.body?.cancel().catch(() => {});
    throw new NetworkError(`Couldn't reach Relic (the server answered ${status}).`);
  }
  let body: ArrayBuffer;
  try {
    // The signal of the request also ends this read.
    body = await response.arrayBuffer();
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw toNetworkError(err);
  }
  return new Response(NULL_BODY_STATUSES.includes(status) ? null : body, {
    status,
    statusText,
    headers,
  });
}

export interface User {
  id: string;
  name: string;
  email: string;
  image?: string;
  hasPro: boolean;
  /** The plan as the server names it, such as "Pro trial". Older servers don't send it. */
  planName?: string;
  /** Older servers don't send it. */
  canWrite?: boolean;
}

export function getPlanLabel(user: Pick<User, "hasPro" | "planName">): string {
  return user.planName ?? (user.hasPro ? "Pro" : "Free");
}

export interface ProjectListItem {
  id: string;
  name: string;
  slug: string;
  status: "owned" | "shared" | "archived" | "restricted";
  isRestricted: boolean;
  isArchived: boolean;
  ownerId?: string;
  organizationId?: string | null;
  organizationName?: string | null;
  /** Missing for projects the user owns. */
  canEdit?: boolean;
  canManage?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Environment {
  id: string;
  name: string;
  slug?: string;
  projectId: string;
  color?: string;
  rotateEveryDays?: number;
  isProtected?: boolean;
}

export interface SecretRotationEntry {
  secretId: string;
  key: string;
  environmentId: string;
  environmentName: string;
  folderId: string | null;
  folderName: string | null;
  valueChangedAt: number;
  ageDays: number;
  rotateEveryDays: number | null;
  policySource: RotationPolicySource | null;
  status: RotationStatus;
  dueAt: number | null;
  daysUntilDue: number | null;
}

export interface ProjectRotationStatus {
  projectId: string;
  projectName: string;
  generatedAt: number;
  secrets: SecretRotationEntry[];
}

export interface Folder {
  id: string;
  name: string;
  /** What the server matches a typed name against, beside the name. */
  slug?: string;
  environmentId: string;
}

export interface Secret {
  id: string;
  key: string;
  encryptedValue: string;
  environmentId: string;
  folderId?: string;
  valueType: "string" | "number" | "boolean";
  scope: SecretScope;
  valueChangedAt?: number;
  updatedAt?: number;
  updatedBy?: string;
  rotateEveryDays?: number;
}

export interface SecretData {
  id: string;
  key: string;
  encryptedValue: string;
  scope: SecretScope;
  valueType: "string" | "number" | "boolean";
}

export interface EnvironmentData {
  secrets: Secret[];
  folders: Folder[];
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  encryptedProjectKey: string;
  keyVersion: number;
  isArchived: boolean;
  ownerId: string;
  ownerPublicKey?: string | null;
  organizationId?: string | null;
  organizationAccess?: OrganizationAccess | null;
  canEdit?: boolean;
  canManage?: boolean;
}

export type OrganizationAccess = "none" | "viewer" | "editor";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  role: string;
  isAdmin: boolean;
}

export type CreateProjectResult =
  | { status: "success"; projectId: string; message?: string }
  | { status: "requiresProPlan"; checkoutUrl: string | null; message?: string }
  | { status: "requiresConfirmation"; balance: number; freeLimit: number; message?: string };

export type UnarchiveProjectResult =
  | { status: "success" }
  | { status: "requiresConfirmation"; balance: number; freeLimit: number; message?: string };

export interface BulkSecretInput {
  secretId?: string;
  key: string;
  encryptedValue: string;
  valueType: "string" | "number" | "boolean";
  scope?: "client" | "server" | "shared";
}

export interface BulkUpdateResult {
  success: boolean;
  updatedCount: number;
  createdCount: number;
  skippedCount: number;
  secretIds: string[];
}

export interface SecretNamesRequest {
  environmentName: string;
  folderName?: string;
  scope?: SecretScope;
}

export interface SecretNames {
  secrets: {
    key: string;
    scope: SecretScope;
    valueType: "string" | "number" | "boolean";
  }[];
  count: number;
}

export type SecretChangeType = "updated" | "deleted" | "restored";

export interface SecretHistoryVersion {
  id: string;
  version: number;
  key: string;
  encryptedValue: string;
  valueType: "string" | "number" | "boolean";
  scope: "client" | "server" | "shared";
  changeType: SecretChangeType;
  changedBy: string;
  changedByEmail: string | null;
  changedAt: number;
}

export interface SecretHistory {
  secret: {
    id: string;
    environmentId: string;
    folderId?: string;
    key: string;
    isDeleted: boolean;
    currentVersion: number | null;
    encryptedValue: string | null;
    valueType: "string" | "number" | "boolean";
    scope: "client" | "server" | "shared";
    updatedBy: string;
    updatedByEmail: string | null;
    updatedAt: number;
  };
  versions: SecretHistoryVersion[];
  encryptedProjectKey: string;
  retentionLimit: number;
}

export interface FullUser extends User {
  publicKey?: string;
  encryptedPrivateKey?: string;
  salt?: string;
  keysUpdatedAt?: number;
}

export interface ServiceAccount {
  id: string;
  name: string;
  publicKey: string;
  tokenPrefix: string;
  oidcIssuer?: string;
  oidcSubjectPattern?: string;
  oidcAudience?: string;
  expiresAt?: number;
  revokedAt?: number;
  lastUsedAt?: number;
  createdAt: number;
}

export interface ExportSecretsResult {
  secrets: SecretData[];
  count: number;
  encryptedProjectKey: string;
  environmentId: string;
  folderId: string | null;
  authorization?: {
    id: string;
    via: "approval" | "break_glass";
    approverId: string;
    expiresAt: number;
  };
}

export interface PushAuditInfo {
  target: string;
  destination?: string;
  dryRun?: boolean;
}

export class MissingSelectedSecretsError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`Selected secret${missing.length === 1 ? "" : "s"} not found: ${missing.join(", ")}`);
    this.name = "MissingSelectedSecretsError";
    this.missing = missing;
  }
}

/** Enforces an exact allowlist on a response: nothing outside it, and every selected name present. */
function applyKeySelection<T extends { secrets: SecretData[]; count: number }>(
  result: T,
  keys: readonly string[] | undefined,
): T {
  if (keys === undefined) return result;
  const selected = new Set(keys);
  const secrets = result.secrets.filter((s) => selected.has(s.key));
  const found = new Set(secrets.map((s) => s.key));
  const missing = [...selected].filter((key) => !found.has(key));
  if (missing.length > 0) throw new MissingSelectedSecretsError(missing);
  return { ...result, secrets, count: secrets.length };
}

function toId<T extends TableNames>(id: string): Id<T> {
  return id as Id<T>;
}

function toOptionalId<T extends TableNames>(id: string | undefined): Id<T> | undefined {
  return id ? toId<T>(id) : undefined;
}

export class ProtectedApi {
  private client = new ConvexHttpClient(CONVEX_URL, {
    fetch: convexFetch as typeof globalThis.fetch,
  });
  private authPromise: Promise<void> | null = null;

  private async ensureAuth(): Promise<void> {
    if (this.authPromise) {
      await this.authPromise;
      return;
    }

    this.authPromise = (async () => {
      try {
        const token = await ensureValidJwt();
        this.client.setAuth(token);
      } catch (error) {
        trackCliError(error, { action: "cli_auth" });
        this.client.clearAuth();
        throw error;
      } finally {
        this.authPromise = null;
      }
    })();

    await this.authPromise;
  }

  private async withAuth<T>(fn: () => Promise<T>): Promise<T> {
    await this.ensureAuth();
    return fn();
  }

  /** Use the same session refresh and timeout as the original project endpoints. */
  withClient<T>(fn: (client: ConvexHttpClient) => Promise<T>): Promise<T> {
    return this.withAuth(() => fn(this.client));
  }

  private async fetchCurrentUser() {
    const result = await this.withAuth(() => this.client.query(api.user.getCurrentUser, {}));
    const user: User = {
      id: String(result.id),
      name: result.name,
      email: result.email,
      image: result.image ?? undefined,
      hasPro: result.hasPro ?? false,
      planName: result.planName,
      canWrite: result.canWrite,
    };
    return { result, user };
  }

  async getCurrentUser(): Promise<User> {
    const { user } = await this.fetchCurrentUser();
    return user;
  }

  async getFullUser(): Promise<FullUser> {
    const { result, user } = await this.fetchCurrentUser();
    return {
      ...user,
      publicKey: result.publicKey ?? undefined,
      encryptedPrivateKey: result.encryptedPrivateKey ?? undefined,
      salt: result.salt ?? undefined,
      keysUpdatedAt: result.keysUpdatedAt ?? undefined,
    };
  }

  async listProjects(): Promise<ProjectListItem[]> {
    const result = await this.withAuth(() => this.client.query(api.project.listUserProjects, {}));
    return result.projects.map((p) => ({
      ...p,
      id: String(p.id),
    })) as ProjectListItem[];
  }

  async listSharedProjects(): Promise<ProjectListItem[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.projectShare.listActiveSharedProjectsForCurrentUser, {}),
    );
    return result.shares.map((share) => ({
      id: String(share.projectId),
      name: share.projectName,
      slug: share.projectSlug,
      status: share.status as ProjectListItem["status"],
      isRestricted: share.isRestricted,
      isArchived: share.isArchived,
      ownerId: share.ownerId,
      organizationId: share.organizationId,
      organizationName: share.organizationName,
      canEdit: share.canEdit,
      canManage: share.canManage,
      createdAt: 0,
      updatedAt: 0,
    }));
  }

  async getProjectEnvironments(projectId: string): Promise<Environment[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.environment.getProjectEnvironments, {
        projectId: toId<"project">(projectId),
      }),
    );
    return result.map((e) => ({
      id: String(e.id),
      name: e.name,
      slug: e.slug,
      projectId: String(e.projectId),
      color: e.color,
      rotateEveryDays: e.rotateEveryDays,
      isProtected: e.isProtected === true,
    }));
  }

  async setEnvironmentProtection(
    environmentId: string,
    isProtected: boolean,
  ): Promise<{ success: boolean; isProtected: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.environment.setEnvironmentProtection, {
        environmentId: toId<"environment">(environmentId),
        isProtected,
      }),
    );
  }

  async getRotationStatus(
    projectId: string,
    environmentId?: string,
  ): Promise<ProjectRotationStatus> {
    const result = await this.withAuth(() =>
      this.client.query(api.rotation.getProjectRotationStatus, {
        projectId: toId<"project">(projectId),
        environmentId: environmentId ? toId<"environment">(environmentId) : undefined,
      }),
    );
    return {
      projectId: String(result.projectId),
      projectName: result.projectName,
      generatedAt: result.generatedAt,
      secrets: result.secrets.map((s) => ({
        ...s,
        secretId: String(s.secretId),
        environmentId: String(s.environmentId),
        folderId: s.folderId ? String(s.folderId) : null,
      })),
    };
  }

  async setSecretRotationPolicy(
    secretId: string,
    rotateEveryDays: number | null,
  ): Promise<{ success: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.rotation.setSecretRotationPolicy, {
        secretId: toId<"secret">(secretId),
        rotateEveryDays,
      }),
    );
  }

  async setEnvironmentRotationPolicy(
    environmentId: string,
    rotateEveryDays: number | null,
  ): Promise<{ success: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.rotation.setEnvironmentRotationPolicy, {
        environmentId: toId<"environment">(environmentId),
        rotateEveryDays,
      }),
    );
  }

  async getEnvironmentData(environmentId: string): Promise<EnvironmentData> {
    const result = await this.withAuth(() =>
      this.client.query(api.environment.getEnvironmentData, {
        environmentId: toId<"environment">(environmentId),
      }),
    );
    return {
      secrets: result.secrets
        .filter((s) => !s.isDeleted)
        .map((s) => ({
          id: String(s.id),
          key: s.key,
          encryptedValue: s.encryptedValue,
          environmentId: String(s.environmentId),
          folderId: s.folderId ? String(s.folderId) : undefined,
          valueType: s.valueType,
          scope: s.scope,
          valueChangedAt: s.valueChangedAt,
          updatedAt: s.updatedAt,
          updatedBy: s.updatedBy,
          rotateEveryDays: s.rotateEveryDays,
        })),
      folders: result.folders.map((f) => ({
        id: String(f.id),
        name: f.name,
        slug: f.slug,
        environmentId: String(f.environmentId),
      })),
    };
  }

  async getProject(projectId: string): Promise<Project> {
    const result = await this.withAuth(() =>
      this.client.query(api.project.getProject, {
        projectId: toId<"project">(projectId),
      }),
    );
    return {
      id: String(result.id),
      name: result.name,
      slug: result.slug,
      encryptedProjectKey: result.encryptedProjectKey,
      keyVersion: result.keyVersion,
      isArchived: result.isArchived,
      ownerId: String(result.ownerId),
      ownerPublicKey: result.ownerPublicKey,
      organizationId: result.organizationId,
      organizationAccess: result.organizationAccess,
      canEdit: result.canEdit,
      canManage: result.canManage,
    };
  }

  async createProject(args: {
    name: string;
    encryptedProjectKey: string;
    confirmPayment?: boolean;
    organizationId?: string;
    organizationAccess?: OrganizationAccess;
  }): Promise<CreateProjectResult> {
    const result = await this.withAuth(() =>
      this.client.action(api.project.createProject, {
        name: args.name,
        encryptedProjectKey: args.encryptedProjectKey,
        confirmPayment: args.confirmPayment,
        organizationId: args.organizationId,
        organizationAccess: args.organizationAccess,
      }),
    );
    if (result.status === "success") {
      return { ...result, projectId: String(result.projectId) };
    }
    return result;
  }

  async updateProject(args: {
    projectId: string;
    name?: string;
    organizationAccess?: OrganizationAccess;
  }): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.project.updateProject, {
        projectId: toId<"project">(args.projectId),
        name: args.name,
        organizationAccess: args.organizationAccess,
      }),
    );
  }

  async listOrganizations(): Promise<Organization[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.organization.getOrganizationSettings, {}),
    );
    return result.organizations;
  }

  async moveProjectToOrganization(args: {
    projectId: string;
    organizationId: string;
    organizationAccess?: OrganizationAccess;
  }): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.project.moveProjectToOrganization, {
        projectId: toId<"project">(args.projectId),
        organizationId: args.organizationId,
        organizationAccess: args.organizationAccess,
      }),
    );
  }

  async archiveProject(projectId: string): Promise<void> {
    await this.withAuth(() =>
      this.client.action(api.project.archiveProject, {
        projectId: toId<"project">(projectId),
      }),
    );
  }

  async unarchiveProject(args: {
    projectId: string;
    confirmPayment?: boolean;
  }): Promise<UnarchiveProjectResult> {
    return this.withAuth(() =>
      this.client.action(api.project.unarchiveProject, {
        projectId: toId<"project">(args.projectId),
        confirmPayment: args.confirmPayment,
      }),
    );
  }

  async getProjectLimits(): Promise<{ totalProjectsCount: number; freeLimit: number }> {
    return this.withAuth(() => this.client.action(api.project.getProjectLimits, {}));
  }

  async getShareLimits(projectId: string): Promise<{
    hasPro: boolean;
    totalSharesCount: number;
    freeShareLimit: number;
    /** Null for a viewer. Older servers don't send it. */
    serviceAccounts?: { used: number; limit: number } | null;
  }> {
    return this.withAuth(() =>
      this.client.action(api.projectShare.getShareLimits, {
        projectId: toId<"project">(projectId),
      }),
    );
  }

  async getBillingOverview(): Promise<{
    inGracePeriod: boolean;
    gracePeriodDaysRemaining: number;
  }> {
    return this.withAuth(() => this.client.query(api.billing.getBillingOverview, {}));
  }

  /** The people who last changed the secrets of an environment, by user ID. */
  async listSecretEditors(
    environmentId: string,
  ): Promise<Array<{ userId: string; email: string | null }>> {
    return this.withAuth(() =>
      this.client.query(api.environment.listSecretEditors, {
        environmentId: toId<"environment">(environmentId),
      }),
    );
  }

  async createEnvironment(args: { projectId: string; name: string }): Promise<{ id: string }> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.environment.createEnvironment, {
        projectId: toId<"project">(args.projectId),
        name: args.name,
      }),
    );
    return { id: String(result.id) };
  }

  async updateEnvironment(args: { environmentId: string; name: string }): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.environment.updateEnvironment, {
        environmentId: toId<"environment">(args.environmentId),
        name: args.name,
      }),
    );
  }

  async deleteEnvironment(environmentId: string): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.environment.deleteEnvironment, {
        environmentId: toId<"environment">(environmentId),
      }),
    );
  }

  async createFolder(args: { environmentId: string; name: string }): Promise<{ id: string }> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.folder.createFolder, {
        environmentId: toId<"environment">(args.environmentId),
        name: args.name,
      }),
    );
    return { id: String(result.id) };
  }

  async updateFolder(args: { folderId: string; name: string }): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.folder.updateFolder, {
        folderId: toId<"folder">(args.folderId),
        name: args.name,
      }),
    );
  }

  async deleteFolder(folderId: string): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.folder.deleteFolder, {
        folderId: toId<"folder">(folderId),
      }),
    );
  }

  async updateSecretBulk(args: {
    environmentId: string;
    folderId?: string;
    secrets: BulkSecretInput[];
    mode?: "skip" | "overwrite";
  }): Promise<BulkUpdateResult> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.secret.updateSecretBulk, {
        environmentId: toId<"environment">(args.environmentId),
        folderId: args.folderId ? toId<"folder">(args.folderId) : undefined,
        secrets: args.secrets.map((s) => ({
          secretId: s.secretId ? toId<"secret">(s.secretId) : undefined,
          key: s.key,
          encryptedValue: s.encryptedValue,
          valueType: s.valueType,
          scope: s.scope,
        })),
        mode: args.mode,
      }),
    );
    return {
      ...result,
      secretIds: result.secretIds.map((id) => String(id)),
    };
  }

  async createSecret(args: {
    environmentId: string;
    folderId?: string;
    key: string;
    encryptedValue: string;
    valueType?: "string" | "number" | "boolean";
    scope?: SecretScope;
    expectedKeyVersion?: number;
  }): Promise<{ id: string }> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.secret.createSecret, {
        environmentId: toId<"environment">(args.environmentId),
        folderId: toOptionalId<"folder">(args.folderId),
        key: args.key,
        encryptedValue: args.encryptedValue,
        valueType: args.valueType ?? "string",
        scope: args.scope,
        expectedKeyVersion: args.expectedKeyVersion,
      }),
    );
    return { id: String(result.id) };
  }

  async updateSecret(args: {
    secretId: string;
    key?: string;
    encryptedValue?: string;
    valueType?: "string" | "number" | "boolean";
    scope?: SecretScope;
    expectedKeyVersion?: number;
  }): Promise<{ success: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.secret.updateSecret, {
        secretId: toId<"secret">(args.secretId),
        updates: {
          key: args.key,
          encryptedValue: args.encryptedValue,
          valueType: (args.valueType ?? "string") as BackendSecretValueType,
          scope: args.scope,
        },
        expectedKeyVersion: args.expectedKeyVersion,
      }),
    );
  }

  async deleteSecret(secretId: string): Promise<{ success: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.secret.deleteSecret, {
        secretId: toId<"secret">(secretId),
      }),
    );
  }

  async getProjectShare(projectId: string): Promise<{ encryptedProjectKey: string } | null> {
    const result = await this.withAuth(() =>
      this.client.query(api.projectShare.getProjectShareByProjectForCurrentUser, {
        projectId: toId<"project">(projectId),
      }),
    );
    if (!result) return null;
    return { encryptedProjectKey: result.encryptedProjectKey };
  }

  async getSecretsForFolder(environmentId: string, folderId?: string): Promise<Secret[]> {
    const envData = await this.getEnvironmentData(environmentId);
    if (folderId) {
      return envData.secrets.filter((s) => s.folderId === folderId);
    }
    return envData.secrets.filter((s) => !s.folderId);
  }

  async getSecretsCacheValidation(
    projectId: string,
    environmentId?: string,
    folderId?: string,
  ): Promise<{ updatedAt: number; isProtected?: boolean } | null> {
    return await this.withAuth(() =>
      this.client.query(api.environment.getSecretsCacheValidation, {
        projectId: toId<"project">(projectId),
        environmentId: toOptionalId<"environment">(environmentId),
        folderId: toOptionalId<"folder">(folderId),
      }),
    );
  }

  /** Reports a run that the local cache served, because the server sees no export for it. */
  async recordCachedRead(args: {
    projectId: string;
    environmentId: string;
    folderId?: string;
    keys: string[];
    consumer: ConsumerInfo;
  }): Promise<{ recorded: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.usage.recordCachedRead, {
        projectId: toId<"project">(args.projectId),
        environmentId: toId<"environment">(args.environmentId),
        folderId: toOptionalId<"folder">(args.folderId),
        keys: args.keys,
        consumer: args.consumer,
      }),
    );
  }

  async exportSecrets(args: {
    projectId: string;
    environmentName?: string;
    environmentId?: string;
    folderName?: string;
    folderId?: string;
    scope?: SecretScope;
    scopes?: SecretScope[];
    keys?: string[];
    push?: PushAuditInfo;
    authorizationId?: string;
    /** For the record of who uses a key. Without it, an app reads. */
    reader?: ReaderKind;
    /** The one scope that is passed on when all of them are fetched for the cache. */
    usedScope?: SecretScope;
  }): Promise<ExportSecretsResult> {
    const consumer = await describeConsumer(args.reader);
    const result = await this.withAuth(() =>
      this.client.mutation(api.secret.exportSecrets, {
        projectId: toId<"project">(args.projectId),
        environmentName: args.environmentName,
        environmentId: toOptionalId<"environment">(args.environmentId),
        folderName: args.folderName,
        folderId: toOptionalId<"folder">(args.folderId),
        scope: args.scope,
        scopes: args.scopes,
        ...(args.keys === undefined ? {} : { keys: args.keys }),
        push: args.push,
        ...(args.authorizationId === undefined ? {} : { authorizationId: args.authorizationId }),
        consumer: { ...consumer, scope: args.usedScope },
      }),
    );

    return applyKeySelection(
      {
        secrets: result.secrets,
        count: result.count,
        encryptedProjectKey: result.encryptedProjectKey,
        environmentId: String(result.environmentId),
        folderId: result.folderId ? String(result.folderId) : null,
        ...(result.authorization
          ? {
              authorization: {
                ...result.authorization,
                id: String(result.authorization.id),
              },
            }
          : {}),
      },
      args.keys,
    );
  }

  async listSecretNames(args: SecretNamesRequest & { projectId: string }): Promise<SecretNames> {
    const result = await this.withAuth(() =>
      this.client.query(api.secret.listSecretNames, {
        projectId: toId<"project">(args.projectId),
        environmentName: args.environmentName,
        folderName: args.folderName,
        scope: args.scope,
      }),
    );
    return { secrets: result.secrets, count: result.count };
  }

  async getSecretHistory(args: {
    projectId: string;
    environmentName: string;
    folderName?: string;
    key: string;
  }): Promise<SecretHistory> {
    const result = await this.withAuth(() =>
      this.client.query(api.secretHistory.getSecretHistoryByKey, {
        projectId: toId<"project">(args.projectId),
        environmentName: args.environmentName,
        folderName: args.folderName,
        key: args.key,
      }),
    );
    return {
      secret: { ...result.secret, id: String(result.secret.id) },
      versions: result.versions.map((entry) => ({ ...entry, id: String(entry.id) })),
      encryptedProjectKey: result.encryptedProjectKey,
      retentionLimit: result.retentionLimit,
    };
  }

  async revealSecretHistory(args: {
    projectId: string;
    environmentName: string;
    folderName?: string;
    key: string;
    authorizationId?: string;
    /** Writes the read to the project's activity log. */
    audit?: boolean;
  }): Promise<SecretHistory> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.secretHistory.revealSecretHistoryByKey, {
        projectId: toId<"project">(args.projectId),
        environmentName: args.environmentName,
        folderName: args.folderName,
        key: args.key,
        ...(args.authorizationId === undefined ? {} : { authorizationId: args.authorizationId }),
        // Sent only when asked for, so that a server without it still serves the plain read.
        ...(args.audit ? { audit: true } : {}),
      }),
    );
    return {
      secret: { ...result.secret, id: String(result.secret.id) },
      versions: result.versions.map((entry) => ({ ...entry, id: String(entry.id) })),
      encryptedProjectKey: result.encryptedProjectKey,
      retentionLimit: result.retentionLimit,
    };
  }

  async recordAgentRequest(args: {
    projectId: string;
    environment: string;
    folder?: string;
    keys?: readonly string[];
    allKeys?: boolean;
    rule?: number;
    profile?: string;
  }): Promise<string> {
    const { runId } = await this.withAuth(() =>
      this.client.mutation(api.agentRun.recordAgentRequest, {
        projectId: toId<"project">(args.projectId),
        environmentName: args.environment,
        folderName: args.folder,
        keys: args.keys && [...args.keys],
        allKeys: args.allKeys,
        rule: args.rule,
        profile: args.profile,
      }),
    );
    return runId;
  }

  async recordAgentOutcome(
    runId: string,
    outcome: FunctionArgs<typeof api.agentRun.recordAgentOutcome>["outcome"],
  ): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.agentRun.recordAgentOutcome, {
        runId: toId<"actionLog">(runId),
        outcome,
      }),
    );
  }

  async listAgentRuns(args: {
    projectId: string;
    limit: number;
    since?: number;
  }): Promise<AgentRunList> {
    return await this.withAuth(() =>
      this.client.query(api.agentRun.listAgentRuns, {
        projectId: toId<"project">(args.projectId),
        limit: args.limit,
        since: args.since,
      }),
    );
  }

  /** Every request of an agent since `since`, newest first. */
  async listAgentRequests(projectId: string, since: number): Promise<AgentRequest[]> {
    const requests: AgentRequest[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page: FunctionReturnType<typeof api.agentRun.listAgentRequests> = await this.withAuth(
        () =>
          this.client.query(api.agentRun.listAgentRequests, {
            projectId: toId<"project">(projectId),
            since,
            paginationOpts: { numItems: 500, cursor },
          }),
      );
      requests.push(...page.page);
      if (page.isDone) return requests;
      cursor = page.continueCursor;
    }
  }

  async restoreSecretVersion(
    secretId: string,
    version: number,
  ): Promise<{ restoredVersion: number; wasDeleted: boolean }> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.secretHistory.restoreSecretVersion, {
        secretId: toId<"secret">(secretId),
        version,
      }),
    );
    return { restoredVersion: result.restoredVersion, wasDeleted: result.wasDeleted };
  }

  async createServiceAccount(args: {
    projectId: string;
    name: string;
    publicKey: string;
    encryptedPrivateKey: string;
    salt: string;
    encryptedProjectKey: string;
    hashedToken: string;
    tokenPrefix: string;
    expiresAt?: number;
    oidcIssuer?: string;
    oidcSubjectPattern?: string;
    oidcAudience?: string;
  }): Promise<{ id: string; tokenPrefix: string }> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.serviceAccount.createServiceAccount, {
        ...args,
        projectId: toId<"project">(args.projectId),
      }),
    );
    return { id: String(result.id), tokenPrefix: result.tokenPrefix };
  }

  async updateOidcPolicy(args: {
    serviceAccountId: string;
    oidcIssuer?: string;
    oidcSubjectPattern?: string;
    oidcAudience?: string;
  }): Promise<{ success: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.serviceAccount.updateOidcPolicy, {
        ...args,
        serviceAccountId: toId<"serviceAccount">(args.serviceAccountId),
      }),
    );
  }

  async listServiceAccounts(projectId: string): Promise<ServiceAccount[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.serviceAccount.listServiceAccounts, {
        projectId: toId<"project">(projectId),
      }),
    );
    return result.map((sa) => ({ ...sa, id: String(sa.id) }));
  }

  async revokeServiceAccount(serviceAccountId: string): Promise<{ success: boolean }> {
    return await this.withAuth(() =>
      this.client.mutation(api.serviceAccount.revokeServiceAccount, {
        serviceAccountId: toId<"serviceAccount">(serviceAccountId),
      }),
    );
  }
}

let instance: ProtectedApi | null = null;

export function getApi(): ProtectedApi {
  if (!instance) {
    instance = new ProtectedApi();
  }
  return instance;
}

/** What the HTTP API said about a refusal: its code, and a wait or a link when it sent one. */
export interface SiteApiRefusal {
  code?: string;
  retryAfterSeconds?: number;
  upgradeUrl?: string;
}

/** A refusal of the HTTP API. `serverError` holds what a Convex error carries in its data. */
export class SiteApiError extends Error {
  constructor(
    message: string,
    readonly serverError: SiteApiRefusal,
  ) {
    super(message);
  }
}

export class ProPlanRequiredError extends SiteApiError {
  upgradeUrl: string;
  constructor(message: string, upgradeUrl: string) {
    super(message, { code: "PRO_PLAN_REQUIRED", upgradeUrl });
    this.name = "ProPlanRequiredError";
    this.upgradeUrl = upgradeUrl;
  }
}

/** The seconds of a `Retry-After` header. The API never sends its date form. */
function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get("Retry-After")?.trim();
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

export type ExportSecretsHttpResponse = ExportSecretsResult;

export interface UserCryptoKeysResponse {
  encryptedPrivateKey: string;
  salt: string;
  publicKey: string;
}

export interface ServiceAccountExportResponse extends ExportSecretsResult {
  encryptedPrivateKey: string;
  salt: string;
}

async function requestSiteApi<T>(
  path: string,
  options: {
    token: string;
    proPlanMessage: string;
    body?: unknown;
    headers?: Record<string, string>;
  },
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
    ...options.headers,
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetchWithTimeout(`${CONVEX_SITE_URL}${path}`, {
    method: options.body === undefined ? "GET" : "POST",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (!response.ok) {
    const parsed = (await response.json().catch(() => null)) as {
      error?: string;
      code?: string;
      upgradeUrl?: string;
    } | null;

    if (response.status === 402 || parsed?.code === "PRO_PLAN_REQUIRED") {
      throw new ProPlanRequiredError(
        parsed?.error || options.proPlanMessage,
        parsed?.upgradeUrl || UPGRADE_URL,
      );
    }

    throw new SiteApiError(parsed?.error ?? `HTTP ${response.status}`, {
      code: parsed?.code,
      retryAfterSeconds: retryAfterSeconds(response),
    });
  }

  return (await response.json()) as T;
}

export async function exportSecretsViaApiKey(
  apiKey: string,
  body: {
    projectId: string;
    environmentName: string;
    folderName?: string;
    scope?: string;
    scopes?: string[];
    keys?: string[];
    push?: PushAuditInfo;
    authorizationId?: string;
  },
  reader?: ReaderKind,
): Promise<ExportSecretsHttpResponse> {
  const { keys, ...given } = body;
  const rest = { ...given, consumer: await describeConsumer(reader, { token: true }) };
  const result = await requestSiteApi<ExportSecretsHttpResponse>("/api/secrets/export", {
    token: apiKey,
    body: keys === undefined ? rest : { ...rest, keys },
    proPlanMessage: "API keys require a Pro plan.",
  });
  return applyKeySelection(result, keys);
}

export async function exportSecretsViaServiceToken(
  serviceToken: string,
  body: {
    environmentName?: string;
    folderName?: string;
    scope?: string;
    scopes?: string[];
    keys?: string[];
    push?: PushAuditInfo;
  },
  oidcToken?: string,
  reader?: ReaderKind,
): Promise<ServiceAccountExportResponse> {
  const { keys, ...given } = body;
  const rest = { ...given, consumer: await describeConsumer(reader, { token: true }) };
  const result = await requestSiteApi<ServiceAccountExportResponse>("/api/sa/secrets/export", {
    token: serviceToken,
    body: keys === undefined ? rest : { ...rest, keys },
    headers: oidcToken ? { "X-Oidc-Token": oidcToken } : undefined,
    proPlanMessage: "Service accounts require a Pro plan.",
  });
  return applyKeySelection(result, keys);
}

async function requestSecretNames(
  path: string,
  options: Parameters<typeof requestSiteApi>[1],
): Promise<SecretNames> {
  const result = await requestSiteApi<SecretNames>(path, options);
  return { secrets: result.secrets, count: result.count };
}

export async function listSecretNamesViaApiKey(
  apiKey: string,
  body: SecretNamesRequest & { projectId: string },
): Promise<SecretNames> {
  return requestSecretNames("/api/secrets/names", {
    token: apiKey,
    body,
    proPlanMessage: "API keys require a Pro plan.",
  });
}

export async function listSecretNamesViaServiceToken(
  serviceToken: string,
  body: SecretNamesRequest,
  oidcToken?: string,
): Promise<SecretNames> {
  return requestSecretNames("/api/sa/secrets/names", {
    token: serviceToken,
    body,
    headers: oidcToken ? { "X-Oidc-Token": oidcToken } : undefined,
    proPlanMessage: "Service accounts require a Pro plan.",
  });
}

export async function getRotationStatusViaServiceToken(
  serviceToken: string,
  body: { environmentName?: string },
  oidcToken?: string,
): Promise<ProjectRotationStatus> {
  return requestSiteApi("/api/sa/rotation/status", {
    token: serviceToken,
    body,
    headers: oidcToken ? { "X-Oidc-Token": oidcToken } : undefined,
    proPlanMessage: "Service accounts require a Pro plan.",
  });
}

export async function fetchUserKeysViaApiKey(apiKey: string): Promise<UserCryptoKeysResponse> {
  return requestSiteApi("/api/user/keys", {
    token: apiKey,
    proPlanMessage: "API keys require a Pro plan.",
  });
}
