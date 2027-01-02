import {
  type AccountKeys,
  canUnlock,
  getPasswordFromStorage,
  PasswordPromptCancelledError,
  unlockPrivateKey,
  wasPasswordTyped,
} from "@repo/auth";
import {
  decryptSecret,
  type EncryptedSecret,
  encryptSecret,
  type SecretLocation,
  unwrapAESKeyWithRSA,
} from "@repo/crypto";
import { NO_PASSWORD_MESSAGE } from "./cli";
import { resolveSecretReferences, type SecretReferenceOptions } from "./references";
import { trackCliError } from "./telemetry";

export class ProjectKeyError extends Error {
  constructor(
    message: string,
    public readonly code: "NO_PASSWORD" | "DECRYPTION_FAILED" | "UNKNOWN",
    public readonly originalError?: Error,
  ) {
    super(message);
    this.name = "ProjectKeyError";
  }
}

/**
 * Whether the commands of this device can open the account: with the private key or the master
 * password that is saved here, or with the password that is typed now where there is no keychain.
 */
export async function ensureUnlocked(publicKey?: string | null): Promise<boolean> {
  return (await canUnlock(publicKey)) || (await getPasswordFromStorage()) !== null;
}

export async function getProjectKey(
  encryptedProjectKey: string,
  keys: AccountKeys,
): Promise<CryptoKey> {
  try {
    const privateKey = await unlockPrivateKey(keys);
    if (!privateKey) throw new ProjectKeyError(NO_PASSWORD_MESSAGE, "NO_PASSWORD");
    return await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey);
  } catch (error) {
    if (error instanceof ProjectKeyError || error instanceof PasswordPromptCancelledError) {
      throw error;
    }
    const errorMessage = error instanceof Error ? error.message : String(error);

    trackCliError(error, { action: "decrypt_project_key" });

    if (errorMessage.includes("DECRYPTION_FAILED") || errorMessage.includes("incorrect password")) {
      throw new ProjectKeyError(
        wasPasswordTyped()
          ? "Incorrect master password."
          : "Failed to decrypt project key. Your stored password may be incorrect.",
        "DECRYPTION_FAILED",
        error instanceof Error ? error : new Error(String(error)),
      );
    }

    throw new ProjectKeyError(
      `Failed to unwrap project key: ${errorMessage}`,
      "UNKNOWN",
      error instanceof Error ? error : new Error(String(error)),
    );
  }
}

export async function encryptSecretValue(projectKey: CryptoKey, value: string): Promise<string> {
  return await encryptSecret(projectKey, value);
}

export async function decryptSecretValue(
  projectKey: CryptoKey,
  encryptedValue: string,
  location: SecretLocation,
): Promise<string> {
  return await decryptSecret(projectKey, encryptedValue, location);
}

export interface DecryptedSecret {
  key: string;
  value: string;
}

export async function decryptSecrets(
  projectKey: CryptoKey,
  secrets: EncryptedSecret[],
  references?: SecretReferenceOptions,
): Promise<DecryptedSecret[]> {
  const decrypted: DecryptedSecret[] = [];

  for (const secret of secrets) {
    try {
      const value = await decryptSecretValue(projectKey, secret.encryptedValue, secret);
      decrypted.push({ key: secret.key, value });
    } catch (error) {
      trackCliError(error, { action: "decrypt_secret" });
      throw new Error(`Failed to decrypt secret "${secret.key}": ${error}`);
    }
  }

  if (!references || decrypted.length === 0) return decrypted;

  return await resolveSecretReferences(decrypted, {
    location: references.location,
    load: async (target) => {
      const encrypted = await references.load(target);
      if (!encrypted) return undefined;
      try {
        return await decryptSecretValue(projectKey, encrypted.encryptedValue, encrypted);
      } catch (error) {
        throw new Error(
          `Failed to decrypt referenced secret "${target.key}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  });
}
