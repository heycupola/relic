import type {
  ProjectKeyGrant,
  RotationHistoryEntry,
  RotationPayload,
  RotationSecret,
} from "@repo/crypto";
import {
  type AccountCopy,
  type AccountKeys,
  CONVEX_URL,
  type DeviceLinkBackend,
  ensureValidJwt,
  type RecoveryBackend,
  unlockPrivateKey,
} from "@repo/auth";
import {
  api,
  SecretValueType as BackendSecretValueType,
  type Id,
  type TableNames,
} from "@repo/backend";
import type { WrappedPrivateKey } from "@repo/crypto/unlock";
import { createLogger, trackError } from "@repo/logger";
import { ConvexHttpClient } from "convex/browser";
import type { AgentRunList } from "./utils/agentRuns";
import type { ProjectUsage } from "./utils/usage";
import type {
  ApiSharedProjectResponse,
  ApiShareResponse,
  CreateProjectResult,
  Environment,
  EnvironmentData,
  Project,
  ProjectLimits,
  ProjectListItem,
  Secret,
  SecretHistory,
  SecretScope,
  SecretValueType,
  ServiceAccount,
  SharedUser,
  ShareLimits,
  ShareProjectResult,
  ShareRole,
  UnarchiveProjectResult,
  User,
} from "./types/api";
import { buildVaultRewrap } from "./utils/vaultRewrap";

const logger = createLogger("tui");

function createClient(): ConvexHttpClient {
  return new ConvexHttpClient(CONVEX_URL);
}

export interface ProtectedApiOptions {
  client?: ConvexHttpClient;
  getJwt?: () => Promise<string>;
  unlock?: (keys: AccountKeys) => Promise<CryptoKey | null>;
}

/**
 * Type-safe helper to cast string IDs to Convex Id type.
 * Convex Id<T> is a branded string type (string & { __tableName: T }).
 * This cast is safe because we're passing IDs that came from Convex originally.
 */
function toId<T extends TableNames>(id: string): Id<T> {
  return id as Id<T>;
}

function toRotationArgs(payload: RotationPayload) {
  return {
    newEncryptedProjectKey: payload.newEncryptedProjectKey,
    wrappedForOwnerId: payload.wrappedForOwnerId,
    rewrappedShares: payload.rewrappedShares.map((s) => ({
      shareId: toId<"projectShare">(s.shareId),
      newEncryptedProjectKey: s.newEncryptedProjectKey,
    })),
    reEncryptedSecrets: payload.reEncryptedSecrets.map((s) => ({
      secretId: toId<"secret">(s.secretId),
      newEncryptedValue: s.newEncryptedValue,
    })),
    rewrappedServiceAccounts: payload.rewrappedServiceAccounts.map((s) => ({
      serviceAccountId: toId<"serviceAccount">(s.serviceAccountId),
      newEncryptedProjectKey: s.newEncryptedProjectKey,
    })),
    reEncryptedHistory: payload.reEncryptedHistory.map((h) => ({
      historyId: toId<"secretHistory">(h.historyId),
      newEncryptedValue: h.newEncryptedValue,
    })),
  };
}

export class ProtectedApi implements RecoveryBackend {
  private client: ConvexHttpClient;
  private authPromise: Promise<void> | null = null;
  private getJwt: () => Promise<string>;
  private unlock: (keys: AccountKeys) => Promise<CryptoKey | null>;

  constructor(options: ProtectedApiOptions = {}) {
    this.client = options.client ?? createClient();
    this.getJwt = options.getJwt ?? ensureValidJwt;
    this.unlock = options.unlock ?? unlockPrivateKey;
  }

