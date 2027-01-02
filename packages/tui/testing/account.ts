import { mock } from "bun:test";
import * as auth from "@repo/auth";
import {
  createUserKeys,
  decryptPrivateKeyWithPassword,
  type SerializedKeyPair,
} from "@repo/crypto";
import { serializePrivateKey, type WrappedPrivateKey } from "@repo/crypto/unlock";
import type { ConvexHttpClient } from "convex/browser";
import { type FunctionReference, getFunctionName } from "convex/server";

/**
 * An account on a server that lives in memory, and what this device has saved for it. The crypto
 * and the shared logic of `@repo/auth` are the real ones. Only the keychain and the network are not.
 */
export const PASSWORD = "Tr0ub4dor&3";

type Keys = SerializedKeyPair;
interface Link {
  id: string;
  deviceName: string;
  publicKey: string;
  createdAt: number;
  expiresAt: number;
  status: "pending" | "approved" | "denied";
  sealedPrivateKey?: string;
}

export const server = {
  keys: null as Keys | null,
  copies: [] as auth.AccountCopy[],
  links: [] as Link[],
  /** Every call that changed something, with its arguments. */
  writes: [] as { name: string; args: any }[],
  /** Thrown by the next call of this function. */
  failures: new Map<string, Error>(),
};

// Making keys is slow, so every test gets the same ones.
export const accountKeys = await createUserKeys(PASSWORD);
export const accountPrivateKey = await decryptPrivateKeyWithPassword(
  accountKeys.encryptedPrivateKey,
  PASSWORD,
  accountKeys.salt,
);

/** What the keychain of this device would hold. */
export const device = {
  password: null as string | null,
  privateKey: null as CryptoKey | null,
  /** The public key of it. */
  privateKeyOf: accountKeys.publicKey,
};

let nextId = 0;
const newId = () => `id-${++nextId}`;

const functions: Record<string, (args: any) => unknown> = {
  "user:getCurrentUser": () => ({ id: "u1", email: "ada@example.com", ...server.keys }),
  "unlockMethod:list": () => server.copies,
  "unlockMethod:saveRecoveryCode": (copy: WrappedPrivateKey) => {
    const replaced = server.copies.some((other) => other.kind === "recovery_code");
    server.copies = [
      ...server.copies.filter((other) => other.kind !== "recovery_code"),
      { ...copy, id: newId(), kind: "recovery_code", createdAt: Date.now() },
    ];
    return { id: "copy", replaced };
  },
  "unlockMethod:remove": ({ id }) => {
    server.copies = server.copies.filter((copy) => copy.id !== id);
  },
  "userKey:updatePassword": (args) => {
    server.keys = {
      publicKey: server.keys!.publicKey,
      encryptedPrivateKey: args.newEncryptedPrivateKey,
      salt: args.newSalt,
    };
  },
  "deviceLink:request": (args) => {
    const now = Date.now();
    const link: Link = {
      ...args,
      id: newId(),
      createdAt: now,
      expiresAt: now + 600_000,
      status: "pending",
    };
    server.links.push(link);
    return { id: link.id, expiresAt: link.expiresAt };
  },
  "deviceLink:get": ({ id }) => server.links.find((link) => link.id === id) ?? null,
  "deviceLink:approve": ({ id, sealedPrivateKey }) => {
    Object.assign(
      server.links.find((link) => link.id === id)!,
      {
        status: "approved",
        sealedPrivateKey,
      },
    );
  },
  "deviceLink:deny": ({ id }) => {
    server.links.find((link) => link.id === id)!.status = "denied";
  },
  "deviceLink:finish": ({ id }) => {
    server.links = server.links.filter((link) => link.id !== id);
  },
};

async function call(ref: FunctionReference<any>, args: unknown): Promise<unknown> {
  const name = getFunctionName(ref);
  const failure = server.failures.get(name);
  server.failures.delete(name);
  if (failure) throw failure;
  return functions[name]!(args);
}

export const client = {
  setAuth: () => {},
  clearAuth: () => {},
  query: call,
  mutation: async (ref: FunctionReference<any>, args: unknown) => {
    const result = await call(ref, args);
    server.writes.push({ name: getFunctionName(ref), args });
    return result;
  },
} as unknown as ConvexHttpClient;

export const writesOf = (name: string) =>
  server.writes.filter((write) => write.name === name).map((write) => write.args);

export function resetAccount(): void {
  Object.assign(server, { keys: accountKeys, copies: [], links: [], writes: [] });
  server.failures.clear();
  Object.assign(presence, { answer: "confirmed", asked: 0 });
  Object.assign(device, {
    password: null,
    privateKey: null,
    privateKeyOf: accountKeys.publicKey,
  });
}

// The keychain and the key cache of the person who runs the tests stay as they are.
const getStoredPassword = async () => device.password;
const actual = { ...auth };
/** The real store, new for each call because it remembers what it has read once. */
const store = () =>
  actual.createPrivateKeyStore({
    getPassword: getStoredPassword,
    peekPassword: getStoredPassword,
    isPasswordFromEnv: () => false,
    keychain: {
      get: async () =>
        device.privateKey &&
        JSON.stringify({
          userId: "u1",
          publicKey: device.privateKeyOf,
          key: await serializePrivateKey(device.privateKey),
        }),
      set: async () => {},
      delete: async () => {},
    },
  });
const getStoredPrivateKey = (publicKey?: string | null) => store().getStoredPrivateKey(publicKey);
const deviceStore = { getStoredPrivateKey, getStoredPassword };
const savePassword = async (password: string) => {
  device.password = password;
  return true;
};
const savePrivateKey = async (privateKey: CryptoKey) => {
  device.privateKey = privateKey;
  return true;
};
const clearPassword = async () => {
  device.password = null;
};
const cacheKeys = async () => {};
/** What the system says when it asks for the login password. */
export const presence = { answer: "confirmed" as auth.Presence, asked: 0 };
const confirmPresence = () => {
  presence.asked++;
  return presence.answer;
};
await mock.module("@repo/auth", () => ({
  ...actual,
  ...deviceStore,
  confirmPresence,
  savePassword,
  savePrivateKey,
  isPasswordFromEnv: () => false,
  canUnlock: (publicKey?: string | null) => store().canUnlock(publicKey),
  unlockPrivateKey: (keys: auth.AccountKeys) => store().unlockPrivateKey(keys),
  verifyPassword: async (password: string) => device.password === password,
  hasPasswordForAccount: async ({ encryptedPrivateKey, salt }: auth.PasswordAccount) =>
    device.password !== null &&
    actual.verifyPasswordWithExistingKeys(device.password, encryptedPrivateKey!, salt!),
  hasPassword: async () => device.password !== null,
  openWithThisDevice: (account: auth.AccountWithKeys) =>
    actual.openWithThisDevice(account, deviceStore),
  activateRecoveryCode: (...[backend, prepared]: Parameters<typeof auth.activateRecoveryCode>) =>
    actual.activateRecoveryCode(backend, prepared, { savePrivateKey, clearPassword, cacheKeys }),
  rememberNewPassword: (account: auth.AccountWithKeys, password: string) =>
    actual.rememberNewPassword(account, password, { savePassword, cacheKeys }),
  rememberPrivateKey: (account: auth.AccountWithKeys, privateKey: CryptoKey) =>
    actual.rememberPrivateKey(account, privateKey, { savePrivateKey, cacheKeys }),
}));
