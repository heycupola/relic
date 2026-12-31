import type { AccountKeys } from "@repo/auth";
import { importPublicKey, unwrapAESKeyWithRSA, wrapAESKeyWithRSA } from "@repo/crypto";

// Mirrors the backend vault schema: refs are UUID v4 and wrapped keys are RSA-OAEP-2048 output.
const VAULT_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RSA_WRAPPED_AES_KEY = /^[A-Za-z0-9+/]{342}==$/;

export interface RewrappedVaultItem {
  ref: string;
  revision: number;
  wrappedKey: string;
}

/** The current keys of the account, and how this device opens the private one. */
export interface VaultUnlockMaterial {
  encryptedPrivateKey?: string | null;
  salt?: string | null;
  publicKey?: string | null;
  unlock: (keys: AccountKeys) => Promise<CryptoKey | null>;
}

export type VaultRewrapErrorCode =
  | "MALFORMED_VAULT"
  | "NO_KEYS"
  | "LOCKED"
  | "DECRYPTION_FAILED"
  | "REWRAP_FAILED";

// Messages never carry refs, keys or ciphertext.
export class VaultRewrapError extends Error {
  constructor(
    message: string,
    public readonly code: VaultRewrapErrorCode,
  ) {
    super(message);
    this.name = "VaultRewrapError";
  }
}

function malformed(): never {
  throw new VaultRewrapError(
    "Cannot rotate keys: the vault returned unexpected data. Reload and try again.",
    "MALFORMED_VAULT",
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Keeps only the envelope fields so ciphertext is dropped as soon as a page arrives.
function toEnvelope(item: unknown): RewrappedVaultItem {
  if (!isRecord(item)) malformed();
  const { ref, revision, wrappedKey } = item;
  if (
    typeof ref !== "string" ||
    !VAULT_REF.test(ref) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    typeof wrappedKey !== "string" ||
    !RSA_WRAPPED_AES_KEY.test(wrappedKey)
  ) {
    malformed();
  }
  return { ref, revision, wrappedKey };
}

export async function loadVaultEnvelopes(
  fetchPage: (cursor: string | null) => Promise<unknown>,
): Promise<RewrappedVaultItem[]> {
  const envelopes: RewrappedVaultItem[] = [];
  const refs = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;

  do {
    const page = await fetchPage(cursor);
    if (!isRecord(page) || !Array.isArray(page.items)) malformed();
    const next = page.cursor;
    if (next !== null && (typeof next !== "string" || next.length === 0)) malformed();

    for (const item of page.items) {
      const envelope = toEnvelope(item);
      if (refs.has(envelope.ref)) malformed();
      refs.add(envelope.ref);
      envelopes.push(envelope);
    }

    if (next !== null) {
      if (seenCursors.has(next)) malformed();
      seenCursors.add(next);
    }
    cursor = next;
  } while (cursor !== null);

  return envelopes;
}

export async function rewrapVaultEnvelopes(args: {
  envelopes: RewrappedVaultItem[];
  unlock: VaultUnlockMaterial;
  newPublicKey: string;
}): Promise<RewrappedVaultItem[]> {
  const { encryptedPrivateKey, salt, publicKey, unlock } = args.unlock;
  if (!encryptedPrivateKey || !salt) {
    throw new VaultRewrapError(
      "Cannot rotate keys: your current encryption keys were not found.",
      "NO_KEYS",
    );
  }

  let privateKey: CryptoKey | null;
  try {
    privateKey = await unlock({ encryptedPrivateKey, salt, publicKey });
  } catch {
    throw new VaultRewrapError(
      "Cannot rotate keys: the stored password does not unlock your current keys.",
      "DECRYPTION_FAILED",
    );
  }
  if (!privateKey) {
    throw new VaultRewrapError(
      "Cannot rotate keys: unlock this device first so vault items can be rewrapped.",
      "LOCKED",
    );
  }
  const currentKey = privateKey;

  let newKey: CryptoKey;
  try {
    newKey = await importPublicKey(args.newPublicKey);
  } catch {
    throw new VaultRewrapError(
      "Cannot rotate keys: the new public key is invalid.",
      "REWRAP_FAILED",
    );
  }

  return Promise.all(
    args.envelopes.map(async ({ ref, revision, wrappedKey }) => {
      let wrapped: string;
      try {
        const dataKey = await unwrapAESKeyWithRSA(wrappedKey, currentKey);
        wrapped = await wrapAESKeyWithRSA(dataKey, newKey);
      } catch {
        throw new VaultRewrapError(
          "Cannot rotate keys: a vault item could not be rewrapped. Reload and try again.",
          "REWRAP_FAILED",
        );
      }
      if (!RSA_WRAPPED_AES_KEY.test(wrapped) || wrapped === wrappedKey) {
        throw new VaultRewrapError(
          "Cannot rotate keys: a vault item could not be rewrapped. Reload and try again.",
          "REWRAP_FAILED",
        );
      }
      return { ref, revision, wrappedKey: wrapped };
    }),
  );
}

/**
 * Returns `undefined` for an empty vault so the request stays identical to older clients and no
 * private key is needed. Throws before any write if any item cannot be rewrapped.
 */
export async function buildVaultRewrap(args: {
  fetchPage: (cursor: string | null) => Promise<unknown>;
  loadUnlockMaterial: () => Promise<VaultUnlockMaterial>;
  newPublicKey: string;
}): Promise<RewrappedVaultItem[] | undefined> {
  const envelopes = await loadVaultEnvelopes(args.fetchPage);
  if (envelopes.length === 0) return undefined;

  return rewrapVaultEnvelopes({
    envelopes,
    unlock: await args.loadUnlockMaterial(),
    newPublicKey: args.newPublicKey,
  });
}
