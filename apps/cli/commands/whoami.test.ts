import { describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthNetworkError } from "@repo/auth";
import type { FullUser } from "../lib/api";
import { NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import whoami, { type WhoamiDeps } from "./whoami";

class ExitError extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

const USER: FullUser = {
  id: "user_1",
  name: "Owner",
  email: "owner@example.com",
  hasPro: true,
  planName: "Pro trial",
  canWrite: false,
  publicKey: "public",
  encryptedPrivateKey: "encrypted",
  salt: "salt",
};

async function run(options: { json?: boolean }, overrides: Partial<WhoamiDeps> = {}) {
  const deps: WhoamiDeps = {
    hasSession: async () => true,
    getFullUser: async () => USER,
    hasPassword: async () => true,
    canUnlock: async () => true,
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
  const out = spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const err = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  let code = 0;
  try {
    await whoami(options, deps);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    code = error.code;
  } finally {
    log.mockRestore();
    out.mockRestore();
    err.mockRestore();
  }
  return { code, stdout, stderr };
}

describe("whoami --json", () => {
  test("prints the account and nothing on stderr", async () => {
    const { code, stdout, stderr } = await run({ json: true });
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      id: "user_1",
      name: "Owner",
      email: "owner@example.com",
      plan: "Pro trial",
      hasPro: true,
      canWrite: false,
      hasKeys: true,
      hasStoredPassword: true,
      canUnlock: true,
    });
  });

  test("tells a device with only the private key from a locked one", async () => {
    const keys: Array<string | undefined> = [];
    for (const isUnlocked of [true, false]) {
      const { stdout } = await run(
        { json: true },
        {
          hasPassword: async () => false,
          canUnlock: async (publicKey) => {
            keys.push(publicKey);
            return isUnlocked;
          },
        },
      );
      expect(JSON.parse(stdout)).toMatchObject({
        hasKeys: true,
        hasStoredPassword: false,
        canUnlock: isUnlocked,
      });
    }
    // With the public key, a key from before a rotation doesn't count.
    expect(keys).toEqual(["public", "public"]);
  });

  test("can write when an older server does not say, and needs all three parts of the keys", async () => {
    for (const missing of ["publicKey", "encryptedPrivateKey", "salt"]) {
      const { stdout } = await run(
        { json: true },
        {
          getFullUser: async () => ({
            ...USER,
            hasPro: false,
            planName: undefined,
            canWrite: undefined,
            [missing]: undefined,
          }),
          hasPassword: async () => false,
        },
      );
      expect(JSON.parse(stdout)).toMatchObject({
        plan: "Free",
        canWrite: true,
        hasKeys: false,
        hasStoredPassword: false,
        canUnlock: false,
      });
    }
  });

  test("reports no session and an unreachable server", async () => {
    const loggedOut = await run({ json: true }, { hasSession: async () => false });
    expect(loggedOut.code).toBe(1);
    expect(loggedOut.stderr).toBe("");
    expect(JSON.parse(loggedOut.stdout)).toEqual({
      error: { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE },
    });

    const offline = await run(
      { json: true },
      {
        getFullUser: async () => {
          throw new AuthNetworkError();
        },
      },
    );
    expect(offline.code).toBe(1);
    expect(JSON.parse(offline.stdout)).toMatchObject({ error: { code: "network" } });
  });

  test("works through the real parser", async () => {
    const home = await mkdtemp(join(tmpdir(), "relic-whoami-"));
    try {
      const child = Bun.spawnSync(
        [
          process.execPath,
          "--no-env-file",
          join(import.meta.dir, "../index.ts"),
          "whoami",
          "--json",
        ],
        {
          cwd: home,
          env: { HOME: home, APPDATA: home, USERPROFILE: home, RELIC_TELEMETRY: "false" },
        },
      );
      expect(child.exitCode).toBe(1);
      expect(JSON.parse(child.stdout.toString())).toMatchObject({
        error: { code: "not_logged_in" },
      });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});

describe("whoami", () => {
  test("text output does not read the stored password", async () => {
    const { code, stdout } = await run(
      {},
      {
        hasPassword: async () => {
          throw new Error("keychain was read");
        },
        canUnlock: async () => {
          throw new Error("keychain was read");
        },
      },
    );
    expect(code).toBe(0);
    for (const text of ["Owner", "owner@example.com", "Pro trial"]) expect(stdout).toContain(text);
    expect(stdout).not.toContain("user_1");
  });

  test("text failure stays on stderr", async () => {
    const { code, stdout, stderr } = await run({}, { hasSession: async () => false });
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Not logged in");
  });
});
