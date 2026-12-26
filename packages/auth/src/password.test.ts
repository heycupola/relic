import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserKeys } from "@repo/crypto";
import { PasswordPromptCancelledError } from "./errors";
import { createPasswordStore, type PasswordKeychain, type PasswordPromptRequest } from "./password";

const PASSWORD = "Synthetic password 123!";
const OTHER_PASSWORD = "Synthetic other password 456!";
const CANCELLED = "Cancelled. No password was entered.";

function fakeKeychain(content: string | null = null) {
  const calls: string[] = [];
  const state = { content };
  const keychain: PasswordKeychain = {
    async get() {
      calls.push("get");
      return state.content;
    },
    async set(password) {
      calls.push("set");
      state.content = password;
    },
    async delete() {
      calls.push("delete");
      state.content = null;
    },
  };
  return { keychain, calls, state };
}

function missingKeychain() {
  const calls: string[] = [];
  const refuse = (name: string) => async (): Promise<never> => {
    calls.push(name);
    throw new Error("libsecret not available");
  };
  const keychain: PasswordKeychain = {
    get: refuse("get"),
    set: refuse("set"),
    delete: refuse("delete"),
  };
  return { keychain, calls };
}

let configDir: string;
let oldFile: string;
let envPassword: string | undefined;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), "relic-password-"));
  oldFile = join(configDir, "password");
  envPassword = process.env.RELIC_PASSWORD;
  delete process.env.RELIC_PASSWORD;
});

afterEach(() => {
  rmSync(configDir, { recursive: true, force: true });
  if (envPassword === undefined) delete process.env.RELIC_PASSWORD;
  else process.env.RELIC_PASSWORD = envPassword;
});

/** The files of the config directory that hold the text. */
function filesWith(text: string): string[] {
  return readdirSync(configDir).filter((name) =>
    readFileSync(join(configDir, name), "utf-8").includes(text),
  );
}

function promptFor(password: string | null) {
  return mock(async (_request: PasswordPromptRequest) => password);
}

