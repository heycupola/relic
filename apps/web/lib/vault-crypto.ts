import { argon2id } from "hash-wasm";

/**
 * Browser-side counterpart to `@repo/crypto`.
 *
 * Every wire format matches the CLI byte for byte:
 * - Argon2id: 64 MiB memory, 3 iterations, parallelism 4, 32-byte output
 * - AES-256-GCM: 12-byte IV prepended to the ciphertext, base64 encoded
 * - RSA-OAEP: 2048-bit, SHA-256, SPKI/PKCS8 base64 keys
 * - Password-protected private keys: IV + AES-GCM ciphertext of the PKCS8 string
 *
 * Uses only WebCrypto and `hash-wasm` (WASM Argon2id), never Node's `Buffer`.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const IV_LENGTH = 12;
// NOTE: RSA-OAEP max plaintext size for 2048-bit key
const RSA_MAX_MESSAGE_SIZE = 190;

export type VaultCryptoErrorCode =
  | "INVALID_INPUT"
  | "INVALID_BASE64"
  | "INVALID_CIPHERTEXT"
  | "RSA_MESSAGE_TOO_LARGE"
  | "KEY_GENERATION_FAILED"
  | "KEY_DERIVATION_FAILED"
  | "KEY_EXPORT_FAILED"
  | "KEY_IMPORT_FAILED"
  | "ENCRYPTION_FAILED"
  | "DECRYPTION_FAILED"
  | "KEY_WRAP_FAILED"
  | "KEY_UNWRAP_FAILED"
  | "SECRET_LOCATION_REQUIRED";

export class VaultCryptoError extends Error {
  override cause?: unknown;

  constructor(
    public readonly code: VaultCryptoErrorCode,
    message: string,
    cause?: unknown,
  ) {
    super(message);
    this.name = "VaultCryptoError";
    this.cause = cause;
  }
}

export interface VaultRSAKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

export interface VaultSerializedKeyPair {
  publicKey: string;
  encryptedPrivateKey: string;
  salt: string;
}

function assertNonEmptyString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new VaultCryptoError("INVALID_INPUT", `${name} must be a non-empty string`);
  }
}

function assertValidBase64(value: string, name: string): void {
  const base64Regex = /^[A-Za-z0-9+/]*={0,2}$/;
  if (!base64Regex.test(value)) {
    throw new VaultCryptoError("INVALID_BASE64", `${name} contains invalid base64 characters`);
  }
}

function assertMinLength(data: Uint8Array, minLength: number, name: string): void {
  if (data.length < minLength) {
    throw new VaultCryptoError(
      "INVALID_CIPHERTEXT",
      `${name} is too short: expected at least ${minLength} bytes, got ${data.length}`,
    );
  }
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const arrayBuffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(arrayBuffer).set(data);
  return arrayBuffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  assertValidBase64(base64, "base64 input");
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch (error) {
    throw new VaultCryptoError("INVALID_BASE64", "base64 input is not valid base64", error);
  }
}

export async function generateRSAKeyPair(): Promise<VaultRSAKeyPair> {
  try {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: "RSA-OAEP",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
    );

    return {
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
    };
  } catch (error) {
    throw new VaultCryptoError("KEY_GENERATION_FAILED", "Failed to generate RSA key pair", error);
  }
}

export async function generateAESKey(): Promise<CryptoKey> {
  try {
    return await crypto.subtle.generateKey(
      {
        name: "AES-GCM",
        length: 256,
      },
      true,
      ["encrypt", "decrypt"],
    );
  } catch (error) {
    throw new VaultCryptoError("KEY_GENERATION_FAILED", "Failed to generate AES key", error);
  }
}

export function generateSalt(): string {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

export function generateIV(): Uint8Array {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  return iv;
}

// NOTE: Argon2id with OWASP params (64MB, 3 iter, 4 threads), matching @repo/crypto.
export async function deriveKeyFromPassword(password: string, salt: string): Promise<CryptoKey> {
  assertNonEmptyString(password, "password");
  assertNonEmptyString(salt, "salt");

  try {
    const saltBytes = base64ToBytes(salt);

    const hashHex = await argon2id({
      password,
      salt: saltBytes,
      memorySize: 65536,
      iterations: 3,
      parallelism: 4,
      hashLength: 32,
      outputType: "hex",
    });

    const keyBytes = new Uint8Array(
      hashHex.match(/.{2}/g)!.map((byte) => Number.parseInt(byte, 16)),
    );

    return await crypto.subtle.importKey(
      "raw",
      toArrayBuffer(keyBytes),
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError(
      "KEY_DERIVATION_FAILED",
      "Failed to derive key from password",
      error,
    );
  }
}

export async function exportPublicKey(publicKey: CryptoKey): Promise<string> {
  try {
    const exported = await crypto.subtle.exportKey("spki", publicKey);
    return bytesToBase64(new Uint8Array(exported));
  } catch (error) {
    throw new VaultCryptoError("KEY_EXPORT_FAILED", "Failed to export public key", error);
  }
}

export async function exportPrivateKey(privateKey: CryptoKey): Promise<string> {
  try {
    const exported = await crypto.subtle.exportKey("pkcs8", privateKey);
    return bytesToBase64(new Uint8Array(exported));
  } catch (error) {
    throw new VaultCryptoError("KEY_EXPORT_FAILED", "Failed to export private key", error);
  }
}

export async function importPublicKey(publicKeyStr: string): Promise<CryptoKey> {
  assertNonEmptyString(publicKeyStr, "publicKeyStr");

  try {
    return await crypto.subtle.importKey(
      "spki",
      toArrayBuffer(base64ToBytes(publicKeyStr)),
      {
        name: "RSA-OAEP",
        hash: "SHA-256",
      },
      true,
      ["encrypt", "wrapKey"],
    );
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("KEY_IMPORT_FAILED", "Failed to import public key", error);
  }
}

export async function importPrivateKey(
  privateKeyStr: string,
  extractable = false,
): Promise<CryptoKey> {
  assertNonEmptyString(privateKeyStr, "privateKeyStr");

  try {
    return await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(base64ToBytes(privateKeyStr)),
      {
        name: "RSA-OAEP",
        hash: "SHA-256",
      },
      extractable,
      ["decrypt", "unwrapKey"],
    );
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("KEY_IMPORT_FAILED", "Failed to import private key", error);
  }
}

// NOTE: IV prepended to ciphertext
export async function encryptPrivateKeyWithPassword(
  privateKey: CryptoKey,
  password: string,
  salt: string,
): Promise<string> {
  assertNonEmptyString(password, "password");
  assertNonEmptyString(salt, "salt");

  try {
    const derivedKey = await deriveKeyFromPassword(password, salt);
    const privateKeyData = await exportPrivateKey(privateKey);
    const iv = generateIV();

    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
      },
      derivedKey,
      encoder.encode(privateKeyData),
    );

    const combined = new Uint8Array(iv.length + encrypted.byteLength);
    combined.set(iv);
    combined.set(new Uint8Array(encrypted), iv.length);

    return bytesToBase64(combined);
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("ENCRYPTION_FAILED", "Failed to encrypt private key", error);
  }
}

export async function decryptPrivateKeyWithPassword(
  encryptedPrivateKey: string,
  password: string,
  salt: string,
  extractable = false,
): Promise<CryptoKey> {
  assertNonEmptyString(encryptedPrivateKey, "encryptedPrivateKey");
  assertNonEmptyString(password, "password");
  assertNonEmptyString(salt, "salt");

  try {
    const derivedKey = await deriveKeyFromPassword(password, salt);
    const combined = base64ToBytes(encryptedPrivateKey);

    assertMinLength(combined, IV_LENGTH + 1, "encrypted private key");

    const iv = combined.slice(0, IV_LENGTH);
    const ciphertext = combined.slice(IV_LENGTH);

    const decrypted = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
      },
      derivedKey,
      toArrayBuffer(ciphertext),
    );

    const privateKeyStr = decoder.decode(decrypted);
    return await importPrivateKey(privateKeyStr, extractable);
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError(
      "DECRYPTION_FAILED",
      "Failed to decrypt private key - incorrect password or corrupted data",
      error,
    );
  }
}

// NOTE: Max 190 bytes, use encryptWithAES for larger data
export async function encryptWithRSA(publicKey: CryptoKey, data: string): Promise<string> {
  assertNonEmptyString(data, "data");

  const encoded = encoder.encode(data);
  if (encoded.length > RSA_MAX_MESSAGE_SIZE) {
    throw new VaultCryptoError(
      "RSA_MESSAGE_TOO_LARGE",
      `Data too large for RSA encryption: ${encoded.length} bytes exceeds maximum of ${RSA_MAX_MESSAGE_SIZE} bytes`,
    );
  }

  try {
    const encrypted = await crypto.subtle.encrypt(
      {
        name: "RSA-OAEP",
      },
      publicKey,
      encoded,
    );

    return bytesToBase64(new Uint8Array(encrypted));
  } catch (error) {
    throw new VaultCryptoError("ENCRYPTION_FAILED", "RSA encryption failed", error);
  }
}

export async function decryptWithRSA(
  privateKey: CryptoKey,
  encryptedData: string,
): Promise<string> {
  assertNonEmptyString(encryptedData, "encryptedData");

  try {
    const decrypted = await crypto.subtle.decrypt(
      {
        name: "RSA-OAEP",
      },
      privateKey,
      toArrayBuffer(base64ToBytes(encryptedData)),
    );

    return decoder.decode(decrypted);
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("DECRYPTION_FAILED", "RSA decryption failed", error);
  }
}

export async function wrapAESKeyWithRSA(
  aesKey: CryptoKey,
  rsaPublicKey: CryptoKey,
): Promise<string> {
  try {
    const wrapped = await crypto.subtle.wrapKey("raw", aesKey, rsaPublicKey, {
      name: "RSA-OAEP",
    });

    return bytesToBase64(new Uint8Array(wrapped));
  } catch (error) {
    throw new VaultCryptoError("KEY_WRAP_FAILED", "Failed to wrap AES key with RSA", error);
  }
}

export async function unwrapAESKeyWithRSA(
  wrappedKey: string,
  rsaPrivateKey: CryptoKey,
  extractable = false,
): Promise<CryptoKey> {
  assertNonEmptyString(wrappedKey, "wrappedKey");

  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      toArrayBuffer(base64ToBytes(wrappedKey)),
      rsaPrivateKey,
      {
        name: "RSA-OAEP",
      },
      {
        name: "AES-GCM",
        length: 256,
      },
      extractable,
      ["encrypt", "decrypt"],
    );
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("KEY_UNWRAP_FAILED", "Failed to unwrap AES key with RSA", error);
  }
}

// NOTE: IV prepended to ciphertext
export async function encryptWithAES(
  aesKey: CryptoKey,
  data: string,
  additionalData?: Uint8Array,
): Promise<string> {
  assertNonEmptyString(data, "data");

  try {
    const iv = generateIV();

    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        ...(additionalData && { additionalData: toArrayBuffer(additionalData) }),
      },
      aesKey,
      encoder.encode(data),
    );

    const combined = new Uint8Array(iv.length + encrypted.byteLength);
    combined.set(iv);
    combined.set(new Uint8Array(encrypted), iv.length);

    return bytesToBase64(combined);
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("ENCRYPTION_FAILED", "AES encryption failed", error);
  }
}

// NOTE: Expects IV prepended
export async function decryptWithAES(
  aesKey: CryptoKey,
  encryptedData: string,
  additionalData?: Uint8Array,
): Promise<string> {
  assertNonEmptyString(encryptedData, "encryptedData");

  try {
    const combined = base64ToBytes(encryptedData);

    assertMinLength(combined, IV_LENGTH + 1, "encrypted data");

    const iv = combined.slice(0, IV_LENGTH);
    const ciphertext = combined.slice(IV_LENGTH);

    const decrypted = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        ...(additionalData && { additionalData: toArrayBuffer(additionalData) }),
      },
      aesKey,
      toArrayBuffer(ciphertext),
    );

    return decoder.decode(decrypted);
  } catch (error) {
    if (error instanceof VaultCryptoError) {
      throw error;
    }
    throw new VaultCryptoError("DECRYPTION_FAILED", "AES decryption failed", error);
  }
}

export async function createUserKeys(password: string): Promise<VaultSerializedKeyPair> {
  assertNonEmptyString(password, "password");

  const keyPair = await generateRSAKeyPair();
  const salt = generateSalt();

  const publicKey = await exportPublicKey(keyPair.publicKey);
  const encryptedPrivateKey = await encryptPrivateKeyWithPassword(
    keyPair.privateKey,
    password,
    salt,
  );

  return {
    publicKey,
    encryptedPrivateKey,
    salt,
  };
}

export async function createProjectKey(userPublicKey: string): Promise<{
  projectKey: CryptoKey;
  encryptedProjectKey: string;
}> {
  assertNonEmptyString(userPublicKey, "userPublicKey");

  const projectKey = await generateAESKey();
  const publicKey = await importPublicKey(userPublicKey);
  const encryptedProjectKey = await wrapAESKeyWithRSA(projectKey, publicKey);

  return {
    projectKey,
    encryptedProjectKey,
  };
}

export async function unwrapProjectKey(
  encryptedProjectKey: string,
  userEncryptedPrivateKey: string,
  userPassword: string,
  userSalt: string,
): Promise<CryptoKey> {
  assertNonEmptyString(encryptedProjectKey, "encryptedProjectKey");
  assertNonEmptyString(userEncryptedPrivateKey, "userEncryptedPrivateKey");
  assertNonEmptyString(userPassword, "userPassword");
  assertNonEmptyString(userSalt, "userSalt");

  const privateKey = await decryptPrivateKeyWithPassword(
    userEncryptedPrivateKey,
    userPassword,
    userSalt,
  );
  return await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey);
}

/**
 * Wraps a project key for organization members. The vault keeps its key non-extractable, and
 * wrapping needs an extractable one, so this asks for the password again and drops the key after.
 */
