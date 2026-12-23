export type VaultSecretValueType = "string" | "number" | "boolean";
export type VaultSecretScope = "client" | "server" | "shared";

export interface VaultUserKeys {
  publicKey: string;
  encryptedPrivateKey: string;
  salt: string;
}

export interface VaultProject {
  id: string;
  name: string;
  slug: string;
  description?: string;
  ownerId: string;
  isArchived: boolean;
  keyVersion: number;
  encryptedProjectKey: string;
  isOwner: boolean;
  ownerName?: string;
  organizationName?: string;
}

export interface VaultEnvironment {
  id: string;
  name: string;
  slug: string;
  description?: string;
  color?: string;
  sortOrder: number;
}

export interface VaultFolder {
  id: string;
  name: string;
  slug: string;
  path: string;
}

export interface VaultSecret {
  id: string;
  environmentId: string;
  folderId?: string;
  key: string;
  encryptedValue: string;
  valueType: VaultSecretValueType;
  scope: VaultSecretScope;
  encryptionKeyVersion: number;
  createdAt: number;
  updatedAt: number;
}

export interface VaultEnvironmentData {
  environment: VaultEnvironment;
  folders: VaultFolder[];
  secrets: VaultSecret[];
}

export interface VaultCreateSecretInput {
  environmentId: string;
  folderId?: string;
  key: string;
  encryptedValue: string;
  valueType: VaultSecretValueType;
  scope: VaultSecretScope;
  expectedKeyVersion: number;
}

export interface VaultUpdateSecretInput {
  secretId: string;
  updates: {
    key?: string;
    encryptedValue?: string;
    // The backend's updateSecret validator requires the current type even when unchanged.
    valueType: VaultSecretValueType;
    scope?: VaultSecretScope;
  };
  expectedKeyVersion: number;
}
