import type { ProjectRole, ProjectStatus, SecretScope, SecretValueType } from "./api";

export type { ProjectStatus, SecretScope, SecretValueType };

export interface Project {
  id: string;
  name: string;
  status: ProjectStatus;
  isOwner: boolean;
  canManage: boolean;
  organizationName: string | null;
}

export interface Environment {
  id: string;
  name: string;
  rotateEveryDays?: number;
}

export interface Folder {
  id: string;
  name: string;
  environmentId: string;
}

export interface Secret {
  id: string;
  key: string;
  encryptedValue?: string;
  encryptionKeyVersion?: number;
  type?: SecretValueType;
  scope?: SecretScope;
  folderId?: string;
  environmentId: string;
  valueChangedAt?: number;
  rotateEveryDays?: number;
}

export interface SharedUser {
  id: string;
  email: string;
  name: string;
  publicKey: string | null;
  role: ProjectRole;
}

export interface LogEntry {
  id: string;
  action: string;
  timestamp: number;
  user: string;
}

export type ViewLevel = "environments" | "environment" | "folder";

export type ModalType =
  | "none"
  | "createEnv"
  | "createFolder"
  | "createSecret"
  | "manageCollaborators"
  | "approveMembers"
  | "secretHistory"
  | "commandPalette"
  | "bulkImport"
  | "logout"
  | "password";
