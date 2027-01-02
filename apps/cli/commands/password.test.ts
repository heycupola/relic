import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthNetworkError } from "@repo/auth";
import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  unwrapProjectKey,
  type SerializedKeyPair,
} from "@repo/crypto";
import { Command, CommanderError } from "commander";
import { ConvexError } from "convex/values";
import { NO_KEYS_MESSAGE, NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import {
  changePasswordWithInput,
  parsePasswordChangeInput,
  parsePasswordUnlockInput,
  type PasswordCommandDeps,
  type PasswordHandlers,
  passwordChange,
  passwordSet,
  passwordUnlock,
  registerPasswordCommands,
} from "./password";

const CURRENT_PASSWORD = "Synthetic current password 123!";
const NEW_PASSWORD = "Synthetic new password 456!";
const INCORRECT = "Incorrect password. If you forgot it, run `relic password reset`.";

class ExitError extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

let userKeys: SerializedKeyPair;
let encryptedProjectKey: string;

beforeAll(async () => {
  userKeys = await createUserKeys(CURRENT_PASSWORD);
  encryptedProjectKey = (await createProjectKey(userKeys.publicKey)).encryptedProjectKey;
});

function fullUser() {
  return {
    id: "user_1",
    name: "Owner",
    email: "owner@example.com",
    hasPro: true,
    publicKey: userKeys.publicKey,
    encryptedPrivateKey: userKeys.encryptedPrivateKey,
    salt: userKeys.salt,
  };
}

function makeDeps(overrides: Partial<PasswordCommandDeps> = {}) {
  const events: string[] = [];
  const exits: number[] = [];
  const updates: Array<{ encryptedPrivateKey: string; salt: string; publicKey: string }> = [];
  const stored: SerializedKeyPair[] = [];
  const saved: Array<{ password: string; account: unknown }> = [];
  const cached: unknown[] = [];
  let cleared = 0;
  const deps: PasswordCommandDeps = {
    hasSession: async () => true,
    getFullUser: async () => fullUser(),
    storeUserKeys: async (keys) => {
      events.push("store");
      stored.push(keys);
    },
    updatePassword: async (args) => {
      events.push("update");
      updates.push(args);
    },
    savePassword: async (password, account) => {
      events.push("save");
      saved.push({ password, account });
    },
    isKeychainAvailable: async () => true,
    clearPassword: async () => {
      events.push("clear");
      cleared++;
    },
    cacheUserKeys: async (keys) => {
      events.push("cache");
      cached.push(keys);
    },
    promptInput: async () => {
      events.push("prompt");
      return { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD };
    },
    promptPassword: async () => {
      events.push("prompt");
      return CURRENT_PASSWORD;
    },
    promptFirstPassword: async () => {
      events.push("prompt first");
      return NEW_PASSWORD;
    },
    offerRecoveryCode: null,
    stdinIsTTY: () => false,
    readStdin: async () => "",
    now: () => 1234,
    exit: async (code) => {
      exits.push(code);
      throw new ExitError(code);
    },
    ...overrides,
  };
  return {
    deps,
    events,
    exits,
    updates,
    stored,
    saved,
    cached,
    cleared: () => cleared,
  };
}

async function captureJson(fn: () => Promise<void>): Promise<unknown> {
  const logs: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  try {
    await fn();
  } finally {
    spy.mockRestore();
  }
  expect(logs).toHaveLength(1);
  return JSON.parse(logs[0]!);
}

async function captureJsonFailure(fn: () => Promise<void>): Promise<{
  code: number;
  payload: { error: { code: string; message: string } };
}> {
  const logs: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  const error = await fn().then(
    () => {
      throw new Error("expected command to fail");
    },
    (err: unknown) => err,
  );
  spy.mockRestore();
  expect(error).toBeInstanceOf(ExitError);
  expect(logs).toHaveLength(1);
  return {
    code: (error as ExitError).code,
    payload: JSON.parse(logs[0]!) as { error: { code: string; message: string } },
  };
}

function setupCli() {
  const calls: Array<[keyof PasswordHandlers, unknown]> = [];
  const handlers: PasswordHandlers = {
    change: async (options) => {
      calls.push(["change", options]);
    },
    unlock: async (options) => {
      calls.push(["unlock", options]);
    },
    set: async (options) => {
      calls.push(["set", options]);
    },
    reset: async (options) => {
      calls.push(["reset", options]);
    },
  };
  const program = new Command()
    .name("relic")
    .enablePositionalOptions()
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} });
  registerPasswordCommands(program, handlers);
  const parse = (...argv: string[]) => program.parseAsync(argv, { from: "user" });
  return { calls, program, parse };
}

