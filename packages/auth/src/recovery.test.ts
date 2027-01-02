import { beforeAll, describe, expect, test } from "bun:test";
import {
  createUserKeys,
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  type SerializedKeyPair,
} from "@repo/crypto";
import { isKeyPair } from "@repo/crypto/unlock";
import {
  type AccountCopy,
  activateRecoveryCode,
  assertRemovableCode,
  loadRecoveryCopies,
  matchesRecoveryCodeGroup,
  openWithRecoveryCode,
  openWithThisDevice,
  passwordIsRecoveryCode,
  pickGroupsToConfirm,
  prepareRecoveryCode,
  type RecoveryBackend,
  RecoveryCodeUnconfirmedError,
  recoveryCodeGroups,
  rememberNewPassword,
  requireKeys,
  resetMasterPassword,
} from "./recovery";

const PASSWORD = "Synthetic password 123!";
const NEW_PASSWORD = "Synthetic other 456!";
let keys: SerializedKeyPair;
let rotated: SerializedKeyPair;
let privateKey: CryptoKey;

beforeAll(async () => {
  keys = await createUserKeys(PASSWORD);
  rotated = await createUserKeys(PASSWORD);
  privateKey = await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, PASSWORD, keys.salt);
});

const account = () => requireKeys({ id: "user_1", email: "ada@example.com", ...keys });

/** A backend in memory, with the rules of the real one that matter here. */
function makeBackend() {
  const state = {
    account: account() as ReturnType<typeof account>,
    copies: [] as AccountCopy[],
    calls: [] as string[],
  };
  const backend: RecoveryBackend = {
    async getAccount() {
      state.calls.push("account");
      return state.account;
    },
    async listCopies() {
      state.calls.push("list");
      return state.copies;
    },
    async saveRecoveryCode(copy) {
      state.calls.push("save");
      const kept = state.copies.filter((other) => other.kind !== "recovery_code");
      const replaced = kept.length < state.copies.length;
      state.copies = [
        ...kept,
        { ...copy, id: `copy_${state.calls.length}`, kind: "recovery_code", createdAt: 1 },
      ];
      return { replaced };
    },
    async removeCopy(id) {
      state.copies = state.copies.filter((copy) => copy.id !== id);
    },
    async updatePassword(args) {
      state.calls.push("update");
      if (args.publicKey !== state.account.publicKey) throw new Error("keys changed");
      state.account = {
        ...state.account,
        encryptedPrivateKey: args.newEncryptedPrivateKey,
        salt: args.newSalt,
      };
    },
  };
  return { state, backend };
}

async function withCode() {
  const made = makeBackend();
  const prepared = await prepareRecoveryCode(privateKey, keys.publicKey);
  await activateRecoveryCode(made.backend, prepared);
  made.state.calls = [];
  return { ...made, code: prepared.code };
}