describe("saving the password", () => {
  test("without a keychain it stays in the memory of the process", async () => {
    const { keychain } = missingKeychain();
    const store = createPasswordStore({ keychain, configDir });

    expect(await store.savePassword(PASSWORD, { userId: "user_1" })).toBe(false);
    expect(filesWith(PASSWORD)).toEqual([]);
    expect(readdirSync(configDir)).toEqual(["password-meta.json"]);
    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(await store.getPasswordFromStorage()).toBe(PASSWORD);
    expect(await store.verifyPassword(PASSWORD)).toBe(true);
    expect(await store.isKeychainAvailable()).toBe(false);

    const nextProcess = createPasswordStore({ keychain, configDir });
    expect(await nextProcess.getStoredPassword()).toBeNull();
    expect(await nextProcess.getPasswordFromStorage()).toBeNull();
    expect(await nextProcess.hasPassword()).toBe(false);
  });

  test("with a keychain it goes there and into no file", async () => {
    const { keychain, state } = fakeKeychain();
    const store = createPasswordStore({ keychain, configDir });

    expect(await store.savePassword(PASSWORD)).toBe(true);
    expect(state.content).toBe(PASSWORD);
    expect(readdirSync(configDir)).toEqual([]);

    const nextProcess = createPasswordStore({ keychain, configDir });
    expect(await nextProcess.getPasswordFromStorage()).toBe(PASSWORD);
    expect(await nextProcess.isKeychainAvailable()).toBe(true);
  });

  test("a keychain that refuses the write answers false, and the process holds the password", async () => {
    const { keychain } = fakeKeychain(OTHER_PASSWORD);
    const store = createPasswordStore({
      keychain: {
        ...keychain,
        set: async () => {
          throw new Error("locked");
        },
      },
      configDir,
    });

    expect(await store.getStoredPassword()).toBe(OTHER_PASSWORD);
    expect(await store.savePassword(PASSWORD)).toBe(false);
    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(await store.isKeychainAvailable()).toBe(true);
    expect(filesWith(PASSWORD)).toEqual([]);
  });

  test("a password that the keychain holds already is not written again", async () => {
    const { keychain, calls } = fakeKeychain(PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    await store.getStoredPassword();
    expect(await store.savePassword(PASSWORD)).toBe(true);
    expect(calls).toEqual(["get"]);
  });

  test("a save during the read of the keychain wins", async () => {
    const { keychain } = fakeKeychain(OTHER_PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    const reading = store.getStoredPassword();
    await store.savePassword(PASSWORD);
    await reading;
    expect(await store.getStoredPassword()).toBe(PASSWORD);
  });

  test.each([
    ["with", fakeKeychain],
    ["without", missingKeychain],
  ] as const)("saving and clearing delete an old file %s a keychain", async (_name, make) => {
    const store = createPasswordStore({ keychain: make().keychain, configDir });

    writeFileSync(oldFile, OTHER_PASSWORD);
    await store.savePassword(PASSWORD, { userId: "user_1" });
    expect(existsSync(oldFile)).toBe(false);

    writeFileSync(oldFile, OTHER_PASSWORD);
    await store.clearPassword();
    expect(readdirSync(configDir)).toEqual([]);
    expect(await store.getStoredPassword()).toBeNull();
  });
});

describe("reading the password", () => {
  test("concurrent callers share one read of the keychain", async () => {
    const { keychain, calls } = fakeKeychain(PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    const passwords = await Promise.all([
      store.getStoredPassword(),
      store.getPasswordFromStorage(),
      store.getStoredPassword(),
    ]);
    expect(passwords).toEqual([PASSWORD, PASSWORD, PASSWORD]);
    expect(await store.isKeychainAvailable()).toBe(true);
    expect(calls).toEqual(["get"]);
  });

  test("RELIC_PASSWORD comes first and leaves the keychain alone", async () => {
    const { keychain, calls } = fakeKeychain(OTHER_PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    process.env.RELIC_PASSWORD = PASSWORD;
    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(await store.getPasswordFromStorage()).toBe(PASSWORD);
    expect(calls).toEqual([]);
  });

  test("knows whether the password opens the keys of an account, from memory too", async () => {
    const keys = await createUserKeys(PASSWORD);
    const account = { userId: "user_1", ...keys };
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });

    expect(await store.hasPasswordForAccount(account)).toBe(false);
    await store.savePassword(PASSWORD, account);
    expect(await store.hasPasswordForAccount(account)).toBe(true);
    expect(await store.hasPasswordForAccount({ ...account, userId: "user_2" })).toBe(false);
  });
});

describe("the password file of an older version", () => {
  test("is moved into a keychain that works and is empty", async () => {
    const { keychain, state } = fakeKeychain();
    writeFileSync(oldFile, PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(state.content).toBe(PASSWORD);
    expect(existsSync(oldFile)).toBe(false);
  });

  test("stays when the keychain doesn't take it, and isn't used", async () => {
    const { keychain } = fakeKeychain();
    keychain.set = async () => {
      throw new Error("locked");
    };
    writeFileSync(oldFile, PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    expect(await store.getStoredPassword()).toBeNull();
    expect(readFileSync(oldFile, "utf-8")).toBe(PASSWORD);
  });

  test("stays when the keychain holds another password", async () => {
    writeFileSync(oldFile, OTHER_PASSWORD);
    const store = createPasswordStore({ keychain: fakeKeychain(PASSWORD).keychain, configDir });

    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(readFileSync(oldFile, "utf-8")).toBe(OTHER_PASSWORD);
  });

  test("is deleted when the keychain holds the same password", async () => {
    writeFileSync(oldFile, PASSWORD);
    const { keychain, calls } = fakeKeychain(PASSWORD);
    const store = createPasswordStore({ keychain, configDir });

    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(existsSync(oldFile)).toBe(false);
    expect(calls).toEqual(["get"]);
  });

  test("is not read without a keychain", async () => {
    writeFileSync(oldFile, PASSWORD);
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });

    expect(await store.getStoredPassword()).toBeNull();
    expect(await store.getPasswordFromStorage()).toBeNull();
    expect(readFileSync(oldFile, "utf-8")).toBe(PASSWORD);
  });

  test("is deleted once its password was typed", async () => {
    writeFileSync(oldFile, PASSWORD);
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });
    const prompt = promptFor(PASSWORD);
    store.setPasswordPrompt(prompt);

    expect(await store.getPasswordFromStorage()).toBe(PASSWORD);
    expect(prompt.mock.calls).toEqual([[{ legacyFile: oldFile }]]);
    expect(existsSync(oldFile)).toBe(false);
  });

  test("is kept when another password was typed", async () => {
    writeFileSync(oldFile, PASSWORD);
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });
    store.setPasswordPrompt(promptFor(OTHER_PASSWORD));

    expect(await store.getPasswordFromStorage()).toBe(OTHER_PASSWORD);
    expect(readFileSync(oldFile, "utf-8")).toBe(PASSWORD);
  });
});