function plain(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

describe("password command parsing", () => {
  test("registers password change without any password flag", () => {
    const { program } = setupCli();
    const password = program.commands.find((cmd) => cmd.name() === "password");
    expect(password?.commands.map((cmd) => cmd.name())).toEqual([
      "change",
      "unlock",
      "set",
      "reset",
    ]);
    const change = password?.commands[0];
    expect(change?.options.map((option) => option.long)).toEqual(["--stdin", "--json"]);
    const unlock = password?.commands[1];
    expect(unlock?.options.map((option) => option.long)).toEqual(["--stdin", "--json"]);
    const set = password?.commands[2];
    expect(set?.options.map((option) => option.long)).toEqual(["--stdin", "--json"]);
  });

  test("parses password unlock and set and rejects a password argument", async () => {
    for (const name of ["unlock", "set"] as const) {
      const { calls, parse } = setupCli();
      await parse("password", name, "--stdin", "--json");
      expect(plain(calls)).toEqual([[name, { stdin: true, json: true }]]);
      for (const extra of [["secret"], ["--password", "secret"]]) {
        const error = await parse("password", name, ...extra).catch((err: unknown) => err);
        expect(error).toBeInstanceOf(CommanderError);
      }
      expect(calls).toHaveLength(1);
    }
  });

  test("parses --stdin and --json", async () => {
    const { calls, parse } = setupCli();
    await parse("password", "change", "--stdin", "--json");
    await parse("password", "change");
    expect(plain(calls)).toEqual([
      ["change", { stdin: true, json: true }],
      ["change", {}],
    ]);
  });

  test("rejects password arguments and password flags", async () => {
    const { parse } = setupCli();
    for (const argv of [
      ["password", "change", "secret"],
      ["password", "change", "--current-password", "secret"],
      ["password", "change", "--new-password", "secret"],
    ]) {
      const error = await parse(...argv).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(CommanderError);
      expect(["commander.excessArguments", "commander.unknownOption"]).toContain(
        (error as CommanderError).code,
      );
    }
  });
});

describe("parsePasswordChangeInput", () => {
  test("accepts JSON and two-line stdin", () => {
    expect(
      parsePasswordChangeInput(JSON.stringify({ currentPassword: "old", newPassword: "new" })),
    ).toEqual({ currentPassword: "old", newPassword: "new" });
    expect(parsePasswordChangeInput("old\nnew\n")).toEqual({
      currentPassword: "old",
      newPassword: "new",
    });
    expect(parsePasswordChangeInput("old\r\nnew\r\n")).toEqual({
      currentPassword: "old",
      newPassword: "new",
    });
  });

  test("rejects malformed or missing input", () => {
    for (const text of [
      "",
      "   ",
      "{not json",
      JSON.stringify({ currentPassword: "old" }),
      JSON.stringify({ currentPassword: "", newPassword: "new" }),
      JSON.stringify(["old", "new"]),
      "only-one-line",
      "old\nnew\nextra",
    ]) {
      expect(() => parsePasswordChangeInput(text)).toThrow();
    }
  });
});

describe("changePasswordWithInput", () => {
  test("re-encrypts the private key with a fresh salt and saves the new password", async () => {
    const { deps, events, updates, saved, cached, cleared } = makeDeps();

    const result = await changePasswordWithInput(
      { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD },
      deps,
    );

    expect(events).toEqual(["update", "cache", "save"]);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({ ...result, publicKey: userKeys.publicKey });
    expect(result.salt).not.toBe(userKeys.salt);
    expect(result.encryptedPrivateKey).not.toBe(userKeys.encryptedPrivateKey);
    expect(saved).toEqual([
      { password: NEW_PASSWORD, account: { userId: "user_1", email: "owner@example.com" } },
    ]);
    expect(cached).toEqual([
      {
        encryptedPrivateKey: result.encryptedPrivateKey,
        salt: result.salt,
        publicKey: userKeys.publicKey,
        keysUpdatedAt: 1234,
      },
    ]);
    expect(cleared()).toBe(0);

    const projectKey = await unwrapProjectKey(
      encryptedProjectKey,
      result.encryptedPrivateKey,
      NEW_PASSWORD,
      result.salt,
    );
    expect(projectKey.type).toBe("secret");
    await expect(
      unwrapProjectKey(
        encryptedProjectKey,
        result.encryptedPrivateKey,
        CURRENT_PASSWORD,
        result.salt,
      ),
    ).rejects.toThrow();
    await expect(
      unwrapProjectKey(
        encryptedProjectKey,
        result.encryptedPrivateKey,
        NEW_PASSWORD,
        userKeys.salt,
      ),
    ).rejects.toThrow();
  });

  test("rejects a new password that is the same or too weak before calling the API", async () => {
    for (const newPassword of [CURRENT_PASSWORD, "short"]) {
      const { deps, updates, saved } = makeDeps();
      await expect(
        changePasswordWithInput({ currentPassword: CURRENT_PASSWORD, newPassword }, deps),
      ).rejects.toMatchObject({ code: "invalid_option" });
      expect(updates).toHaveLength(0);
      expect(saved).toHaveLength(0);
    }
  });

  test("rejects an incorrect current password without writing anything", async () => {
    const { deps, updates, saved, cached } = makeDeps();
    await expect(
      changePasswordWithInput(
        { currentPassword: "wrong password", newPassword: NEW_PASSWORD },
        deps,
      ),
    ).rejects.toThrow("Incorrect password");
    expect(updates).toHaveLength(0);
    expect(cached).toHaveLength(0);
    expect(saved).toHaveLength(0);
  });

  test("clears the stale local password when saving the new one fails", async () => {
    const { deps, updates, cleared } = makeDeps({
      savePassword: async () => {
        throw new Error("keychain locked");
      },
    });
    await expect(
      changePasswordWithInput(
        { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD },
        deps,
      ),
    ).rejects.toThrow("Password changed, but it couldn't be saved on this device");
    expect(updates).toHaveLength(1);
    expect(cleared()).toBe(1);
  });

  test("names a changed password that this device could not save", async () => {
    const { deps } = makeDeps({
      readStdin: async () => `${CURRENT_PASSWORD}\n${NEW_PASSWORD}\n`,
      savePassword: async (password) => {
        throw new Error(`cannot write ${password}`);
      },
    });
    const { code, payload } = await captureJsonFailure(() => passwordChange({ json: true }, deps));
    expect(code).toBe(1);
    expect(payload).toEqual({
      error: {
        code: "password_not_saved",
        message:
          "Password changed, but it couldn't be saved on this device. Run `relic password unlock` to save the new password.",
      },
    });
  });
});

describe("password change command", () => {
  test("succeeds on a device without a keychain, where there is nowhere to save it", async () => {
    const { deps, updates, cleared } = makeDeps({
      readStdin: async () => `${CURRENT_PASSWORD}\n${NEW_PASSWORD}\n`,
      savePassword: async () => false,
      isKeychainAvailable: async () => false,
    });
    expect(await captureJson(() => passwordChange({ json: true }, deps))).toEqual({
      status: "changed",
    });
    expect(updates).toHaveLength(1);
    expect(cleared()).toBe(0);
  });

  test("drops the stored password when the keychain refuses the new one", async () => {
    const { deps, updates, cleared } = makeDeps({
      readStdin: async () => `${CURRENT_PASSWORD}\n${NEW_PASSWORD}\n`,
      savePassword: async () => false,
      isKeychainAvailable: async () => true,
    });
    const { code, payload } = await captureJsonFailure(() => passwordChange({ json: true }, deps));
    expect(code).toBe(1);
    expect(payload.error).toEqual({
      code: "password_not_saved",
      message:
        "Password changed, but it couldn't be saved on this device. Run `relic password unlock` to save the new password.",
    });
    expect(updates).toHaveLength(1);
    expect(cleared()).toBe(1);
  });

  test("reads JSON from piped stdin and prints JSON", async () => {
    const { deps, updates } = makeDeps({
      readStdin: async () =>
        JSON.stringify({ currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD }),
    });
    const output = await captureJson(() => passwordChange({ stdin: true, json: true }, deps));
    expect(output).toEqual({ status: "changed" });
    expect(updates).toHaveLength(1);
  });

  test("reads stdin automatically when it is not a terminal", async () => {
    const { deps, updates } = makeDeps({
      stdinIsTTY: () => false,
      readStdin: async () => `${CURRENT_PASSWORD}\n${NEW_PASSWORD}\n`,
    });
    const output = await captureJson(() => passwordChange({ json: true }, deps));
    expect(output).toEqual({ status: "changed" });
    expect(updates).toHaveLength(1);
  });

  test("uses hidden prompts when stdin is a terminal", async () => {
    const { deps, events, updates } = makeDeps({ stdinIsTTY: () => true });
    await passwordChange({}, deps);
    expect(events).toContain("prompt");
    expect(updates).toHaveLength(1);
  });

  test("rejects --stdin when stdin is a terminal and JSON without stdin", async () => {
    const { deps } = makeDeps({ stdinIsTTY: () => true });
    const first = await captureJsonFailure(() => passwordChange({ stdin: true, json: true }, deps));
    expect(first.payload.error.code).toBe("invalid_option");
    const second = await captureJsonFailure(() => passwordChange({ json: true }, deps));
    expect(second.payload.error.code).toBe("invalid_option");
    expect(second.payload.error.message).toContain("--stdin");
  });

  test("reports not logged in and backend errors as JSON errors", async () => {
    const loggedOut = makeDeps({ hasSession: async () => false });
    const first = await captureJsonFailure(() =>
      passwordChange({ stdin: true, json: true }, loggedOut.deps),
    );
    expect(first.code).toBe(1);
    expect(first.payload.error.code).toBe("not_logged_in");

    const failed = makeDeps({
      readStdin: async () =>
        JSON.stringify({ currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD }),
      updatePassword: async () => {
        throw new Error("server unavailable");
      },
    });
    const second = await captureJsonFailure(() =>
      passwordChange({ stdin: true, json: true }, failed.deps),
    );
    expect(second.code).toBe(1);
    expect(second.payload.error.code).toBe("failed");
    expect(second.payload.error.message).toContain("server unavailable");
  });

  test("tells a wrong password, missing keys and an unreachable server apart", async () => {
    const change = async (currentPassword: string, overrides: Partial<PasswordCommandDeps>) => {
      const { deps } = makeDeps({
        readStdin: async () => JSON.stringify({ currentPassword, newPassword: NEW_PASSWORD }),
        ...overrides,
      });
      const { payload } = await captureJsonFailure(() =>
        passwordChange({ stdin: true, json: true }, deps),
      );
      return payload.error;
    };

    expect(await change("wrong password", {})).toEqual({
      code: "password_incorrect",
      message: INCORRECT,
    });
    expect(
      await change(CURRENT_PASSWORD, {
        getFullUser: async () => ({ ...fullUser(), salt: "not base64!" }),
      }),
    ).toEqual({ code: "failed", message: "Could not read the keys of this account." });
    expect(
      await change(CURRENT_PASSWORD, {
        getFullUser: async () => ({ ...fullUser(), encryptedPrivateKey: undefined }),
      }),
    ).toMatchObject({ code: "no_keys" });
    expect(
      await change(CURRENT_PASSWORD, {
        getFullUser: async () => {
          throw new AuthNetworkError();
        },
      }),
    ).toMatchObject({ code: "network" });
  });
});

const SPACED_PASSWORD = "  Synthetic spaced 123!  ";
const QUOTED_PASSWORD = 'Synthetic "quote" \\ slash 123!';

/** Runs a command and keeps everything it prints. `code` is null when it did not exit. */
async function captureRun(
  run: () => Promise<void>,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const log = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    stdout += `${args.map(String).join(" ")}\n`;
  });
  const write = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  let code: number | null = null;
  try {
    await run();
  } catch (err) {
    if (!(err instanceof ExitError)) throw err;
    code = err.code;
  } finally {
    log.mockRestore();
    write.mockRestore();
  }
  return { code, stdout, stderr };
}