describe("recovery code", () => {
  test("a prepared code changes nothing until it is activated", async () => {
    const { state, backend, code } = await withCode();
    const next = await prepareRecoveryCode(privateKey, keys.publicKey);
    expect(state.calls).toEqual([]);
    expect((await openWithRecoveryCode(backend, code)).account.id).toBe("user_1");
    await expect(openWithRecoveryCode(backend, next.code)).rejects.toMatchObject({
      code: "recovery_code_wrong",
    });

    expect(await activateRecoveryCode(backend, next)).toEqual({ replaced: true });
    const opened = await openWithRecoveryCode(backend, next.code);
    expect(await isKeyPair(opened.privateKey, keys.publicKey)).toBe(true);
    await expect(openWithRecoveryCode(backend, code)).rejects.toMatchObject({
      code: "recovery_code_wrong",
    });
  });

  test("replaces the code where it is the master password too", async () => {
    const { state, backend } = makeBackend();
    const first = await prepareRecoveryCode(privateKey, keys.publicKey);
    // As the website sets up an account without a master password.
    state.account = {
      ...state.account,
      salt: first.copy.salt,
      encryptedPrivateKey: await encryptPrivateKeyWithPassword(
        privateKey,
        first.code,
        first.copy.salt,
      ),
    };
    await backend.saveRecoveryCode(first.copy);
    const copies = await loadRecoveryCopies(backend, keys.publicKey);
    expect(passwordIsRecoveryCode(state.account, copies)).toBe(true);
    expect(() => assertRemovableCode(state.account, copies)).toThrow("no master password");

    const device = { key: false, password: true };
    const remember = {
      savePrivateKey: async () => (device.key = true),
      clearPassword: async () => {
        device.password = false;
      },
      cacheKeys: async () => {},
    };
    const next = await prepareRecoveryCode(privateKey, keys.publicKey);
    const refusing = {
      ...backend,
      saveRecoveryCode: async (): Promise<never> => {
        throw new Error("refused");
      },
    };
    // The new code is the password already, so it must not be called useless.
    await expect(activateRecoveryCode(refusing, next, remember)).rejects.toBeInstanceOf(
      RecoveryCodeUnconfirmedError,
    );
    // The second try finishes what the first one began.
    await activateRecoveryCode(backend, next, remember);
    const { encryptedPrivateKey, salt } = state.account;
    await decryptPrivateKeyWithPassword(encryptedPrivateKey, next.code, salt);
    await expect(
      decryptPrivateKeyWithPassword(encryptedPrivateKey, first.code, salt),
    ).rejects.toMatchObject({ code: "DECRYPTION_FAILED" });
    await expect(openWithRecoveryCode(backend, first.code)).rejects.toMatchObject({
      code: "recovery_code_wrong",
    });
    const after = await loadRecoveryCopies(backend, keys.publicKey);
    expect(passwordIsRecoveryCode(state.account, after)).toBe(true);
    expect(device).toEqual({ key: true, password: false });
  });

  test("never sends the code", async () => {
    const { copy, code } = await prepareRecoveryCode(privateKey, keys.publicKey);
    expect(JSON.stringify(copy)).not.toContain(code);
    expect(Object.keys(copy).sort()).toEqual(["publicKey", "salt", "wrappedPrivateKey"]);
  });

  test("finds a typing mistake without asking the server", async () => {
    const { state, backend, code } = await withCode();
    const swapped = code[0] === "A" ? `B${code.slice(1)}` : `A${code.slice(1)}`;
    for (const typed of ["", "hello", code.slice(1), swapped]) {
      await expect(openWithRecoveryCode(backend, typed)).rejects.toMatchObject({
        code: "recovery_code_invalid",
      });
    }
    expect(state.calls).toEqual([]);
    await openWithRecoveryCode(backend, ` ${code.toLowerCase().replaceAll("-", " ")} `);
  });

  test("an account whose keys were rotated has no code, even if an old copy is left", async () => {
    const { state, backend, code } = await withCode();
    state.account = { ...state.account, ...rotated };
    expect(await loadRecoveryCopies(backend, rotated.publicKey)).toEqual({
      recoveryCode: null,
      passkeys: 0,
    });
    await expect(openWithRecoveryCode(backend, code)).rejects.toMatchObject({
      code: "no_recovery_code",
    });
  });

  test("an activation whose answer got lost is looked up", async () => {
    const { backend } = makeBackend();
    const prepared = await prepareRecoveryCode(privateKey, keys.publicKey);
    const lost: RecoveryBackend = {
      ...backend,
      async saveRecoveryCode(copy) {
        await backend.saveRecoveryCode(copy);
        throw new Error("connection reset");
      },
    };
    expect(await activateRecoveryCode(lost, prepared)).toEqual({ replaced: null });

    const saveRecoveryCode = async (): Promise<never> => {
      throw new Error("refused");
    };
    const offlineAfterFirst = () => {
      let calls = 0;
      return async () => {
        if (calls++ > 0) throw new Error("offline");
        return backend.listCopies();
      };
    };
    const next = await prepareRecoveryCode(privateKey, keys.publicKey);
    await expect(activateRecoveryCode({ ...backend, saveRecoveryCode }, next)).rejects.toThrow(
      "refused",
    );
    await expect(
      activateRecoveryCode({ ...backend, listCopies: offlineAfterFirst(), saveRecoveryCode }, next),
    ).rejects.toBeInstanceOf(RecoveryCodeUnconfirmedError);
  });

  test("two different groups are typed back, in order", async () => {
    const { code } = await prepareRecoveryCode(privateKey, keys.publicKey);
    const seen = new Set<number>();
    for (let round = 0; round < 300; round++) {
      const [first, second] = pickGroupsToConfirm(code);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThan(first);
      expect(second).toBeLessThan(8);
      seen.add(first).add(second);
    }
    expect(seen.size).toBe(8);

    const fixed = "0011-AB1C-DEFG";
    expect(recoveryCodeGroups(fixed)).toEqual(["0011", "AB1C", "DEFG"]);
    expect(matchesRecoveryCodeGroup("oOiL", fixed, 0)).toBe(true);
    expect(matchesRecoveryCodeGroup(" ab1c ", fixed, 1)).toBe(true);
    for (const typed of ["", "-", "AB1", "DEFG"]) {
      expect(matchesRecoveryCodeGroup(typed, fixed, 1)).toBe(false);
    }
  });
});