describe("the password prompt", () => {
  test("asks once, and the process holds the answer", async () => {
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });
    const prompt = promptFor(PASSWORD);
    store.setPasswordPrompt(prompt);

    expect(store.wasPasswordTyped()).toBe(false);
    const passwords = await Promise.all([
      store.getPasswordFromStorage(),
      store.getPasswordFromStorage(),
    ]);
    expect(passwords).toEqual([PASSWORD, PASSWORD]);
    expect(await store.getPasswordFromStorage()).toBe(PASSWORD);
    expect(await store.getStoredPassword()).toBe(PASSWORD);
    expect(prompt.mock.calls).toEqual([[{ legacyFile: null }]]);
    expect(store.wasPasswordTyped()).toBe(true);
    expect(readdirSync(configDir)).toEqual([]);
  });

  test("doesn't ask where there is a keychain, even an empty one", async () => {
    const prompt = promptFor(OTHER_PASSWORD);
    for (const content of [PASSWORD, null]) {
      const store = createPasswordStore({ keychain: fakeKeychain(content).keychain, configDir });
      store.setPasswordPrompt(prompt);
      expect(await store.getPasswordFromStorage()).toBe(content);
      expect(store.wasPasswordTyped()).toBe(false);
    }
    expect(prompt).not.toHaveBeenCalled();
  });

  test("doesn't ask when RELIC_PASSWORD is set", async () => {
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });
    const prompt = promptFor(OTHER_PASSWORD);
    store.setPasswordPrompt(prompt);

    process.env.RELIC_PASSWORD = PASSWORD;
    expect(await store.getPasswordFromStorage()).toBe(PASSWORD);
    expect(prompt).not.toHaveBeenCalled();
  });

  test("is not used by the functions that only look", async () => {
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });
    const prompt = promptFor(PASSWORD);
    store.setPasswordPrompt(prompt);

    expect(await store.getStoredPassword()).toBeNull();
    expect(await store.hasPassword()).toBe(false);
    expect(await store.hasPasswordForAccount({ userId: "user_1" })).toBe(false);
    expect(await store.verifyPassword(PASSWORD)).toBe(false);
    expect(prompt).not.toHaveBeenCalled();
  });

  test("a cancel throws, and again on the next call without another question", async () => {
    const store = createPasswordStore({ keychain: missingKeychain().keychain, configDir });
    const prompt = promptFor(null);
    store.setPasswordPrompt(prompt);

    for (let call = 0; call < 2; call++) {
      const error = await store.getPasswordFromStorage().catch((err: unknown) => err);
      expect(error).toBeInstanceOf(PasswordPromptCancelledError);
      expect((error as Error).message).toBe(CANCELLED);
    }
    expect(prompt).toHaveBeenCalledTimes(1);
  });
});
