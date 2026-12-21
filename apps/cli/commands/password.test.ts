import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  createProjectKey,
  createUserKeys,
  unwrapProjectKey,
  type SerializedKeyPair,
} from "@repo/crypto";
import { Command, CommanderError } from "commander";
import {
  changePasswordWithInput,
  parsePasswordChangeInput,
  type PasswordCommandDeps,
  type PasswordHandlers,
  passwordChange,
  registerPasswordCommands,
} from "./password";

const CURRENT_PASSWORD = "Synthetic current password 123!";
const NEW_PASSWORD = "Synthetic new password 456!";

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
  const updates: Array<{ encryptedPrivateKey: string; salt: string }> = [];
  const saved: Array<{ password: string; account: unknown }> = [];
  const cached: unknown[] = [];
  let cleared = 0;
  const deps: PasswordCommandDeps = {
    hasSession: async () => true,
    getFullUser: async () => fullUser(),
    updatePassword: async (args) => {
      events.push("update");
      updates.push(args);
    },
    savePassword: async (password, account) => {
      events.push("save");
      saved.push({ password, account });
    },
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
    expect(password?.commands.map((cmd) => cmd.name())).toEqual(["change"]);
    const change = password?.commands[0];
    expect(change?.options.map((option) => option.long)).toEqual(["--stdin", "--json"]);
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
    expect(updates[0]).toEqual(result);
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
});

describe("password change command", () => {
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
});