function captureUnlock(options: { stdin?: boolean; json?: boolean }, deps: PasswordCommandDeps) {
  return captureRun(() => passwordUnlock(options, deps));
}

async function expectUnlockFailure(
  overrides: Partial<PasswordCommandDeps>,
  error: { code: string; message?: string },
  { options = { json: true }, password = CURRENT_PASSWORD } = {},
) {
  const made = makeDeps({ readStdin: async () => JSON.stringify({ password }), ...overrides });
  const { code, stdout, stderr } = await captureUnlock(options, made.deps);
  expect(code).toBe(1);
  expect(JSON.parse(stdout)).toEqual({
    error: { code: error.code, message: error.message ?? expect.any(String) },
  });
  expect(stderr).toBe("");
  expect(stdout).not.toContain(password);
  expect(made.saved).toEqual([]);
  expect(made.cleared()).toBe(0);
}

describe("parsePasswordUnlockInput", () => {
  test("keeps the password unchanged in both forms", () => {
    for (const password of [SPACED_PASSWORD, QUOTED_PASSWORD, "tab\t", "weak"]) {
      expect(parsePasswordUnlockInput(JSON.stringify({ password }))).toBe(password);
      for (const end of ["", "\n", "\r\n"]) {
        expect(parsePasswordUnlockInput(`${password}${end}`)).toBe(password);
      }
    }
    expect(parsePasswordUnlockInput(JSON.stringify({ password: "{brace\n" }))).toBe("{brace\n");
  });

  test("names empty input and never repeats the input it rejects", () => {
    for (const text of ["", "\n", "\r\n", '{"password":""}']) {
      expect(() => parsePasswordUnlockInput(text)).toThrow("No password on stdin.");
    }
    for (const text of [
      "hunter2\nhunter2\n",
      "hunter2\n\n",
      "{hunter2",
      '{"password":"hunter2"',
      '{"password":["hunter2"]}',
      '{"pass":"hunter2"}',
    ]) {
      let error: unknown;
      try {
        parsePasswordUnlockInput(text);
      } catch (err) {
        error = err;
      }
      expect(error).toMatchObject({ code: "invalid_option" });
      expect(String(error)).not.toContain("hunter2");
      expect((error as Error).cause).toBeUndefined();
    }
  });
});

