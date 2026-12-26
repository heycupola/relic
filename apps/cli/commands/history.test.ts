import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConvexError } from "convex/values";

const realLogger = { ...(await import("@repo/logger")) };
const realApi = { ...(await import("../lib/api")) };
const realCli = { ...(await import("../lib/cli")) };
const realCrypto = { ...(await import("../lib/crypto")) };
const realOra = { ...(await import("ora")) };

const mockTrackEvent = mock();
mock.module("@repo/logger", () => ({
  ...realLogger,
  createLogger: () => ({ error: mock(), info: mock(), debug: mock(), warn: mock() }),
  trackEvent: mockTrackEvent,
}));

mock.module("ora", () => ({
  default: () => ({
    start: mock(function (this: unknown) {
      return this;
    }),
    stop: mock(),
    succeed: mock(),
    info: mock(),
    fail: mock(),
    set text(_value: string) {
      // no-op
    },
  }),
}));

const getSecretHistory = mock();
const revealSecretHistory = mock();
const getFullUser = mock();
const restoreSecretVersion = mock();
const getProjectEnvironments = mock();
const getEnvironmentData = mock();
// The history of a protected environment comes without the wrapped key, so it is looked up.
const getProject = mock(async () => ({ ownerId: "user_owner", encryptedProjectKey: "owner-key" }));
const getProjectShare = mock(async (): Promise<{ encryptedProjectKey: string } | null> => ({
  encryptedProjectKey: "encrypted-project-key",
}));

mock.module("../lib/api", () => ({
  ...realApi,
  getApi: () => ({
    getSecretHistory,
    revealSecretHistory,
    getFullUser,
    restoreSecretVersion,
    getProjectEnvironments,
    getEnvironmentData,
    getProject,
    getProjectShare,
  }),
}));

let session = true;
let projectId: string | null = "proj_1";
mock.module("../lib/cli", () => ({
  ...realCli,
  hasActiveSession: async () => session,
  resolveProjectIdWithConfig: async () => projectId,
}));

const decryptSecretValue = mock(async () => "decrypted-value");
const getProjectKey = mock(async (_wrapped: string) => "project-key" as unknown as CryptoKey);
mock.module("../lib/crypto", () => ({
  ...realCrypto,
  getProjectKey,
  decryptSecretValue,
}));

const { history, rollback } = await import("./history");
const { plain } = await import("../lib/ui.capture");

const STRIPPED = {
  secret: {
    id: "secret_1",
    key: "API_KEY",
    isDeleted: false,
    currentVersion: 2,
    encryptedValue: null,
    valueType: "string" as const,
    scope: "shared" as const,
    updatedBy: "user_1",
    updatedByEmail: "alice@example.com",
    updatedAt: 1_800_000_000_000,
  },
  versions: [
    {
      id: "h1",
      version: 1,
      key: "API_KEY",
      encryptedValue: "",
      valueType: "string" as const,
      scope: "shared" as const,
      changeType: "updated" as const,
      changedBy: "user_1",
      changedByEmail: "alice@example.com",
      changedAt: 1_700_000_000_000,
    },
  ],
  encryptedProjectKey: "",
  retentionLimit: 10,
};

const REVEALED = {
  ...STRIPPED,
  secret: { ...STRIPPED.secret, encryptedValue: "cipher-current" },
  versions: [{ ...STRIPPED.versions[0]!, encryptedValue: "cipher-v1" }],
  encryptedProjectKey: "encrypted-project-key",
};

afterAll(() => {
  mock.module("@repo/logger", () => realLogger);
  mock.module("ora", () => realOra);
  mock.module("../lib/api", () => realApi);
  mock.module("../lib/cli", () => realCli);
  mock.module("../lib/crypto", () => realCrypto);
});

