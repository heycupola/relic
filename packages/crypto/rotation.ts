import {
  createProjectKey,
  decryptSecret,
  type EncryptedSecret,
  encryptBoundSecret,
  encryptSecret,
  importPublicKey,
  isBoundSecret,
  wrapAESKeyWithRSA,
} from "./index";

export interface RotationShare {
  id: string;
  email: string;
  publicKey: string | null;
}

export interface RotationServiceAccount {
  id: string;
  name?: string;
  publicKey: string;
  revokedAt?: number;
}

export interface RotationSecret extends EncryptedSecret {
  id: string;
}

export interface RotationHistoryEntry extends EncryptedSecret {
  id: string;
}

export interface RotationInput {
  revokedShareId: string;
  currentProjectKey: CryptoKey;
  ownerPublicKey: string;
  /** Set when an organization admin rotates a project whose key belongs to someone else. */
  ownerId?: string;
  shares: RotationShare[];
  serviceAccounts: RotationServiceAccount[];
  secrets: RotationSecret[];
  history?: RotationHistoryEntry[];
}

export interface RotationPayload {
  newEncryptedProjectKey: string;
  wrappedForOwnerId?: string;
  rewrappedShares: Array<{ shareId: string; newEncryptedProjectKey: string }>;
  reEncryptedSecrets: Array<{ secretId: string; newEncryptedValue: string }>;
  rewrappedServiceAccounts: Array<{ serviceAccountId: string; newEncryptedProjectKey: string }>;
  reEncryptedHistory: Array<{ historyId: string; newEncryptedValue: string }>;
}

export async function wrapProjectKeyFor(projectKey: CryptoKey, publicKey: string): Promise<string> {
  return await wrapAESKeyWithRSA(projectKey, await importPublicKey(publicKey));
}

export interface ProjectKeyGrant {
  userId: string;
  publicKey: string;
  encryptedProjectKey: string;
}

/** Wraps a project key for organization members. Members without keys of their own are skipped. */
export async function buildProjectKeyGrants(
  projectKey: CryptoKey,
  members: Array<{ userId: string; publicKey: string | null }>,
): Promise<ProjectKeyGrant[]> {
  return await Promise.all(
    members.flatMap(({ userId, publicKey }) =>
      publicKey
        ? [
            wrapProjectKeyFor(projectKey, publicKey).then((encryptedProjectKey) => ({
              userId,
              publicKey,
              encryptedProjectKey,
            })),
          ]
        : [],
    ),
  );
}

/** Keeps each value in the format it already uses, bound to the same location. */
async function reEncrypt(
  secret: EncryptedSecret,
  currentProjectKey: CryptoKey,
  newProjectKey: CryptoKey,
): Promise<string> {
  const plaintext = await decryptSecret(currentProjectKey, secret.encryptedValue, secret);
  return isBoundSecret(secret.encryptedValue)
    ? await encryptBoundSecret(newProjectKey, plaintext, secret)
    : await encryptSecret(newProjectKey, plaintext);
}

/**
 * Entries that don't decrypt with the current key are skipped; the server purges
 * anything left on a retired key version after rotation.
 */
export async function reEncryptHistoryEntries(
  entries: RotationHistoryEntry[],
  currentProjectKey: CryptoKey,
  newProjectKey: CryptoKey,
): Promise<Array<{ historyId: string; newEncryptedValue: string }>> {
  const results = await Promise.all(
    entries.map(async (entry) => {
      try {
        return {
          historyId: entry.id,
          newEncryptedValue: await reEncrypt(entry, currentProjectKey, newProjectKey),
        };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((result) => result !== null);
}

/**
 * The server rejects a rotation unless every remaining share, active service account, and secret
 * is included. History entries that can't be re-encrypted are dropped; the server deletes them.
 */
export async function buildRotationPayload({
  revokedShareId,
  currentProjectKey,
  ownerPublicKey,
  ownerId,
  shares,
  serviceAccounts,
  secrets,
  history = [],
}: RotationInput): Promise<RotationPayload> {
  const remainingShares = shares.filter((s) => s.id !== revokedShareId);
  const sharesWithoutKeys = remainingShares.filter((s) => !s.publicKey);
  if (sharesWithoutKeys.length > 0) {
    const emails = sharesWithoutKeys.map((s) => s.email).join(", ");
    const verb = sharesWithoutKeys.length === 1 ? "has" : "have";
    throw new Error(
      `Cannot rotate keys: ${emails} ${verb} no encryption keys yet. Revoke them first or ask them to finish setup.`,
    );
  }
  const sharesWithKeys = remainingShares.flatMap((s) =>
    s.publicKey ? [{ id: s.id, publicKey: s.publicKey }] : [],
  );

  const { encryptedProjectKey: newEncryptedProjectKey, projectKey: newProjectKey } =
    await createProjectKey(ownerPublicKey);

  const [reEncryptedSecrets, rewrappedShares, rewrappedServiceAccounts, reEncryptedHistory] =
    await Promise.all([
      Promise.all(
        secrets.map(async (secret) => ({
          secretId: secret.id,
          newEncryptedValue: await reEncrypt(secret, currentProjectKey, newProjectKey),
        })),
      ),
      Promise.all(
        sharesWithKeys.map(async (s) => ({
          shareId: s.id,
          newEncryptedProjectKey: await wrapProjectKeyFor(newProjectKey, s.publicKey),
        })),
      ),
      Promise.all(
        serviceAccounts
          .filter((sa) => sa.revokedAt === undefined)
          .map(async (sa) => ({
            serviceAccountId: sa.id,
            newEncryptedProjectKey: await wrapProjectKeyFor(newProjectKey, sa.publicKey),
          })),
      ),
      reEncryptHistoryEntries(history, currentProjectKey, newProjectKey),
    ]);

  return {
    newEncryptedProjectKey,
    ...(ownerId === undefined ? {} : { wrappedForOwnerId: ownerId }),
    rewrappedShares,
    reEncryptedSecrets,
    rewrappedServiceAccounts,
    reEncryptedHistory,
  };
}
