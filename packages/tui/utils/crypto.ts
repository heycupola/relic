import { type AccountKeys, unlockPrivateKey } from "@repo/auth";
import {
  CryptoError,
  decryptSecret,
  encryptSecret,
  type SecretLocation,
  unwrapAESKeyWithRSA,
} from "@repo/crypto";

export class ProjectKeyError extends Error {
  constructor(
    message: string,
    public readonly code: "LOCKED" | "DECRYPTION_FAILED" | "UNKNOWN",
    public readonly originalError?: Error,
  ) {
    super(message);
    this.name = "ProjectKeyError";
  }
}

export async function getProjectKey(
  encryptedProjectKey: string,
  keys: AccountKeys,
): Promise<CryptoKey> {
  try {
    const privateKey = await unlockPrivateKey(keys);
    if (!privateKey) {
      throw new ProjectKeyError(
        "This device can no longer open your secrets. Restart Relic to unlock it.",
        "LOCKED",
      );
    }
    return await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey);
  } catch (error) {
    if (error instanceof ProjectKeyError) throw error;
    const originalError = error instanceof Error ? error : new Error(String(error));
    if (error instanceof CryptoError && error.code === "DECRYPTION_FAILED") {
      throw new ProjectKeyError(
        "Failed to decrypt project key. The stored password may be incorrect or your keys may have been rotated.",
        "DECRYPTION_FAILED",
        originalError,
      );
    }
    throw new ProjectKeyError(
      `Failed to unwrap project key: ${originalError.message}`,
      "UNKNOWN",
      originalError,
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
