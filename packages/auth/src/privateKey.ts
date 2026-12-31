import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import { parsePrivateKey, serializePrivateKey } from "@repo/crypto/unlock";
import { getPasswordFromStorage, getStoredPassword, isPasswordFromEnv } from "./password";
import { KEYCHAIN_SERVICE } from "./paths";

const SECRETS_NAME = "private-key";

/** The keys of the account as the backend or the local cache has them. */
export interface AccountKeys {
  encryptedPrivateKey: string;
  salt: string;
  /** Pass it where it is known: it shows that a stored key is out of date after a rotation. */
  publicKey?: string | null;
}

export interface StoredPrivateKeyOwner {
  userId: string;
  publicKey: string;
}

interface StoredPrivateKey extends StoredPrivateKeyOwner {
  key: string;
}

/** Where the private key is saved. Every call may throw where the device has no keychain. */
export interface PrivateKeyKeychain {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  delete(): Promise<unknown>;
}

export interface PrivateKeyStoreOptions {
  keychain?: PrivateKeyKeychain;
  /** The password at hand, or the one typed at the prompt. */
  getPassword?: () => Promise<string | null>;
  /** The password at hand. Never asks for it. */
  peekPassword?: () => Promise<string | null>;
  isPasswordFromEnv?: () => boolean;
}

const systemKeychain: PrivateKeyKeychain = {
  async get() {
    const { secrets } = await import("bun");
    return secrets.get({ service: KEYCHAIN_SERVICE, name: SECRETS_NAME });
  },
  async set(value) {
    const { secrets } = await import("bun");
    await secrets.set({ service: KEYCHAIN_SERVICE, name: SECRETS_NAME, value });
  },
  async delete() {
    const { secrets } = await import("bun");
    return secrets.delete({ service: KEYCHAIN_SERVICE, name: SECRETS_NAME });
  },
};

function parseStored(value: string | null): StoredPrivateKey | null {
  if (!value) return null;
  try {
    const stored = JSON.parse(value) as Partial<StoredPrivateKey>;
    const { userId, publicKey, key } = stored;
    if (typeof userId !== "string" || typeof publicKey !== "string" || typeof key !== "string") {
      return null;
    }
    return { userId, publicKey, key };
  } catch {
    return null;
  }
}

/**
 * The private key of a device that got it from another device or a recovery code, so nobody
 * types the master password there. Like the password, it is in the keychain or only in memory.
 */
export function createPrivateKeyStore({
  keychain = systemKeychain,
  getPassword = getPasswordFromStorage,
  peekPassword = getStoredPassword,
  isPasswordFromEnv: isFromEnv = isPasswordFromEnv,
}: PrivateKeyStoreOptions = {}) {
  let held: StoredPrivateKey | null = null;
  let keychainRead: Promise<StoredPrivateKey | null> | null = null;

  // Each keychain read can trigger an OS access prompt, so there is one for the whole process.
  async function read(): Promise<StoredPrivateKey | null> {
    if (held) return held;
    const reading = (keychainRead ??= keychain
      .get()
      .then(parseStored)
      .catch(() => null));
    const stored = await reading;
    // A save or a clear that came in between knows better.
    return held ?? (keychainRead === reading ? stored : null);
  }

  /** Holds the key in this process. True when the keychain took it too. */
  async function savePrivateKey(
    privateKey: CryptoKey,
    owner: StoredPrivateKeyOwner,
  ): Promise<boolean> {
    const stored: StoredPrivateKey = {
      userId: owner.userId,
      publicKey: owner.publicKey,
      key: await serializePrivateKey(privateKey),
    };
    held = stored;
    try {
      await keychain.set(JSON.stringify(stored));
      return true;
    } catch {
      return false;
    }
  }

  async function clearPrivateKey(): Promise<void> {
    held = null;
    keychainRead = null;
    await keychain.delete().catch(() => {});
  }

  /** The stored key, unless the account has other keys by now. */
  async function getStoredPrivateKey(publicKey?: string | null): Promise<CryptoKey | null> {
    const stored = await read();
    if (!stored || (publicKey && stored.publicKey !== publicKey)) return null;
    return parsePrivateKey(stored.key, stored.publicKey).catch(() => null);
  }

  /** Whether this device can open the account without asking. Never prompts for the password. */
  async function canUnlock(publicKey?: string | null): Promise<boolean> {
    if (isFromEnv()) return true;
    const stored = await read();
    if (stored && (!publicKey || stored.publicKey === publicKey)) return true;
    return (await peekPassword()) !== null;
  }

  /**
   * The private key of the account, from RELIC_PASSWORD, the stored key or the password, in
   * this order. Null when this device has none of them. Throws a CryptoError for a wrong password.
   */
  async function unlockPrivateKey(keys: AccountKeys): Promise<CryptoKey | null> {
    if (!isFromEnv()) {
      const stored = await getStoredPrivateKey(keys.publicKey);
      if (stored) return stored;
    }
    const password = await getPassword();
    if (!password) return null;
    return decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, password, keys.salt);
  }

  return { canUnlock, clearPrivateKey, getStoredPrivateKey, savePrivateKey, unlockPrivateKey };
}

export const { canUnlock, clearPrivateKey, getStoredPrivateKey, savePrivateKey, unlockPrivateKey } =
  createPrivateKeyStore();