export async function buildProjectKeyGrants({
  encryptedProjectKey,
  encryptedPrivateKey,
  salt,
  password,
  members,
}: {
  encryptedProjectKey: string;
  encryptedPrivateKey: string;
  salt: string;
  password: string;
  members: Array<{ userId: string; publicKey: string | null }>;
}): Promise<Array<{ userId: string; publicKey: string; encryptedProjectKey: string }>> {
  const privateKey = await decryptPrivateKeyWithPassword(encryptedPrivateKey, password, salt);
  const projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey, true);
  return await Promise.all(
    members.flatMap(({ userId, publicKey }) =>
      publicKey
        ? [
            importPublicKey(publicKey)
              .then((key) => wrapAESKeyWithRSA(projectKey, key))
              .then((wrapped) => ({ userId, publicKey, encryptedProjectKey: wrapped })),
          ]
        : [],
    ),
  );
}

/** Marks a value that is bound to its location. A colon never occurs in base64. */
const BOUND_SECRET_PREFIX = "v2:";
const BOUND_SECRET_CONTEXT = "relic-secret-v2";

/**
 * Where a secret lives. Values in the bound format decrypt only at the location they
 * were encrypted for. Missing IDs are allowed for responses from older backends.
 */
export interface SecretLocation {
  key: string;
  environmentId?: string;
  folderId?: string | null;
}

