export interface DeviceCodeRequest {
  clientId?: string;
  scope?: string;
}

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

export interface DeviceTokenRequest {
  device_code: string;
}

export interface DeviceTokenResponse {
  session_token: string;
  token_type: string;
  expires_in: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string;
  hasPro: boolean;
  /** The plan as the server names it, such as "Pro trial". */
  planName?: string;
  /** False when the account has no plan, so its projects are read-only. */
  canWrite?: boolean;
  publicKey?: string;
  encryptedPrivateKey?: string;
  salt?: string;
  keysUpdatedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export type ProjectStatus = "owned" | "shared" | "archived" | "restricted";

export interface Project {
  id: string;
  name: string;
  slug: string;
  description?: string;
  ownerId: string;
  ownerPublicKey: string | null;
  organizationId: string | null;
  organizationName: string | null;
  canEdit: boolean;
  canManage: boolean;
  encryptedProjectKey: string;
  keyVersion: number;
  shareUsageCount: number;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
  status?: ProjectStatus;
  isRestricted?: boolean;
}

export type ProjectRole = "owner" | "admin" | "editor" | "viewer";
export type ShareRole = "editor" | "viewer";

export interface OrganizationSummary {
  id: string;
  name: string;
  canAddProjects: boolean;
}

export interface ProjectListItem {
  id: string;
  name: string;
  slug: string;
  status: ProjectStatus;
  isRestricted: boolean;
  isArchived: boolean;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
}

export interface Environment {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  description?: string;
  color?: string;
  sortOrder: number;
  rotateEveryDays?: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface Folder {
  id: string;
  environmentId: string;
  projectId: string;
  name: string;
  slug: string;
  path: string;
  description?: string;
  parentFolderId?: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export type SecretValueType = "string" | "number" | "boolean";
export type SecretScope = "client" | "server" | "shared";

export interface Secret {
  id: string;
  projectId: string;
  environmentId: string;
  folderId?: string;
  key: string;
  encryptedValue: string;
  valueType: SecretValueType;
  scope: SecretScope;
  description?: string;
  encryptionKeyVersion: number;
  tags?: string[];
  isDeleted: boolean;
  valueChangedAt?: number;
  rotateEveryDays?: number;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
}

export type SecretChangeType = "updated" | "deleted" | "restored";

export interface SecretVersion {
  id: string;
  version: number;
  key: string;
  encryptedValue: string;
  valueType: SecretValueType;
  scope: SecretScope;
  changeType: SecretChangeType;
  changedBy: string;
  changedByEmail: string | null;
  changedAt: number;
}

export interface SecretHistory {
  secretId: string;
  environmentId: string;
  folderId?: string;
  key: string;
  isDeleted: boolean;
  currentVersion: number | null;
  encryptedValue: string | null;
  updatedByEmail: string | null;
  updatedAt: number;
  versions: SecretVersion[];
  encryptedProjectKey: string;
  retentionLimit: number;
}

export interface EnvironmentData {
  environment: Environment;
  folders: Folder[];
  secrets: Secret[];
}

export interface ProjectShare {
  id: string;
  projectId: string;
  userId: string;
  encryptedProjectKey: string;
  sharedBy: string;
  sharedAt: number;
  revokedAt?: number;
}

export interface SharedUser {
  id: string;
  email: string;
  name: string;
  publicKey: string | null;
  sharedAt: number;
  role: ProjectRole;
}

export interface ServiceAccount {
  id: string;
  name: string;
  publicKey: string;
  revokedAt?: number;
}

export type ShareProjectResult =
  | { success: true; shareId: string }
  | { success: false; requiresProPlan: true; checkoutUrl: string | null; message: string }
  | { success: false; requiresConfirmation: true; freeLimit: number; message: string }
  | { success: false; message: string }
  | { status: "success"; shareId?: string; message?: string }
  | { status: "requiresProPlan"; checkoutUrl: string | null; message?: string }
  | { status: "requiresConfirmation"; freeLimit?: number; balance?: number; message?: string };

export type UnarchiveProjectResult =
  | { status: "success"; message?: string }
  | { status: "requiresConfirmation"; freeLimit: number; balance: number; message?: string };

export interface ShareLimits {
  hasPro: boolean;
  /** False when the included collaborators are the most a project can have. */
  canPurchaseShares?: boolean;
  freeShareLimit: number;
  purchasedSharesCount: number;
  totalSharesCount: number;
  unusedShares: number;
}

export type CreateProjectResult =
  | {
      status: "success";
      projectId: string;
      message?: string;
    }
  | {
      status: "requiresProPlan";
      checkoutUrl: string | null;
      message?: string;
    }
  | {
      status: "requiresConfirmation";
      balance: number;
      freeLimit: number;
      message?: string;
    };

export interface ProjectLimits {
  hasPro: boolean;
  freeLimit: number;
  totalProjectsCount: number;
  purchasedProjectsCount: number;
  unusedProjects: number;
  includedUsage: number;
}

export interface ApiShareResponse {
  id: string;
  userEmail: string;
  userName: string;
  userPublicKey: string | null;
  sharedAt: number;
  role: ProjectRole;
}

export interface ApiSharedProjectResponse {
  projectId: string;
  projectName: string;
  projectSlug: string;
  status: string;
  isRestricted: boolean;
  isArchived: boolean;
  ownerId: string;
}
