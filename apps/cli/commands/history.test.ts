import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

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

mock.module("../lib/api", () => ({
  ...realApi,
  getApi: () => ({ getSecretHistory, revealSecretHistory, getFullUser }),
}));

mock.module("../lib/cli", () => ({
  ...realCli,
  hasActiveSession: async () => true,
  resolveProjectIdWithConfig: async () => "proj_1",
}));

const decryptSecretValue = mock(async () => "decrypted-value");
mock.module("../lib/crypto", () => ({
  ...realCrypto,
  getProjectKey: async () => "project-key" as unknown as CryptoKey,
  decryptSecretValue,
}));

const { history } = await import("./history");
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
