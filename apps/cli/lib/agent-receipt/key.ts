import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { KEYCHAIN_SERVICE, type PrivateKeyKeychain, replaceFile } from "@repo/auth";
import { parsePrivateKey } from "./receipt";

const KEYCHAIN_NAME = "agent-receipt-key";
export const KEY_FILE = "device-key.pem";

export type KeyStorage = "keychain" | "file";
export interface ReceiptKey {
  privateKey: KeyObject;
  storage: KeyStorage;
}

export type ReceiptKeychain = Pick<PrivateKeyKeychain, "get" | "set">;

const systemKeychain: ReceiptKeychain = {
  async get() {
    const { secrets } = await import("bun");
    return secrets.get({ service: KEYCHAIN_SERVICE, name: KEYCHAIN_NAME });
  },
  async set(value) {
    const { secrets } = await import("bun");
    await secrets.set({ service: KEYCHAIN_SERVICE, name: KEYCHAIN_NAME, value });
  },
};

const generate = (): string =>
  generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }) as string;

/** Missing is null. Any other problem throws, so that a second key never takes the place of one. */
async function readKeyFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * The key of this device for receipts. It signs nothing else. `used` is where the newest receipt
 * says that its key was: when that place can't be read, this throws instead of going on with
 * another key.
 */
export async function loadReceiptKey(
  directory: string,
  used: KeyStorage | null,
  options: { create: boolean; keychain?: ReceiptKeychain },
): Promise<ReceiptKey | null> {
  const { create, keychain = systemKeychain } = options;
  const path = join(directory, KEY_FILE);
  const open = (pem: string, storage: KeyStorage) => ({
    privateKey: parsePrivateKey(pem),
    storage,
  });

  if (used !== "file") {
    try {
      const stored = await keychain.get();
      if (stored) return open(stored, "keychain");
      if (create) {
        const pem = generate();
        await keychain.set(pem);
        return open(pem, "keychain");
      }
    } catch (err) {
      if (used === "keychain") throw err;
      // No keychain on this computer.
    }
    if (used === "keychain") return null;
  }
  const stored = await readKeyFile(path);
  if (stored) return open(stored, "file");
  if (!create) return null;
  const pem = generate();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await replaceFile(path, pem);
  return open(pem, "file");
}