export function isBoundSecret(encryptedValue: string): boolean {
  return encryptedValue.startsWith(BOUND_SECRET_PREFIX);
}

/**
 * AES-GCM additional data: context, environment ID, folder ID (empty at the environment
 * root) and key, each UTF-8 encoded after its byte length as a big-endian uint32.
 */
function secretAdditionalData(location: SecretLocation): Uint8Array {
  if (!location.key || !location.environmentId) {
    throw new VaultCryptoError(
      "SECRET_LOCATION_REQUIRED",
      "This secret is bound to its location, but its environment is unknown",
    );
  }
  const fields = [
    BOUND_SECRET_CONTEXT,
    location.environmentId,
    location.folderId ?? "",
    location.key,
  ].map((field) => encoder.encode(field));
  const data = new Uint8Array(fields.reduce((size, field) => size + 4 + field.length, 0));
  const view = new DataView(data.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length);
    data.set(field, offset + 4);
    offset += 4 + field.length;
  }
  return data;
}

export async function encryptSecret(projectKey: CryptoKey, secretValue: string): Promise<string> {
  return await encryptWithAES(projectKey, secretValue);
}

export async function decryptSecret(
  projectKey: CryptoKey,
  encryptedValue: string,
  location: SecretLocation,
): Promise<string> {
  if (!isBoundSecret(encryptedValue)) return await decryptWithAES(projectKey, encryptedValue);
  return await decryptWithAES(
    projectKey,
    encryptedValue.slice(BOUND_SECRET_PREFIX.length),
    secretAdditionalData(location),
  );
}
