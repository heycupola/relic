import { beforeAll, describe, expect, test } from "bun:test";
import {
  createUserKeys,
  decryptPrivateKeyWithPassword,
  type SerializedKeyPair,
} from "@repo/crypto";
import { isKeyPair } from "@repo/crypto/unlock";
import { createPrivateKeyStore, type PrivateKeyKeychain } from "./privateKey";

const PASSWORD = "Synthetic password 123!";
let keys: SerializedKeyPair;
let rotated: SerializedKeyPair;
let privateKey: CryptoKey;

beforeAll(async () => {
  keys = await createUserKeys(PASSWORD);
  rotated = await createUserKeys(PASSWORD);
  privateKey = await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, PASSWORD, keys.salt);
});

function setup({ password = null as string | null, fromEnv = false, broken = false } = {}) {
  const state = { content: null as string | null, reads: 0, asked: 0 };
  const refuse = async (): Promise<never> => {
    throw new Error("no keychain");
  };
  const keychain: PrivateKeyKeychain = broken
    ? { get: refuse, set: refuse, delete: refuse }
    : {
        async get() {
          state.reads++;
          return state.content;
        },
        async set(value) {
          state.content = value;
        },
        async delete() {
          state.content = null;
        },
      };
  const options = {
    keychain,
    getPassword: async () => {
      state.asked++;
      return password;
    },
    peekPassword: async () => password,
    isPasswordFromEnv: () => fromEnv,
  };
  return { state, options, store: createPrivateKeyStore(options) };
}

const owner = () => ({ userId: "user", publicKey: keys.publicKey });

describe("private key store", () => {
  test("a stored key opens the account in the next process without a password", async () => {
    const { state, options, store } = setup();
    expect(await store.unlockPrivateKey(keys)).toBeNull();
    expect(await store.savePrivateKey(privateKey, owner())).toBe(true);
    const next = createPrivateKeyStore(options);
    state.asked = 0;
    expect(await next.canUnlock(keys.publicKey)).toBe(true);
    expect(await isKeyPair((await next.unlockPrivateKey(keys))!, keys.publicKey)).toBe(true);
    expect(state.asked).toBe(0);
  });

  test("reads the keychain once in a process", async () => {
    const { state, store } = setup({ password: PASSWORD });
    await store.canUnlock();
    await store.unlockPrivateKey(keys);
    expect(state.reads).toBe(1);
  });

  test("ignores a stored key after a rotation and uses the password", async () => {
    const { store } = setup({ password: PASSWORD });
    await store.savePrivateKey(privateKey, owner());
    expect(await isKeyPair((await store.unlockPrivateKey(rotated))!, rotated.publicKey)).toBe(true);
  });

  test("RELIC_PASSWORD wins over a stored key", async () => {
    const { store } = setup({ password: "Wrong password 1!", fromEnv: true });
    await store.savePrivateKey(privateKey, owner());
    await expect(store.unlockPrivateKey(keys)).rejects.toMatchObject({ code: "DECRYPTION_FAILED" });
  });

  test("keeps the key in memory only where there is no keychain", async () => {
    const { store } = setup({ broken: true });
    expect(await store.savePrivateKey(privateKey, owner())).toBe(false);
    expect(await store.canUnlock(keys.publicKey)).toBe(true);
    await store.clearPrivateKey();
    expect(await store.canUnlock(keys.publicKey)).toBe(false);
  });

  test("a clear forgets the key, also what the keychain held", async () => {
    const { state, store } = setup();
    await store.savePrivateKey(privateKey, owner());
    await store.clearPrivateKey();
    expect(state.content).toBeNull();
    expect(await store.unlockPrivateKey(keys)).toBeNull();
  });
});