describe("history --reveal", () => {
  let logSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    getSecretHistory.mockReset();
    revealSecretHistory.mockReset();
    getFullUser.mockReset();
    decryptSecretValue.mockClear();
    mockTrackEvent.mockClear();
    getSecretHistory.mockImplementation(async () => STRIPPED);
    revealSecretHistory.mockImplementation(async () => REVEALED);
    getFullUser.mockImplementation(async () => ({
      encryptedPrivateKey: "enc",
      salt: "salt",
    }));
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  test("uses the audited reveal mutation and pins the grant", async () => {
    await history("API_KEY", {
      environment: "production",
      folder: "api",
      project: "proj_1",
      reveal: true,
      yes: true,
      json: true,
      grant: "req_protected",
    });

    expect(getSecretHistory).toHaveBeenCalledTimes(1);
    expect(revealSecretHistory).toHaveBeenCalledWith({
      projectId: "proj_1",
      environmentName: "production",
      folderName: "api",
      key: "API_KEY",
      authorizationId: "req_protected",
    });
    expect(decryptSecretValue).toHaveBeenCalledTimes(2);
    const output = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
    expect(output.versions.map((row: { value: string }) => row.value)).toEqual([
      "decrypted-value",
      "decrypted-value",
    ]);
  });

  test("--audit asks the server to record the read, and only then", async () => {
    const options = { environment: "production", project: "proj_1", reveal: true, yes: true };
    await history("API_KEY", { ...options, json: true });
    expect(revealSecretHistory.mock.calls[0]?.[0]).not.toHaveProperty("audit");
    const plainRead = logSpy.mock.calls.at(-1)?.[0];

    await history("API_KEY", { ...options, json: true, audit: true });
    expect(revealSecretHistory.mock.calls[1]?.[0]).toEqual({
      projectId: "proj_1",
      environmentName: "production",
      folderName: undefined,
      key: "API_KEY",
      authorizationId: undefined,
      audit: true,
    });
    expect(logSpy.mock.calls.at(-1)?.[0]).toBe(plainRead);

    await history("API_KEY", { ...options, audit: true, version: "1", grant: "req_1" });
    expect(revealSecretHistory.mock.calls[2]?.[0]).toMatchObject({
      authorizationId: "req_1",
      audit: true,
    });
  });

  test("metadata-only history never calls the reveal path", async () => {
    await history("API_KEY", {
      environment: "production",
      folder: "api",
      project: "proj_1",
      json: true,
    });

    expect(getSecretHistory).toHaveBeenCalledTimes(1);
    expect(revealSecretHistory).not.toHaveBeenCalled();
    expect(decryptSecretValue).not.toHaveBeenCalled();
    const output = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
    expect(output.versions.every((row: { value?: string }) => row.value === undefined)).toBe(true);
  });
});

describe("history for a person", () => {
  let logSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    getSecretHistory.mockReset();
    revealSecretHistory.mockReset();
    getSecretHistory.mockImplementation(async () => STRIPPED);
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  function printed(): string[] {
    return logSpy.mock.calls.map(([line]: unknown[]) => plain(String(line ?? "")));
  }

  const options = { environment: "production", folder: "api", project: "proj_1" };
  const rollback = "relic rollback API_KEY -e production -f api --to <version>";

  test("prints the versions without a title, then how to roll back", async () => {
    await history("API_KEY", options);

    const lines = printed();
    expect(lines[0]).toMatch(/^VERSION\s+CHANGE\s+WHEN\s+BY\s+VALUE$/);
    expect(lines[1]).toMatch(/^v2\s+current\s+.+alice@example\.com\s+-$/);
    expect(lines[2]).toMatch(/^v1\s+updated\s+.+alice@example\.com\s+-$/);
    expect(lines[3]).toBe("");
    expect(lines.slice(4).join(" ")).toBe(`Roll back with ${rollback}`);
    expect(revealSecretHistory).not.toHaveBeenCalled();
  });

  test("mentions the limit only once it has dropped a version", async () => {
    getSecretHistory.mockImplementation(async () => ({ ...STRIPPED, retentionLimit: 1 }));
    await history("API_KEY", options);

    expect(printed().slice(4).join(" ")).toBe(
      `Only the last 1 versions are kept. Roll back with ${rollback}`,
    );
  });

  test("says how to restore a deleted secret", async () => {
    getSecretHistory.mockImplementation(async () => ({
      ...STRIPPED,
      secret: { ...STRIPPED.secret, isDeleted: true, currentVersion: null },
    }));
    await history("API_KEY", options);

    const lines = printed();
    expect(lines[1]).toMatch(/^v1\s+updated/);
    // A warning, with the next step beside it or on the line under it.
    const warning = lines.slice(3).join(" ").replace(/\s+/g, " ");
    expect(warning).toContain(" API_KEY is deleted");
    expect(warning).toEndWith(` Restore it with ${rollback}.`);
  });

  test("says that history starts with the next change when there is none", async () => {
    getSecretHistory.mockImplementation(async () => ({ ...STRIPPED, versions: [] }));
    await history("API_KEY", options);

    expect(printed().slice(-2)).toEqual([
      "",
      "No previous versions yet. History starts with the next change.",
    ]);
  });
});