describe("password unlock command", () => {
  test("stores the exact password for the account, with real keys", async () => {
    for (const password of [SPACED_PASSWORD, QUOTED_PASSWORD]) {
      const keys = await createUserKeys(password);
      for (const input of [JSON.stringify({ password }), `${password}\n`]) {
        const { deps, events, saved } = makeDeps({
          getFullUser: async () => ({ ...fullUser(), ...keys }),
          readStdin: async (maxBytes) => {
            expect(maxBytes).toBe(16 * 1024);
            return input;
          },
        });
        const result = await captureUnlock({ json: true }, deps);
        expect(result).toEqual({
          code: null,
          stdout: '{\n  "status": "unlocked"\n}\n',
          stderr: "",
        });
        expect(saved).toEqual([
          { password, account: { userId: "user_1", email: "owner@example.com" } },
        ]);
        expect(events).toEqual(["save"]);
      }
      await expectUnlockFailure(
        { getFullUser: async () => ({ ...fullUser(), ...keys }) },
        { code: "password_incorrect", message: INCORRECT },
        { password: password.trim() + "x" },
      );
    }
  });

  test("stores nothing for a wrong password, and spaces count", async () => {
    for (const password of ["Synthetic wrong password 1!", ` ${CURRENT_PASSWORD}`]) {
      await expectUnlockFailure(
        {},
        { code: "password_incorrect", message: INCORRECT },
        { password },
      );
    }
  });

  test("does not call the right password wrong when the key data is damaged", async () => {
    await expectUnlockFailure(
      { getFullUser: async () => ({ ...fullUser(), salt: "not base64!" }) },
      { code: "failed", message: "Could not read the keys of this account." },
    );
  });

  test("asks once in a terminal and prints one line", async () => {
    const { deps, events, saved } = makeDeps({ stdinIsTTY: () => true });
    const { code, stdout, stderr } = await captureUnlock({}, deps);
    expect(code).toBeNull();
    expect(events).toEqual(["prompt", "save"]);
    expect(saved).toHaveLength(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Password saved on this device");
    expect(stderr).not.toContain(CURRENT_PASSWORD);
  });

  test("text failures go to stderr without the password", async () => {
    const { deps, saved } = makeDeps({
      stdinIsTTY: () => true,
      promptPassword: async () => "Synthetic wrong password 1!",
    });
    const { code, stdout, stderr } = await captureUnlock({}, deps);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Incorrect password");
    expect(stderr).toContain("relic password reset");
    expect(stderr).not.toContain("Synthetic wrong password 1!");
    expect(saved).toEqual([]);
  });

  test("checks the session before it reads the password", async () => {
    await expectUnlockFailure(
      {
        hasSession: async () => false,
        readStdin: async () => {
          throw new Error("stdin was read");
        },
      },
      { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE },
    );
  });

  test("reports an account without keys", async () => {
    for (const missing of ["publicKey", "encryptedPrivateKey", "salt"]) {
      await expectUnlockFailure(
        { getFullUser: async () => ({ ...fullUser(), [missing]: undefined }) },
        { code: "no_keys", message: NO_KEYS_MESSAGE },
      );
    }
  });

  test("reports an unreachable server", async () => {
    await expectUnlockFailure(
      {
        getFullUser: async () => {
          throw new AuthNetworkError();
        },
      },
      { code: "network" },
    );
  });

  test("rejects --json and --stdin in a terminal", async () => {
    for (const options of [{ json: true }, { json: true, stdin: true }]) {
      await expectUnlockFailure(
        { stdinIsTTY: () => true },
        { code: "invalid_option" },
        { options },
      );
    }
  });

  test("hides what the storage says when it fails", async () => {
    await expectUnlockFailure(
      {
        savePassword: async (password) => {
          throw new Error(`cannot write ${password}`);
        },
      },
      { code: "failed", message: "Could not save the password on this device." },
    );
  });

  test("fails when there is no keychain to save the password in", async () => {
    await expectUnlockFailure(
      { savePassword: async () => false, isKeychainAvailable: async () => false },
      {
        code: "password_not_saved",
        message:
          "This device has no keychain that Relic can use, so the master password isn't saved. Relic asks for it in a terminal when a command needs it.",
      },
    );
  });

  test("fails when the keychain refuses the password", async () => {
    await expectUnlockFailure(
      { savePassword: async () => false, isKeychainAvailable: async () => true },
      {
        code: "password_not_saved",
        message:
          "The keychain of this device refused the master password, so it isn't saved. Unlock the keychain and run `relic password unlock` again.",
      },
    );
  });

  test("reads real stdin through the parser and bounds it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "relic-password-cmd-"));
    const savedFile = join(dir, "saved");
    const commander = JSON.stringify(Bun.resolveSync("commander", import.meta.dir));
    const module = JSON.stringify(join(import.meta.dir, "password.ts"));
    // The storage is replaced here too, because a temporary HOME does not move the keychain.
    const script = `
      globalThis.fetch = async () => { throw new Error("No network in command tests"); };
      const { Command } = await import(${commander});
      const { defaultPasswordDeps, passwordUnlock, registerPasswordCommands } = await import(${module});
      const program = new Command();
      registerPasswordCommands(program, {
        unlock: (options) => passwordUnlock(options, {
          ...defaultPasswordDeps,
          hasSession: async () => true,
          getFullUser: async () => JSON.parse(process.env.FIXTURE_USER),
          savePassword: async (password) => { await Bun.write(process.env.SAVED_FILE, password); },
          clearPassword: async () => { throw new Error("must not clear"); },
        }),
      });
      await program.parseAsync(["password", "unlock", "--stdin", "--json"], { from: "user" });
    `;
    const run = (input: string, user: object) => {
      const child = Bun.spawnSync(
        [process.execPath, "--no-install", "--no-env-file", "-e", script],
        {
          cwd: dir,
          env: {
            HOME: dir,
            APPDATA: dir,
            USERPROFILE: dir,
            RELIC_TELEMETRY: "false",
            FIXTURE_USER: JSON.stringify(user),
            SAVED_FILE: savedFile,
          },
          stdin: Buffer.from(input),
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      return {
        code: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
      };
    };
    try {
      const large = run("p".repeat(16 * 1024 + 1), fullUser());
      expect(large.code).toBe(1);
      expect(large.stderr).toBe("");
      expect(JSON.parse(large.stdout)).toEqual({
        error: { code: "invalid_option", message: "Input exceeds 16384 bytes." },
      });
      expect(await Bun.file(savedFile).exists()).toBe(false);

      const keys = await createUserKeys(SPACED_PASSWORD);
      const ok = run(`${SPACED_PASSWORD}\n`, { ...fullUser(), ...keys });
      expect(ok).toEqual({ code: 0, stdout: '{\n  "status": "unlocked"\n}\n', stderr: "" });
      expect(await readFile(savedFile, "utf8")).toBe(SPACED_PASSWORD);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

const KEYS_EXIST = {
  code: "keys_exist",
  message:
    "This account already has encryption keys. Run `relic password unlock` to save its master password on this device.",
};

function newUser() {
  return { ...fullUser(), publicKey: undefined, encryptedPrivateKey: undefined, salt: undefined };
}

function makeSetDeps(overrides: Partial<PasswordCommandDeps> = {}, password = NEW_PASSWORD) {
  return makeDeps({
    getFullUser: async () => newUser(),
    readStdin: async () => JSON.stringify({ password }),
    ...overrides,
  });
}

async function expectSetFailure(
  overrides: Partial<PasswordCommandDeps>,
  error: Record<string, unknown>,
  { options = { json: true }, password = NEW_PASSWORD } = {},
) {
  const made = makeSetDeps(overrides, password);
  const { code, stdout, stderr } = await captureRun(() => passwordSet(options, made.deps));
  expect(code).toBe(1);
  expect(JSON.parse(stdout)).toEqual({ error: { message: expect.any(String), ...error } });
  expect(stderr).toBe("");
  expect(stdout).not.toContain(password);
  expect(made.saved).toEqual([]);
  return made;
}

describe("password set command", () => {
  test("creates keys that the exact password opens, then caches and stores", async () => {
    for (const input of [JSON.stringify({ password: SPACED_PASSWORD }), `${SPACED_PASSWORD}\n`]) {
      const { deps, events, stored, cached, saved } = makeSetDeps({
        readStdin: async (maxBytes) => {
          expect(maxBytes).toBe(16 * 1024);
          return input;
        },
      });
      const result = await captureRun(() => passwordSet({ stdin: true, json: true }, deps));
      expect(result).toEqual({
        code: null,
        stdout: '{\n  "status": "created"\n}\n',
        stderr: "",
      });
      expect(events).toEqual(["store", "cache", "save"]);

      const keys = stored[0]!;
      expect(Object.keys(keys).sort()).toEqual(["encryptedPrivateKey", "publicKey", "salt"]);
      expect(JSON.stringify(keys)).not.toContain(SPACED_PASSWORD.trim());
      const privateKey = await decryptPrivateKeyWithPassword(
        keys.encryptedPrivateKey,
        SPACED_PASSWORD,
        keys.salt,
      );
      expect(privateKey.type).toBe("private");
      const { encryptedProjectKey: wrapped } = await createProjectKey(keys.publicKey);
      await unwrapProjectKey(wrapped, keys.encryptedPrivateKey, SPACED_PASSWORD, keys.salt);
      await expect(
        unwrapProjectKey(wrapped, keys.encryptedPrivateKey, SPACED_PASSWORD.trim(), keys.salt),
      ).rejects.toThrow();

      expect(cached).toEqual([{ ...keys, keysUpdatedAt: 1234 }]);
      expect(saved).toEqual([
        { password: SPACED_PASSWORD, account: { userId: "user_1", email: "owner@example.com" } },
      ]);
    }
  });

  test("a failed key cache does not fail the command", async () => {
    const { deps, saved } = makeSetDeps({
      cacheUserKeys: async () => {
        throw new Error("disk full");
      },
    });
    expect(await captureJson(() => passwordSet({ json: true }, deps))).toEqual({
      status: "created",
    });
    expect(saved).toHaveLength(1);
  });

  test("asks in a terminal and prints one line", async () => {
    const { deps, events, saved } = makeSetDeps({ stdinIsTTY: () => true });
    const { code, stdout, stderr } = await captureRun(() => passwordSet({}, deps));
    expect(code).toBeNull();
    expect(events).toEqual(["prompt first", "store", "cache", "save"]);
    expect(saved[0]?.password).toBe(NEW_PASSWORD);
    expect(stdout).toBe("");
    expect(stderr).toContain("Encryption keys created and password saved on this device");
    expect(stderr).not.toContain(NEW_PASSWORD);
  });

  test("offers a recovery code last, and only to a person at a terminal", async () => {
    const offers: string[] = [];
    const offer = (deps: () => string[]) => async (keys: SerializedKeyPair, password: string) => {
      offers.push(`${deps().at(-1)} ${password}`);
      expect(keys.encryptedPrivateKey).toBeTruthy();
    };
    const atTerminal: ReturnType<typeof makeSetDeps> = makeSetDeps({
      stdinIsTTY: () => true,
      offerRecoveryCode: offer(() => atTerminal.events),
    });
    await captureRun(() => passwordSet({}, atTerminal.deps));
    expect(offers).toEqual([`save ${NEW_PASSWORD}`]);

    for (const json of [true, false]) {
      const piped = makeSetDeps({ offerRecoveryCode: offer(() => []) });
      await captureRun(() => passwordSet({ json }, piped.deps));
    }
    expect(offers).toHaveLength(1);
  });

  test("claims no saved password on a device without a keychain", async () => {
    const { deps, events } = makeSetDeps({
      stdinIsTTY: () => true,
      savePassword: async () => false,
      isKeychainAvailable: async () => false,
    });
    const { code, stderr } = await captureRun(() => passwordSet({}, deps));
    expect(code).toBeNull();
    expect(events).toEqual(["prompt first", "store", "cache"]);
    expect(stderr).toContain("Encryption keys created");
    expect(stderr).not.toContain("saved on this device");
  });

  test("says that the keys exist when the keychain refuses the password", async () => {
    const made = await expectSetFailure(
      { savePassword: async () => false, isKeychainAvailable: async () => true },
      {
        code: "password_not_saved",
        message:
          "Encryption keys created, but the password couldn't be saved on this device. Run `relic password unlock` to save it.",
      },
    );
    expect(made.events).toEqual(["store", "cache", "clear"]);
  });

  test("checks the session and the keys before it reads the password", async () => {
    const readStdin = async () => {
      throw new Error("stdin was read");
    };
    const loggedOut = await expectSetFailure(
      { hasSession: async () => false, readStdin },
      { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE },
    );
    expect(loggedOut.events).toEqual([]);

    for (const present of ["publicKey", "encryptedPrivateKey"]) {
      const made = await expectSetFailure(
        { getFullUser: async () => ({ ...newUser(), [present]: "exists" }), readStdin },
        KEYS_EXIST,
      );
      expect(made.events).toEqual([]);
    }
  });

  test("reports keys that another device created after the check", async () => {
    const made = await expectSetFailure(
      {
        storeUserKeys: async () => {
          throw new ConvexError({
            code: "INVALID_OPERATION",
            message: "User already has keys. Use updatePassword or rotateUserKeys instead.",
          });
        },
      },
      KEYS_EXIST,
    );
    expect(made.events).toEqual([]);
  });

  test("stops when another account signed in while the password was asked", async () => {
    let reads = 0;
    const made = await expectSetFailure(
      { getFullUser: async () => ({ ...newUser(), id: reads++ === 0 ? "user_1" : "user_2" }) },
      { code: "failed", message: "The signed-in account changed. Run `relic password set` again." },
    );
    expect(reads).toBe(2);
    expect(made.events).toEqual([]);
    expect(made.stored).toEqual([]);
  });

  test("refuses a password that the setup page refuses", async () => {
    for (const [password, missing] of [
      ["Short1!", "At least 8 characters"],
      ["synthetic lower 1!", "One uppercase letter"],
      ["SYNTHETIC UPPER 1!", "One lowercase letter"],
      ["Synthetic digitless!", "One number"],
      ["Synthetic plain 1", "One special character (!@#$%^&*...)"],
    ] as const) {
      const made = await expectSetFailure(
        {},
        { code: "invalid_option", message: `Password does not meet requirements: ${missing}` },
        { password },
      );
      expect(made.events).toEqual([]);
    }
    await expectSetFailure(
      { readStdin: async () => "" },
      { code: "invalid_option", message: "No password on stdin." },
    );
  });

  test("stores nothing when the server does not take the keys", async () => {
    for (const deps of [
      {
        getFullUser: async () => {
          throw new AuthNetworkError();
        },
      },
      {
        storeUserKeys: async () => {
          throw new AuthNetworkError();
        },
      },
    ]) {
      const made = await expectSetFailure(deps, { code: "network" });
      expect(made.events).toEqual([]);
    }
  });

  test("says that the keys exist when this device could not save the password", async () => {
    const made = await expectSetFailure(
      {
        savePassword: async (password) => {
          throw new Error(`cannot write ${password}`);
        },
      },
      {
        code: "password_not_saved",
        message:
          "Encryption keys created, but the password couldn't be saved on this device. Run `relic password unlock` to save it.",
      },
    );
    expect(made.events).toEqual(["store", "cache", "clear"]);
  });

  test("rejects --json and --stdin in a terminal before anything is asked", async () => {
    for (const options of [{ json: true }, { json: true, stdin: true }]) {
      const made = await expectSetFailure(
        { stdinIsTTY: () => true },
        { code: "invalid_option" },
        { options },
      );
      expect(made.events).toEqual([]);
    }
  });

  test("text failures go to stderr without the password", async () => {
    const { deps } = makeSetDeps({
      savePassword: async (password) => {
        throw new Error(`cannot write ${password}`);
      },
    });
    const { code, stdout, stderr } = await captureRun(() => passwordSet({}, deps));
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Run `relic password unlock` to save it.");
    expect(stderr).not.toContain(NEW_PASSWORD);
  });
});
