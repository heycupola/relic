import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const realLogger = { ...(await import("@repo/logger")) };
mock.module("@repo/logger", () => ({
  ...realLogger,
  createLogger: () => ({ error: mock(), info: mock(), debug: mock(), warn: mock() }),
  trackEvent: mock(),
  flushTelemetry: mock(() => Promise.resolve()),
  initLogger: mock(() => Promise.resolve()),
}));

const realCli = { ...(await import("../lib/cli")) };
const hasActiveSession = mock(async () => true);
mock.module("../lib/cli", () => ({ ...realCli, hasActiveSession }));

const realDbLease = { ...(await import("../lib/db-lease")) };
const drop = mock(async () => true);
const fakeLease = {
  role: "relic_lease_aaaaaaaaaaaaaaaa",
  expiresAt: 1_700_000_000_000,
  url: "postgresql://relic_lease_aaaaaaaaaaaaaaaa:temp@db.example.test:5432/app?sslmode=verify-full&sslrootcert=system",
  staleCleanupFailed: false,
  drop,
};
const createDatabaseLease = mock(async (_item: unknown, _id: string, _ttlMs: number) => fakeLease);
const runChildWithLease = mock(async () => ({ exitCode: 9, dropped: true }));
mock.module("../lib/db-lease", () => ({
  ...realDbLease,
  createDatabaseLease,
  runChildWithLease,
}));

const ID = "00000000-0000-4000-8000-000000000001";
const record = {
  id: ID,
  kind: "database" as const,
  name: "admin",
  fields: { host: "db.example.test", database: "app", username: "admin", password: "secret" },
  revision: 1,
  updatedAt: 0,
  links: [],
};
const getVaultItem = mock(async (_id: string) => record);
const realVaultStore = { ...(await import("../lib/vault-store")) };
mock.module("../lib/vault-store", () => ({ ...realVaultStore, getVaultItem }));

const realOra = { ...(await import("ora")) };
mock.module("ora", () => ({
  default: () => ({
    start: mock(function (this: unknown) {
      return this;
    }),
    stop: mock(),
    succeed: mock(),
    warn: mock(),
    fail: mock(),
    set text(_value: string) {
      // no-op
    },
  }),
}));

const exitCodes: number[] = [];
class ExitSignal extends Error {}
const realTelemetry = { ...(await import("../lib/telemetry")) };
mock.module("../lib/telemetry", () => ({
  ...realTelemetry,
  flushQueuedTelemetry: mock(async () => {}),
  exitWithTelemetry: mock(async (code: number) => {
    exitCodes.push(code);
    throw new ExitSignal("exit");
  }),
}));

const { default: run } = await import("./run");

afterAll(() => {
  mock.module("@repo/logger", () => realLogger);
  mock.module("../lib/cli", () => realCli);
  mock.module("../lib/db-lease", () => realDbLease);
  mock.module("../lib/vault-store", () => realVaultStore);
  mock.module("ora", () => realOra);
  mock.module("../lib/telemetry", () => realTelemetry);
});

describe("run with a database lease", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    exitCodes.length = 0;
    createDatabaseLease.mockClear();
    runChildWithLease.mockClear();
    getVaultItem.mockClear();
    drop.mockClear();
    for (const name of ["RELIC_SERVICE_TOKEN", "RELIC_API_KEY"]) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  test("injects the lease URL as DATABASE_URL and exits with the command's status", async () => {
    await expect(
      run([process.execPath, "-e", "process.exit(9)"], {
        environment: "",
        dbLease: ID,
        ttl: "1h",
      }),
    ).rejects.toThrow("exit");
    expect(getVaultItem.mock.calls).toEqual([[ID]]);
    expect(createDatabaseLease.mock.calls).toEqual([[record, ID, 3_600_000]]);
    expect(runChildWithLease).toHaveBeenCalledTimes(1);
    const [command, childEnv, lease] = runChildWithLease.mock.calls[0] as unknown as [
      string[],
      Record<string, string>,
      typeof fakeLease,
    ];
    expect(command[0]).toBe(process.execPath);
    expect(childEnv.DATABASE_URL).toBe(fakeLease.url);
    expect(lease).toBe(fakeLease);
    expect(exitCodes[0]).toBe(9);
  });

  test("drops the lease when the command cannot start", async () => {
    await expect(
      run(["/definitely/not-a-command-relic"], {
        environment: "",
        dbLease: ID,
        ttl: "1h",
      }),
    ).rejects.toThrow("exit");
    expect(drop).toHaveBeenCalledTimes(1);
    expect(runChildWithLease).not.toHaveBeenCalled();
    expect(exitCodes[0]).toBe(127);
  });

  test("rejects service-token runs before reading the vault or creating a role", async () => {
    process.env.RELIC_SERVICE_TOKEN = "synthetic-token";
    await expect(
      run([process.execPath, "-e", ""], {
        environment: "",
        dbLease: ID,
        ttl: "1h",
      }),
    ).rejects.toThrow("exit");
    expect(createDatabaseLease).not.toHaveBeenCalled();
    expect(runChildWithLease).not.toHaveBeenCalled();
    expect(exitCodes[0]).toBe(1);
  });
});