describe("history and rollback --json", () => {
  let logSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  let exitSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    for (const fn of [getSecretHistory, revealSecretHistory, getFullUser, restoreSecretVersion]) {
      fn.mockReset();
    }
    decryptSecretValue.mockClear();
    getSecretHistory.mockImplementation(async () => STRIPPED);
    revealSecretHistory.mockImplementation(async () => REVEALED);
    getFullUser.mockImplementation(async () => ({ encryptedPrivateKey: "enc", salt: "salt" }));
    restoreSecretVersion.mockImplementation(async () => ({
      restoredVersion: 1,
      wasDeleted: false,
    }));
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
    exitSpy = spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit");
    }) as never);
  });

  afterEach(() => {
    session = true;
    projectId = "proj_1";
    logSpy.mockRestore();
    stderrSpy.mockRestore();
    exitSpy.mockRestore();
  });

  const target = { environment: "Production", json: true };

  const document = () => {
    expect(logSpy).toHaveBeenCalledTimes(1);
    return JSON.parse(String(logSpy.mock.calls[0]?.[0]));
  };
  const stderrText = () =>
    stderrSpy.mock.calls.map(([chunk]: unknown[]) => plain(String(chunk))).join("");

  async function failure(run: () => Promise<void>) {
    logSpy.mockClear();
    stderrSpy.mockClear();
    exitSpy.mockClear();
    await expect(run()).rejects.toThrow("process.exit");
    expect(exitSpy).toHaveBeenCalledWith(1);
    return document().error;
  }

  test("--version reveals and decrypts only that version", async () => {
    await history("API_KEY", { ...target, reveal: true, version: "1", yes: true });

    expect(decryptSecretValue).toHaveBeenCalledTimes(1);
    expect((decryptSecretValue.mock.calls as unknown[][])[0]?.[1]).toBe("cipher-v1");
    const { versions } = document();
    expect(versions[0]).toEqual({
      version: 2,
      current: true,
      changeType: "current",
      changedAt: new Date(1_800_000_000_000).toISOString(),
      changedBy: "alice@example.com",
    });
    expect(versions[1]).toMatchObject({ version: 1, value: "decrypted-value" });
  });

  test("a CLI that can't open the key stops before the audited read", async () => {
    const reveal = { ...target, reveal: true, yes: true, grant: "req_1", audit: true };
    getProjectKey.mockImplementationOnce(async () => {
      throw new realCrypto.ProjectKeyError(realCli.NO_PASSWORD_MESSAGE, "NO_PASSWORD");
    });
    expect(await failure(() => history("API_KEY", reveal))).toEqual({
      code: "password_required",
      message: realCli.NO_PASSWORD_MESSAGE,
    });

    getFullUser.mockImplementationOnce(async () => ({ id: "user_1" }));
    expect((await failure(() => history("API_KEY", reveal))).message).toBe(
      realCli.NO_KEYS_HISTORY_MESSAGE,
    );

    getProjectShare.mockImplementationOnce(async () => null);
    expect((await failure(() => history("API_KEY", reveal))).message).toBe(
      "You don't have access to this project's encryption key.",
    );
    expect(revealSecretHistory).not.toHaveBeenCalled();
  });

  test("opens the key of this account first, and again after a rotation", async () => {
    const reveal = { ...target, reveal: true, yes: true };
    const order: string[] = [];
    getProjectKey.mockClear();
    getProject.mockClear();
    getProjectKey.mockImplementation(async (wrapped) => {
      order.push(`open ${wrapped}`);
      return "project-key" as unknown as CryptoKey;
    });
    revealSecretHistory.mockImplementation(async () => {
      order.push("reveal");
      return REVEALED;
    });
    try {
      // A collaborator: the key of the share, which is the one that the read returns.
      await history("API_KEY", reveal);
      expect(order).toEqual(["open encrypted-project-key", "reveal"]);

      // The owner, whose key was rotated between the two requests.
      order.length = 0;
      getFullUser.mockImplementation(async () => ({
        id: "user_owner",
        encryptedPrivateKey: "enc",
        salt: "salt",
      }));
      await history("API_KEY", reveal);
      expect(order).toEqual(["open owner-key", "reveal", "open encrypted-project-key"]);

      // An open environment sends the wrapped key with the history, so nothing is looked up.
      order.length = 0;
      getProject.mockClear();
      getSecretHistory.mockImplementation(async () => REVEALED);
      await history("API_KEY", reveal);
      expect(order).toEqual(["open encrypted-project-key", "reveal"]);
      expect(getProject).not.toHaveBeenCalled();
    } finally {
      getProjectKey.mockImplementation(async () => "project-key" as unknown as CryptoKey);
    }
  });

  test("--version shows one value in the table", async () => {
    await history("API_KEY", {
      environment: "production",
      reveal: true,
      version: "1",
      yes: true,
    });

    const lines = logSpy.mock.calls.map(([line]: unknown[]) => plain(String(line ?? "")));
    expect(lines[1]).toMatch(/^v2\s.*\s-$/);
    expect(lines[2]).toMatch(/^v1\s.*decrypted-value$/);
  });

  test("bad --version and --reveal combinations are invalid options", async () => {
    const reveal = { ...target, reveal: true, yes: true };
    for (const version of ["0", "-1", "1.5", "abc", ""]) {
      expect((await failure(() => history("API_KEY", { ...reveal, version }))).code).toBe(
        "invalid_option",
      );
    }
    expect(await failure(() => history("API_KEY", { ...target, version: "1" }))).toEqual({
      code: "invalid_option",
      message: "--version needs --reveal",
    });
    const unconfirmed = await failure(() => history("API_KEY", { ...target, reveal: true }));
    expect(unconfirmed.code).toBe("invalid_option");
    expect(getSecretHistory).not.toHaveBeenCalled();

    expect(await failure(() => history("API_KEY", { ...reveal, version: "7" }))).toEqual({
      code: "invalid_option",
      message: "Version 7 not found. Available versions: v1, v2",
    });
    expect(revealSecretHistory).not.toHaveBeenCalled();
  });

  test("--audit without --reveal is an invalid option", async () => {
    expect(await failure(() => history("API_KEY", { ...target, audit: true }))).toEqual({
      code: "invalid_option",
      message: "--audit needs --reveal",
    });
    expect(getSecretHistory).not.toHaveBeenCalled();
    expect(revealSecretHistory).not.toHaveBeenCalled();
  });

  test("a refused audited reveal is not tried again without the audit", async () => {
    const message = "ArgumentValidationError: Object contains extra field `audit`";
    revealSecretHistory.mockImplementation(async () => {
      throw new Error(message);
    });
    const run = () => history("API_KEY", { ...target, reveal: true, audit: true, yes: true });

    expect(await failure(run)).toEqual({ code: "failed", message });
    expect(revealSecretHistory).toHaveBeenCalledTimes(1);
    expect(revealSecretHistory.mock.calls[0]?.[0]).toMatchObject({ audit: true });
    expect(decryptSecretValue).not.toHaveBeenCalled();
  });

  test("a server refusal keeps its code, message and details", async () => {
    const limited = {
      code: "rate_limited",
      message: "Too many requests. Please wait 7 seconds.",
      retryAfterSeconds: 7,
    };
    getSecretHistory.mockImplementation(async () => {
      throw new ConvexError({ ...limited, code: "RATE_LIMIT_EXCEEDED" });
    });
    expect(await failure(() => history("API_KEY", target))).toEqual(limited);
    expect(await failure(() => rollback("API_KEY", { ...target, to: "1", yes: true }))).toEqual(
      limited,
    );

    getSecretHistory.mockImplementation(async () => STRIPPED);
    revealSecretHistory.mockImplementation(async () => {
      throw new ConvexError({
        code: "PROTECTED_ENVIRONMENT_ACCESS_REQUIRED",
        message: "Production is protected. Request access first.",
      });
    });
    expect(await failure(() => history("API_KEY", { ...target, reveal: true, yes: true }))).toEqual(
      { code: "grant_required", message: "Production is protected. Request access first." },
    );

    restoreSecretVersion.mockImplementation(async () => {
      throw new ConvexError({
        code: "INSUFFICIENT_PERMISSION",
        message: "You cannot change secrets in this project.",
      });
    });
    expect(await failure(() => rollback("API_KEY", { ...target, to: "1", yes: true }))).toEqual({
      code: "permission_denied",
      message: "You cannot change secrets in this project.",
    });
  });

  test("history prints the envelope and keeps the text on stderr", async () => {
    getSecretHistory.mockImplementation(async () => {
      throw new ConvexError({ code: "SECRET_NOT_FOUND", message: "Secret not found" });
    });
    expect(await failure(() => history("API_KEY", target))).toEqual({
      code: "secret_not_found",
      message: "Secret not found",
    });
    expect(stderrText()).toMatch(/^\S Secret not found\n$/);

    projectId = null;
    expect((await failure(() => history("API_KEY", target))).code).toBe("no_config");
    session = false;
    expect((await failure(() => history("API_KEY", target))).code).toBe("not_logged_in");
  });

  test("rollback reports a restored version", async () => {
    restoreSecretVersion.mockImplementation(async () => ({ restoredVersion: 1, wasDeleted: true }));
    await rollback("API_KEY", { ...target, folder: "Api", to: "1", yes: true });

    expect(restoreSecretVersion).toHaveBeenCalledWith("secret_1", 1);
    expect(document()).toEqual({
      status: "restored",
      projectId: "proj_1",
      environment: "Production",
      folder: "Api",
      key: "API_KEY",
      version: 1,
      wasDeleted: true,
    });
  });

  test("rollback to the current version changes nothing", async () => {
    await rollback("API_KEY", { ...target, to: "v2", yes: true });

    expect(restoreSecretVersion).not.toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();
    expect(document()).toEqual({
      status: "unchanged",
      projectId: "proj_1",
      environment: "Production",
      folder: null,
      key: "API_KEY",
      version: 2,
      wasDeleted: false,
    });
  });

  test("rollback reports failures as an envelope", async () => {
    const unconfirmed = await failure(() => rollback("API_KEY", { ...target, to: "1" }));
    expect(unconfirmed.code).toBe("invalid_option");
    const badVersion = await failure(() =>
      rollback("API_KEY", { ...target, to: "latest", yes: true }),
    );
    expect(badVersion).toEqual({
      code: "invalid_option",
      message: "--to must be a version number, e.g. --to 3",
    });
    expect(getSecretHistory).not.toHaveBeenCalled();

    expect(await failure(() => rollback("API_KEY", { ...target, to: "7", yes: true }))).toEqual({
      code: "invalid_option",
      message: "Version 7 not found. Available versions: v1",
    });
    session = false;
    const loggedOut = await failure(() => rollback("API_KEY", { ...target, to: "1", yes: true }));
    expect(loggedOut.code).toBe("not_logged_in");
    expect(restoreSecretVersion).not.toHaveBeenCalled();
  });
});