describe("a device that opens the keys", () => {
  const none = async () => null;

  test("uses the saved key, then the saved password", async () => {
    const saved = await openWithThisDevice(account(), {
      getStoredPrivateKey: async (publicKey) => (publicKey === keys.publicKey ? privateKey : null),
      getStoredPassword: async () => {
        throw new Error("not needed");
      },
    });
    expect(saved).toBe(privateKey);
    const opened = await openWithThisDevice(account(), {
      getStoredPrivateKey: none,
      getStoredPassword: async () => PASSWORD,
    });
    expect(await isKeyPair(opened!, keys.publicKey)).toBe(true);
  });

  test("has nothing with no password or an outdated one, and names damaged keys", async () => {
    for (const password of [null, "Synthetic outdated 1!"]) {
      const options = { getStoredPrivateKey: none, getStoredPassword: async () => password };
      expect(await openWithThisDevice(account(), options)).toBeNull();
    }
    await expect(
      openWithThisDevice(
        { ...account(), salt: "not base64!" },
        { getStoredPrivateKey: none, getStoredPassword: async () => PASSWORD },
      ),
    ).rejects.toMatchObject({ code: "damaged" });
  });
});

describe("a new master password", () => {
  const reset = (backend: RecoveryBackend, overrides = {}) =>
    resetMasterPassword(backend, {
      account: account(),
      privateKey,
      newPassword: NEW_PASSWORD,
      resetWith: "device",
      ...overrides,
    });

  test("opens the same key, and the recovery code keeps working", async () => {
    const { state, backend, code } = await withCode();
    const updated = await reset(backend);
    expect(state.account).toEqual(updated);
    const opened = await decryptPrivateKeyWithPassword(
      updated.encryptedPrivateKey,
      NEW_PASSWORD,
      updated.salt,
    );
    expect(await isKeyPair(opened, keys.publicKey)).toBe(true);
    await openWithRecoveryCode(backend, code);
  });

  test("writes nothing for a weak password or a key of another account", async () => {
    const { state, backend } = makeBackend();
    await expect(reset(backend, { newPassword: "short" })).rejects.toMatchObject({
      code: "weak_password",
    });
    await expect(
      reset(backend, { account: requireKeys({ id: "user_1", ...rotated }) }),
    ).rejects.toMatchObject({ code: "account_changed" });
    expect(state.calls).toEqual([]);
  });

  test("names the key it holds, so a rotation meanwhile is refused", async () => {
    const { state, backend } = makeBackend();
    state.account = { ...state.account, ...rotated };
    await expect(reset(backend)).rejects.toThrow("keys changed");
    expect(state.account.encryptedPrivateKey).toBe(rotated.encryptedPrivateKey);
  });

  test("a lost answer after the write is not a failure", async () => {
    const { state, backend } = makeBackend();
    const updated = await reset({
      ...backend,
      async updatePassword(args) {
        await backend.updatePassword(args);
        throw new Error("connection reset");
      },
    });
    expect(state.account.encryptedPrivateKey).toBe(updated.encryptedPrivateKey);
  });

  test("tells a saved password, a device without a keychain and a refusal apart", async () => {
    const run = async (saved: boolean | Error, hasKeychain: boolean) => {
      const events: string[] = [];
      const kept = await rememberNewPassword(account(), NEW_PASSWORD, {
        cacheKeys: async (cached) => {
          events.push(`cache ${cached.keysUpdatedAt}`);
          throw new Error("disk full");
        },
        savePassword: async (_password, owner) => {
          events.push(`save ${owner?.userId}`);
          if (saved instanceof Error) throw saved;
          return saved;
        },
        isKeychainAvailable: async () => hasKeychain,
        clearPassword: async () => {
          events.push("clear");
        },
        now: () => 7,
      });
      return [kept, ...events];
    };
    expect(await run(true, true)).toEqual(["saved", "cache 7", "save user_1"]);
    expect(await run(false, false)).toEqual(["no_keychain", "cache 7", "save user_1"]);
    expect(await run(false, true)).toEqual(["refused", "cache 7", "save user_1", "clear"]);
    expect(await run(new Error("locked"), true)).toEqual([
      "refused",
      "cache 7",
      "save user_1",
      "clear",
    ]);
  });
});