  async ensureAuth(): Promise<void> {
    if (this.authPromise) {
      await this.authPromise;
      return;
    }

    this.authPromise = (async () => {
      try {
        const token = await this.getJwt();
        const tokenParts = token.split(".");
        logger.debug("Setting auth token:", {
          tokenLength: token.length,
          tokenParts: tokenParts.length,
        });
        if (tokenParts.length !== 3) {
          throw new Error(`Invalid JWT format before setAuth: ${tokenParts.length} parts`);
        }
        this.client.setAuth(token);
      } catch (error) {
        logger.error("Failed to get JWT token:", error);
        trackError("tui", error, { action: "jwt_auth" });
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

  async refreshAuth(): Promise<void> {
    this.client.clearAuth();
    await this.ensureAuth();
  }

  async getCurrentUser(): Promise<User> {
    const result = await this.withAuth(() => this.client.query(api.user.getCurrentUser, {}));
    return {
      ...result,
      image: result.image ?? undefined,
    } as User;
  }

  async getUserPublicKeyByEmail(email: string): Promise<{ publicKey: string } | null> {
    return this.withAuth(() => this.client.query(api.user.getUserPublicKeyByEmail, { email }));
  }

  async hasUserKeys(): Promise<boolean> {
    const result = await this.withAuth(() => this.client.query(api.userKey.hasUserKeys, {}));
    return result.hasKeys;
  }

  async storeUserKeys(args: {
    publicKey: string;
    encryptedPrivateKey: string;
    salt: string;
  }): Promise<void> {
    await this.withAuth(() => this.client.mutation(api.userKey.storeUserKeys, args));
  }

  /** `resetWith` says what opened the private key when the current password did not. */
  async updatePassword(args: {
    newEncryptedPrivateKey: string;
    newSalt: string;
    publicKey?: string;
    resetWith?: "recovery_code" | "device";
  }): Promise<void> {
    await this.withAuth(() => this.client.mutation(api.userKey.updatePassword, args));
  }

  getAccount(): Promise<User> {
    return this.getCurrentUser();
  }

  /** The other encrypted copies of the private key: the recovery code's and the passkeys'. */
  async listCopies(): Promise<AccountCopy[]> {
    return this.withAuth(() => this.client.query(api.unlockMethod.list, {}));
  }

  async saveRecoveryCode(copy: WrappedPrivateKey): Promise<{ replaced: boolean }> {
    return this.withAuth(() => this.client.mutation(api.unlockMethod.saveRecoveryCode, copy));
  }

  async removeCopy(id: string): Promise<unknown> {
    return this.withAuth(() =>
      this.client.mutation(api.unlockMethod.remove, { id: toId<"unlockMethod">(id) }),
    );
  }

  /** How a device gets the private key from another one. */
  readonly deviceLink: DeviceLinkBackend = {
    getAccount: () => this.getCurrentUser(),
    request: (args) => this.withAuth(() => this.client.mutation(api.deviceLink.request, args)),
    get: (id) =>
      this.withAuth(() => this.client.query(api.deviceLink.get, { id: toId<"deviceLink">(id) })),
    listPending: () => this.withAuth(() => this.client.query(api.deviceLink.listPending, {})),
    approve: ({ id, sealedPrivateKey }) =>
      this.withAuth(() =>
        this.client.mutation(api.deviceLink.approve, {
          id: toId<"deviceLink">(id),
          sealedPrivateKey,
        }),
      ),
    finish: (id) =>
      this.withAuth(() =>
        this.client.mutation(api.deviceLink.finish, { id: toId<"deviceLink">(id) }),
      ),
  };

  async denyDevice(id: string): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.deviceLink.deny, { id: toId<"deviceLink">(id) }),
    );
  }

  /**
   * Replaces the keys of the account. Every other copy of the private key goes with the old ones,
   * so the recovery code and the passkeys stop working until the person makes new ones.
   */
  async rotateUserKeys(args: {
    newPublicKey: string;
    newEncryptedPrivateKey: string;
    newSalt: string;
    rewrappedShares: Array<{ shareId: string; newEncryptedProjectKey: string }>;
    rewrappedOwnedProjects: Array<{ projectId: string; newEncryptedProjectKey: string }>;
  }): Promise<void> {
    // Every vault item must be rewrapped before the mutation runs; the backend rejects stale revisions.
    const rewrappedVaultItems = await buildVaultRewrap({
      fetchPage: (cursor) => this.withAuth(() => this.client.query(api.vault.list, { cursor })),
      loadUnlockMaterial: async () => {
        const user = await this.getCurrentUser();
        return {
          encryptedPrivateKey: user.encryptedPrivateKey,
          salt: user.salt,
          publicKey: user.publicKey,
          unlock: this.unlock,
        };
      },
      newPublicKey: args.newPublicKey,
    });

    await this.withAuth(() =>
      this.client.mutation(api.userKey.rotateUserKeys, {
        newPublicKey: args.newPublicKey,
        newEncryptedPrivateKey: args.newEncryptedPrivateKey,
        newSalt: args.newSalt,
        ...(rewrappedVaultItems ? { rewrappedVaultItems } : {}),
        rewrappedShares: args.rewrappedShares.map((s) => ({
          shareId: toId<"projectShare">(s.shareId),
          newEncryptedProjectKey: s.newEncryptedProjectKey,
        })),
        rewrappedOwnedProjects: args.rewrappedOwnedProjects.map((p) => ({
          projectId: toId<"project">(p.projectId),
          newEncryptedProjectKey: p.newEncryptedProjectKey,
        })),
      }),
    );
  }

  async listProjects(): Promise<ProjectListItem[]> {
    const result = await this.withAuth(() => this.client.query(api.project.listUserProjects, {}));
    return result.projects.map((p) => ({
      ...p,
      id: String(p.id),
    })) as ProjectListItem[];
  }

  async getProject(projectId: string): Promise<Project> {
    const result = await this.withAuth(() =>
      this.client.query(api.project.getProject, { projectId: toId<"project">(projectId) }),
    );
    return {
      ...result,
      id: String(result.id),
      shareUsageCount: 0,
    } as Project;
  }

  async createProject(args: {
    name: string;
    encryptedProjectKey: string;
    confirmPayment?: boolean;
    organizationId?: string;
  }): Promise<CreateProjectResult> {
    return await this.withAuth(() => this.client.action(api.project.createProject, args));
  }

  async updateProject(args: { projectId: string; name: string }): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.project.updateProject, {
        projectId: toId<"project">(args.projectId),
        name: args.name,
      }),
    );
  }

  async archiveProject(projectId: string): Promise<void> {
    await this.withAuth(() =>
      this.client.action(api.project.archiveProject, { projectId: toId<"project">(projectId) }),
    );
  }

  async unarchiveProject(args: {
    projectId: string;
    confirmPayment?: boolean;
  }): Promise<UnarchiveProjectResult> {
    const result: unknown = await this.withAuth(() =>
      this.client.action(api.project.unarchiveProject, {
        projectId: toId<"project">(args.projectId),
        confirmPayment: args.confirmPayment,
      }),
    );
    if (result && typeof result === "object" && "status" in result) {
      return result as UnarchiveProjectResult;
    }
    return { status: "success" };
  }

  async getLimits(): Promise<{ usage: number; includedUsage: number }> {
    return this.withAuth(() => this.client.action(api.project.getLimits, {}));
  }

  async getProjectLimits(): Promise<ProjectLimits> {
    const result = await this.withAuth(() => this.client.action(api.project.getProjectLimits, {}));
    return {
      ...result,
      unusedProjects: result.unusedProjects ?? 0,
    } as ProjectLimits;
  }

  async getProjectEnvironments(projectId: string): Promise<Environment[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.environment.getProjectEnvironments, {
        projectId: toId<"project">(projectId),
      }),
    );
    return result.map((e) => ({
      ...e,
      id: String(e.id),
      projectId: String(e.projectId),
    })) as Environment[];
  }

  async getEnvironmentData(environmentId: string): Promise<EnvironmentData> {
    const result = await this.withAuth(() =>
      this.client.query(api.environment.getEnvironmentData, {
        environmentId: toId<"environment">(environmentId),
      }),
    );
    return {
      ...result,
      secrets: result.secrets.map((s) => ({
        ...s,
        id: String(s.id),
        environmentId: String(s.environmentId),
        folderId: s.folderId ? String(s.folderId) : undefined,
      })),
      folders: result.folders.map((f) => ({
        ...f,
        id: String(f.id),
        environmentId: String(f.environmentId),
      })),
    } as EnvironmentData;
  }

  async createEnvironment(args: {
    projectId: string;
    name: string;
    color?: string;
  }): Promise<{ id: string }> {
    // Note: color parameter is not supported by backend yet
    const result = await this.withAuth(() =>
      this.client.mutation(api.environment.createEnvironment, {
        projectId: toId<"project">(args.projectId),
        name: args.name,
      }),
    );
    return { id: String(result.id) };
  }

  async updateEnvironment(args: {
    environmentId: string;
    name: string;
    color?: string;
  }): Promise<void> {
    // Note: color parameter is not supported by backend yet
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
      this.client.mutation(api.folder.deleteFolder, { folderId: toId<"folder">(folderId) }),
    );
  }

  async createSecret(args: {
    environmentId: string;
    folderId?: string;
    key: string;
    encryptedValue: string;
    valueType?: SecretValueType;
    scope?: SecretScope;
    description?: string;
    expectedKeyVersion?: number;
  }): Promise<{ id: string }> {
    // Note: description parameter is not supported by backend yet
    const result = await this.withAuth(() =>
      this.client.mutation(api.secret.createSecret, {
        environmentId: toId<"environment">(args.environmentId),
        folderId: args.folderId ? toId<"folder">(args.folderId) : undefined,
        key: args.key,
        encryptedValue: args.encryptedValue,
        valueType: (args.valueType ?? "string") as "string" | "number" | "boolean",
        scope: args.scope as "client" | "server" | "shared" | undefined,
        expectedKeyVersion: args.expectedKeyVersion,
      }),
    );
    return { id: String(result.id) };
  }

  async updateSecretBulk(args: {
    environmentId: string;
    folderId?: string;
    secrets: Array<{
      secretId?: string;
      key: string;
      encryptedValue: string;
      valueType: SecretValueType;
      scope?: SecretScope;
    }>;
    mode?: "skip" | "overwrite";
    expectedKeyVersion?: number;
  }): Promise<{
    success: boolean;
    updatedCount: number;
    createdCount: number;
    skippedCount: number;
    secretIds: string[];
  }> {
    const result = await this.withAuth(() =>
      this.client.mutation(api.secret.updateSecretBulk, {
        environmentId: toId<"environment">(args.environmentId),
        folderId: args.folderId ? toId<"folder">(args.folderId) : undefined,
        secrets: args.secrets.map((s) => ({
          secretId: s.secretId ? toId<"secret">(s.secretId) : undefined,
          key: s.key,
          encryptedValue: s.encryptedValue,
          valueType: s.valueType as "string" | "number" | "boolean",
          scope: s.scope as "client" | "server" | "shared" | undefined,
        })),
        mode: args.mode,
        expectedKeyVersion: args.expectedKeyVersion,
      }),
    );
    return {
      ...result,
      secretIds: result.secretIds.map((id) => String(id)),
    };
  }

  async getSecret(secretId: string): Promise<Secret> {
    const result = await this.withAuth(() =>
      this.client.query(api.secret.getSecret, { secretId: toId<"secret">(secretId) }),
    );
    return {
      ...result,
      id: String(result.id),
      environmentId: String(result.environmentId),
      folderId: result.folderId ? String(result.folderId) : undefined,
    } as Secret;
  }

  async getAllSecretsForProject(projectId: string): Promise<RotationSecret[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.secret.getAllSecretsForProject, {
        projectId: toId<"project">(projectId),
      }),
    );
    return result.map((s) => ({
      id: String(s.id),
      key: s.key,
      environmentId: String(s.environmentId),
      folderId: s.folderId,
      encryptedValue: s.encryptedValue,
    }));
  }

  async updateSecret(args: {
    secretId: string;
    key?: string;
    encryptedValue?: string;
    valueType?: SecretValueType;
    scope?: SecretScope;
    description?: string;
    expectedKeyVersion?: number;
  }): Promise<void> {
    // Note: description parameter is not supported by backend yet
    await this.withAuth(() =>
      this.client.mutation(api.secret.updateSecret, {
        secretId: toId<"secret">(args.secretId),
        updates: {
          key: args.key,
          encryptedValue: args.encryptedValue,
          valueType: (args.valueType ?? BackendSecretValueType.String) as BackendSecretValueType,
          scope: args.scope as "client" | "server" | "shared" | undefined,
        },
        expectedKeyVersion: args.expectedKeyVersion,
      }),
    );
  }

  async deleteSecret(secretId: string): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.secret.deleteSecret, { secretId: toId<"secret">(secretId) }),
    );
  }

  async setSecretRotationPolicy(secretId: string, rotateEveryDays: number | null): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.rotation.setSecretRotationPolicy, {
        secretId: toId<"secret">(secretId),
        rotateEveryDays,
      }),
    );
  }

  async setEnvironmentRotationPolicy(
    environmentId: string,
    rotateEveryDays: number | null,
  ): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.rotation.setEnvironmentRotationPolicy, {
        environmentId: toId<"environment">(environmentId),
        rotateEveryDays,
      }),
    );
  }

  async shareProject(args: {
    projectId: string;
    userEmail: string;
    encryptedProjectKey: string;
    confirmPayment?: boolean;
  }): Promise<ShareProjectResult> {
    const result: unknown = await this.withAuth(() =>
      this.client.action(api.projectShare.shareProject, {
        projectId: toId<"project">(args.projectId),
        userEmail: args.userEmail,
        encryptedProjectKey: args.encryptedProjectKey,
        confirmPayment: args.confirmPayment,
      }),
    );
    return result as ShareProjectResult;
  }

  async revokeShare(shareId: string): Promise<void> {
    await this.withAuth(() =>
      this.client.action(api.projectShare.revokeShare, { shareId: toId<"projectShare">(shareId) }),
    );
  }

  async listProjectShares(projectId: string): Promise<{ shares: SharedUser[] }> {
    const result = await this.withAuth(() =>
      this.client.query(api.projectShare.listActiveProjectSharesByProject, {
        projectId: toId<"project">(projectId),
      }),
    );
    return {
      shares: result.shares.map((share: ApiShareResponse) => ({
        id: String(share.id),
        email: share.userEmail,
        name: share.userName,
        publicKey: share.userPublicKey,
        sharedAt: share.sharedAt,
        role: share.role,
      })),
    };
  }

  async listSharedProjects(): Promise<ProjectListItem[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.projectShare.listActiveSharedProjectsForCurrentUser, {}),
    );
    return result.shares.map((share: ApiSharedProjectResponse) => ({
      id: String(share.projectId),
      name: share.projectName,
      slug: share.projectSlug,
      status: share.status as ProjectListItem["status"],
      isRestricted: share.isRestricted,
      isArchived: share.isArchived,
      ownerId: share.ownerId,
      createdAt: 0,
      updatedAt: 0,
    }));
  }

  async getProjectShare(projectId: string): Promise<{ encryptedProjectKey: string } | null> {
    return this.withAuth(() =>
      this.client.query(api.projectShare.getProjectShareByProjectForCurrentUser, {
        projectId: toId<"project">(projectId),
      }),
    );
  }

  async setShareRole(shareId: string, role: ShareRole): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.projectShare.setShareRole, {
        shareId: toId<"projectShare">(shareId),
        role,
      }),
    );
  }

  async grantProjectKeys(args: {
    projectId: string;
    keyVersion: number;
    grants: ProjectKeyGrant[];
  }): Promise<{ granted: number }> {
    return await this.withAuth(() =>
      this.client.mutation(api.organizationProject.grantProjectKeys, {
        ...args,
        projectId: toId<"project">(args.projectId),
      }),
    );
  }

  async revokeShareWithRotation({
    shareId,
    ...payload
  }: { shareId: string } & RotationPayload): Promise<void> {
    await this.withAuth(() =>
      this.client.action(api.projectShare.revokeShareWithRotation, {
        shareId: toId<"projectShare">(shareId),
        ...toRotationArgs(payload),
      }),
    );
  }

  async completePendingKeyRotation({
    pendingRotationId,
    ...payload
  }: { pendingRotationId: string } & RotationPayload): Promise<void> {
    await this.withAuth(() =>
      this.client.action(api.projectShare.completePendingKeyRotation, {
        pendingRotationId: toId<"pendingKeyRotation">(pendingRotationId),
        ...toRotationArgs(payload),
      }),
    );
  }

  async listServiceAccounts(projectId: string): Promise<ServiceAccount[]> {
    const result = await this.withAuth(() =>
      this.client.query(api.serviceAccount.listServiceAccounts, {
        projectId: toId<"project">(projectId),
      }),
    );
    return result.map((sa) => ({
      id: String(sa.id),
      name: sa.name,
      publicKey: sa.publicKey,
      revokedAt: sa.revokedAt,
    }));
  }

  async listAgentRuns(projectId: string, limit: number): Promise<AgentRunList> {
    return await this.withAuth(() =>
      this.client.query(api.agentRun.listAgentRuns, {
        projectId: toId<"project">(projectId),
        limit,
      }),
    );
  }

  async getProjectUsage(projectId: string): Promise<ProjectUsage> {
    return await this.withAuth(() =>
      this.client.query(api.usage.getProjectUsage, { projectId: toId<"project">(projectId) }),
    );
  }

  async getSecretHistory(secretId: string): Promise<SecretHistory> {
    const result = await this.withAuth(() =>
      this.client.query(api.secretHistory.getSecretHistory, {
        secretId: toId<"secret">(secretId),
      }),
    );
    return {
      secretId: String(result.secret.id),
      environmentId: String(result.secret.environmentId),
      folderId: result.secret.folderId,
      key: result.secret.key,
      isDeleted: result.secret.isDeleted,
      currentVersion: result.secret.currentVersion,
      encryptedValue: result.secret.encryptedValue,
      updatedByEmail: result.secret.updatedByEmail,
      updatedAt: result.secret.updatedAt,
      versions: result.versions.map((entry) => ({
        id: String(entry.id),
        version: entry.version,
        key: entry.key,
        encryptedValue: entry.encryptedValue,
        valueType: entry.valueType,
        scope: entry.scope,
        changeType: entry.changeType,
        changedBy: entry.changedBy,
        changedByEmail: entry.changedByEmail,
        changedAt: entry.changedAt,
      })),
      encryptedProjectKey: result.encryptedProjectKey,
      retentionLimit: result.retentionLimit,
    };
  }

  async restoreSecretVersion(secretId: string, version: number): Promise<void> {
    await this.withAuth(() =>
      this.client.mutation(api.secretHistory.restoreSecretVersion, {
        secretId: toId<"secret">(secretId),
        version,
      }),
    );
  }

  async getAllSecretHistoryForProject(projectId: string): Promise<RotationHistoryEntry[]> {
    const entries: RotationHistoryEntry[] = [];
    let cursor: string | null = null;
    let isDone = false;
    while (!isDone) {
      const result = await this.withAuth(() =>
        this.client.query(api.secretHistory.getSecretHistoryForRotation, {
          projectId: toId<"project">(projectId),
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
  }

  async getProPlan(): Promise<{ url: string; hasPro: boolean }> {
    const result = await this.withAuth(() => this.client.action(api.user.getProPlan, {}));
    return { url: result.checkoutLink ?? "", hasPro: result.hasPro };
  }

  async checkProPlan(): Promise<{ hasPro: boolean }> {
    const result = await this.withAuth(() => this.client.action(api.user.checkProPlan, {}));
    return { hasPro: result.hasProPlan };
  }

  async getShareLimits(projectId: string): Promise<ShareLimits> {
    return this.withAuth(() =>
      this.client.action(api.projectShare.getShareLimits, {
        projectId: toId<"project">(projectId),
      }),
    );
  }
}

let protectedApiInstance: ProtectedApi | null = null;

export function getProtectedApi(): ProtectedApi {
  if (!protectedApiInstance) {
    protectedApiInstance = new ProtectedApi();
  }
  return protectedApiInstance;
}

/** Null makes the next `getProtectedApi` start over. A test passes one with a client of its own. */
export function setProtectedApi(instance: ProtectedApi | null): void {
  protectedApiInstance = instance;
}