describe("history and rollback with IDs", () => {
  const ENV_ID = "k17dhc0gzsnm3xa3bngkkyeg9s6y8dxr";
  const FOLDER_ID = "j97a5hgrbk9s4y2yh9fmd7p9qx6z0wyh";
  const UNKNOWN_ID = "k17zzzzzzzzzzzzzzzzzzzzzzzzzzzzz";
  const byId = { environment: ENV_ID, folder: FOLDER_ID };
  const stored = { environmentName: "Production", folderName: "api" };

  let logSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  let exitSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    for (const fn of [
      getSecretHistory,
      revealSecretHistory,
      restoreSecretVersion,
      getProjectEnvironments,
      getEnvironmentData,
    ]) {
      fn.mockReset();
    }
    getSecretHistory.mockImplementation(async () => STRIPPED);
    revealSecretHistory.mockImplementation(async () => REVEALED);
    getFullUser.mockImplementation(async () => ({ encryptedPrivateKey: "enc", salt: "salt" }));
    restoreSecretVersion.mockImplementation(async () => ({
      restoredVersion: 1,
      wasDeleted: false,
    }));
    getProjectEnvironments.mockImplementation(async () => [{ id: ENV_ID, name: "Production" }]);
    getEnvironmentData.mockImplementation(async () => ({
      folders: [{ id: FOLDER_ID, name: "api" }],
      secrets: [],
    }));
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
    exitSpy = spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit");
    }) as never);
  });

  afterEach(() => {
    logSpy.mockRestore();
    stderrSpy.mockRestore();
    exitSpy.mockRestore();
  });

  const document = () => {
    expect(logSpy).toHaveBeenCalledTimes(1);
    return JSON.parse(String(logSpy.mock.calls[0]?.[0]));
  };

  const commands: Array<[string, (location: typeof byId) => Promise<void>]> = [
    ["history", (location) => history("API_KEY", { ...location, json: true })],
    [
      "rollback",
      (location) => rollback("API_KEY", { ...location, to: "1", json: true, yes: true }),
    ],
  ];

  test.each(commands)("%s sends and prints the stored names", async (_name, run) => {
    await run(byId);

    expect(getProjectEnvironments).toHaveBeenCalledWith("proj_1");
    expect(getEnvironmentData).toHaveBeenCalledWith(ENV_ID);
    expect(getSecretHistory).toHaveBeenCalledWith({
      projectId: "proj_1",
      ...stored,
      key: "API_KEY",
    });
    expect(document()).toMatchObject({ environment: "Production", folder: "api" });
  });

  test("--reveal sends the stored names too, after one lookup", async () => {
    await history("API_KEY", { ...byId, json: true, reveal: true, yes: true });

    expect(revealSecretHistory.mock.calls[0]?.[0]).toMatchObject(stored);
    expect(getProjectEnvironments).toHaveBeenCalledTimes(1);
  });

  test("the rollback hint names the stored location", async () => {
    await history("API_KEY", byId);

    const text = logSpy.mock.calls.map(([line]: unknown[]) => plain(String(line ?? ""))).join(" ");
    expect(text).toContain("relic rollback API_KEY -e Production -f api --to <version>");
  });

  test.each(commands)("%s with names makes no lookup", async (_name, run) => {
    await run({ environment: "PRODUCTION", folder: "Api" });

    expect(getProjectEnvironments).not.toHaveBeenCalled();
    expect(getEnvironmentData).not.toHaveBeenCalled();
    expect(getSecretHistory.mock.calls[0]?.[0]).toMatchObject({
      environmentName: "PRODUCTION",
      folderName: "Api",
    });
    expect(document()).toMatchObject({ environment: "PRODUCTION", folder: "Api" });
  });

  test.each(commands)("%s leaves an unknown ID to the server", async (_name, run) => {
    getSecretHistory.mockImplementation(async () => {
      throw new ConvexError({ code: "ENVIRONMENT_NOT_FOUND", message: "Environment not found" });
    });
    await expect(run({ environment: UNKNOWN_ID, folder: "api" })).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(getSecretHistory.mock.calls[0]?.[0]).toMatchObject({ environmentName: UNKNOWN_ID });
    expect(document()).toEqual({
      error: { code: "environment_not_found", message: "Environment not found" },
    });
  });

  test.each(commands)("%s reports a failed lookup as an envelope", async (_name, run) => {
    getProjectEnvironments.mockImplementation(async () => {
      throw new realApi.NetworkError("Couldn't reach Relic.");
    });
    await expect(run(byId)).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(getSecretHistory).not.toHaveBeenCalled();
    expect(document()).toEqual({ error: { code: "network", message: "Couldn't reach Relic." } });
  });
});

describe("through the real parser", () => {
  async function runCli(args: string[]) {
    const home = await mkdtemp(join(tmpdir(), "relic-history-cmd-"));
    try {
      const child = Bun.spawnSync(
        [process.execPath, "--no-env-file", join(import.meta.dir, "..", "index.ts"), ...args],
        {
          cwd: home,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            APPDATA: home,
            USERPROFILE: home,
            RELIC_TELEMETRY: "false",
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      return { exitCode: child.exitCode, json: JSON.parse(child.stdout.toString()) };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each([
    ["history KEY -e dev --reveal --version 3 --json --yes", "not_logged_in"],
    ["history K -e dev --audit --json", "invalid_option"],
    ["rollback KEY -e dev --to 2 --json", "invalid_option"],
    ["rotation clear KEY -e dev --json", "not_logged_in"],
  ])(
    "relic %s fails with %s",
    async (line, code) => {
      const { exitCode, json } = await runCli(line.split(" "));
      expect(exitCode).toBe(1);
      expect(json).toMatchObject({ error: { code } });
    },
    30_000,
  );
});
