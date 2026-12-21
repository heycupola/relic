import {
  createProjectKey,
  decryptSecret,
  encryptSecret,
  importPublicKey,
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

export interface RotationSecret {
  id: string;
  encryptedValue: string;
}

export interface RotationHistoryEntry {
  id: string;
  encryptedValue: string;
}

export interface RotationInput {
  revokedShareId: string;
  currentProjectKey: CryptoKey;
  ownerPublicKey: string;
  shares: RotationShare[];
  serviceAccounts: RotationServiceAccount[];
  secrets: RotationSecret[];
  history?: RotationHistoryEntry[];
}

export interface RotationPayload {
  newEncryptedProjectKey: string;
  rewrappedShares: Array<{ shareId: string; newEncryptedProjectKey: string }>;
  reEncryptedSecrets: Array<{ secretId: string; newEncryptedValue: string }>;
  rewrappedServiceAccounts: Array<{ serviceAccountId: string; newEncryptedProjectKey: string }>;
  reEncryptedHistory: Array<{ historyId: string; newEncryptedValue: string }>;
}

export async function wrapProjectKeyFor(projectKey: CryptoKey, publicKey: string): Promise<string> {
  return await wrapAESKeyWithRSA(projectKey, await importPublicKey(publicKey));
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
        const plaintext = await decryptSecret(currentProjectKey, entry.encryptedValue);
        return {
          historyId: entry.id,
          newEncryptedValue: await encryptSecret(newProjectKey, plaintext),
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
          newEncryptedValue: await encryptSecret(
            newProjectKey,
            await decryptSecret(currentProjectKey, secret.encryptedValue),
          ),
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
    rewrappedShares,
    reEncryptedSecrets,
    rewrappedServiceAccounts,
    reEncryptedHistory,
  };
}
