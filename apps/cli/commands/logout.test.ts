import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as auth from "@repo/auth";
import logout, { type LogoutDeps, type LogoutOptions } from "./logout";

class ExitError extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

// The command sets the exit code of the process, which is the test runner here.
afterEach(() => {
  process.exitCode = 0;
});

async function run(options: LogoutOptions, overrides: Partial<LogoutDeps> = {}) {
  const calls: string[] = [];
  const deps: LogoutDeps = {
    hasSession: async () => true,
    clearReceipts: async () => {
      calls.push("receipts");
    },
    clearCredentials: async () => {
      calls.push("credentials");
    },
    exit: async (code) => {
      throw new ExitError(code);
    },
    ...overrides,
  };
  let stdout = "";
  let stderr = "";
  const log = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    stdout += `${args.map(String).join(" ")}\n`;
  });
  const write = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  const error = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    stderr += `${args.map(String).join(" ")}\n`;
  });
  process.exitCode = 0;
  let code: number;
  try {
    await logout(options, deps);
    code = Number(process.exitCode);
  } catch (err) {
    if (!(err instanceof ExitError)) throw err;
    code = err.code;
  } finally {
    log.mockRestore();
    write.mockRestore();
    error.mockRestore();
  }
  return { code, stdout, stderr, calls };
}

const fails = async () => {
  throw new Error("disk is read-only");
};

test("removes the session, the cached keys, the password and the private key", async () => {
  const cleared: string[] = [];
  const names = [
    "clearCachedUserKeys",
    "clearPassword",
    "clearPrivateKey",
    "clearSession",
  ] as const;
  const spies = [
    spyOn(auth, "validateSession").mockResolvedValue({
      isValid: true,
      isExpired: false,
      session: null,
    }),
    spyOn(auth, "getUserKeyCacheDb").mockResolvedValue({} as never),
    ...names.map((name) =>
      spyOn(auth, name).mockImplementation((async () => {
        cleared.push(name);
      }) as never),
    ),
    spyOn(console, "log").mockImplementation(() => {}),
  ];
  try {
    await logout({ json: true });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  expect(cleared.sort()).toEqual([...names]);
});

describe("logout --json", () => {
  test("reports each outcome with the exit code of the text form", async () => {
    const loggedOut = { hasSession: async () => false };
    const cases: Array<[LogoutOptions, Partial<LogoutDeps>, number, object, string[]]> = [
      [{}, {}, 0, { status: "logged_out" }, ["credentials"]],
      [{}, loggedOut, 0, { status: "not_logged_in" }, ["credentials"]],
      [
        { clearReceipts: true },
        {},
        0,
        { status: "logged_out", receiptsCleared: true },
        ["receipts", "credentials"],
      ],
      [
        { clearReceipts: true },
        { clearReceipts: fails },
        1,
        { status: "logged_out", receiptsCleared: false },
        ["credentials"],
      ],
      [
        { clearReceipts: true },
        loggedOut,
        1,
        { status: "not_logged_in", receiptsCleared: false },
        ["credentials"],
      ],
    ];
    for (const [options, overrides, code, document, calls] of cases) {
      const json = await run({ ...options, json: true }, overrides);
      expect(JSON.parse(json.stdout)).toEqual(document);
      expect(json).toMatchObject({ code, stderr: "", calls });

      const text = await run(options, overrides);
      expect(text).toMatchObject({ code, stdout: "", calls });
      expect(text.stderr).toContain(overrides === loggedOut ? "Not logged in" : "Logged out");
    }
  });

  test("an unexpected failure is the envelope", async () => {
    const { code, stdout, stderr } = await run({ json: true }, { clearCredentials: fails });
    expect(code).toBe(1);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      error: { code: "failed", message: "disk is read-only" },
    });
  });

  // Only without a session: a real logout would clear the keychain of the person who runs this.
  test("works through the real parser", async () => {
    const home = await mkdtemp(join(tmpdir(), "relic-logout-"));
    try {
      const child = Bun.spawnSync(
        [
          process.execPath,
          "--no-env-file",
          join(import.meta.dir, "../index.ts"),
          "logout",
          "--clear-receipts",
          "--json",
        ],
        {
          cwd: home,
          env: { HOME: home, APPDATA: home, USERPROFILE: home, RELIC_TELEMETRY: "false" },
        },
      );
      expect(child.exitCode).toBe(1);
      expect(JSON.parse(child.stdout.toString())).toEqual({
        status: "not_logged_in",
        receiptsCleared: false,
      });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});
