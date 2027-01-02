import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

const realOra = { ...(await import("ora")) };
const realConfig = { ...(await import("../lib/config")) };

mock.module("@repo/logger", () => ({
  createLogger: () => ({ error: mock(), info: mock(), debug: mock(), warn: mock() }),
  trackEvent: mock(),
  trackError: mock(),
  initLogger: mock(() => Promise.resolve()),
  flushTelemetry: mock(() => Promise.resolve()),
  saveTelemetryPreference: mock(),
  getTelemetryPreference: mock(() => null),
  pendingTelemetryNotice: mock(() => null),
  getConfigDir: mock(() => "/tmp"),
  getLogsDir: mock(() => "/tmp"),
}));

mock.module("ora", () => ({
  default: () => ({
    start: mock(function (this: unknown) {
      return this;
    }),
    stop: mock(),
    succeed: mock(),
    warn: mock(),
    fail: mock(),
    set text(_v: string) {
      // no-op
    },
  }),
}));

const realApi = { ...(await import("../lib/api")) };
mock.module("../lib/api", () => ({
  ...realApi,
  getApi: mock(() => ({})),
  exportSecretsViaApiKey: mock(),
  exportSecretsViaServiceToken: mock(),
  fetchUserKeysViaApiKey: mock(),
  ProPlanRequiredError: class extends Error {
    upgradeUrl: string;
    constructor(msg: string, url: string) {
      super(msg);
      this.upgradeUrl = url;
    }
  },
}));

mock.module("../lib/config", () => ({
  findConfig: mock(() => Promise.resolve(null)),
  configExists: mock(() => Promise.resolve(false)),
  createConfig: mock(() => ({ project_id: "" })),
  createRelicDir: mock(() => Promise.resolve("")),
  getConfigFilePath: mock(() => "relic.toml"),
  saveConfig: mock(() => Promise.resolve("")),
  loadConfig: mock(() => Promise.resolve(null)),
  getRelicDir: mock(() => ""),
  getCacheDbPath: mock(() => ""),
  findRelicDir: mock(() => Promise.resolve(null)),
}));

const realCliCrypto = { ...(await import("../lib/crypto")) };
mock.module("../lib/crypto", () => ({
  ensureUnlocked: mock(() => Promise.resolve(true)),
  getProjectKey: mock(),
  decryptSecrets: mock(),
  ProjectKeyError: class extends Error {
    code: string;
    constructor(msg: string, code: string) {
      super(msg);
      this.code = code;
    }
  },
}));

mock.module("../ffi/bridge", () => ({
  RunnerBridge: { getInstance: mock(() => Promise.resolve({})) },
}));

// NOTE: Do not mock helpers/cache or @repo/auth here. mock.module() is global and persists
// to other test files. run.test.ts needs real implementations. Our scope validation test
// exits before any cache/auth usage, so no mocks are needed.

const { default: run, commandExists, resolveProjectId, toProcessExitCode } = await import("./run");

afterAll(() => {
  mock.module("ora", () => realOra);
  mock.module("../lib/config", () => realConfig);
  mock.module("../lib/api", () => realApi);
  mock.module("../lib/crypto", () => realCliCrypto);
});

describe("run validation", () => {
  let exitSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    exitSpy = spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit");
    });
    errorSpy = spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });

  test("rejects invalid scope before reaching decrypt pipeline", async () => {
    try {
      await run(["echo", "hi"], { environment: "prod", scope: "invalid" as any });
    } catch {
      // process.exit throws
    }

    expect(exitSpy).toHaveBeenCalledWith(1);
    const output = errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join(" ");
    expect(output).toContain("--scope must be");
  });

  test("names the full environment flag when it is missing", async () => {
    try {
      await run(["echo", "hi"], { environment: "" });
    } catch {
      // process.exit throws
    }

    expect(exitSpy).toHaveBeenCalledWith(1);
    const output = errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join(" ");
    expect(output).toContain("-e, --environment is required");
  });
});

describe("resolveProjectId", () => {
  const originalEnv = process.env.RELIC_PROJECT_ID;

  afterEach(() => {
    if (originalEnv !== undefined) {
      process.env.RELIC_PROJECT_ID = originalEnv;
    } else {
      delete process.env.RELIC_PROJECT_ID;
    }
  });

  test("returns options.project when provided", () => {
    const result = resolveProjectId({ environment: "prod", project: "proj_123" });
    expect(result).toBe("proj_123");
  });

  test("falls back to RELIC_PROJECT_ID env var", () => {
    process.env.RELIC_PROJECT_ID = "env_proj_456";
    const result = resolveProjectId({ environment: "prod" });
    expect(result).toBe("env_proj_456");
  });

  test("returns null when neither is set", () => {
    delete process.env.RELIC_PROJECT_ID;
    const result = resolveProjectId({ environment: "prod" });
    expect(result).toBeNull();
  });
});

describe("toProcessExitCode", () => {
  test("maps the runner's -1 (could not start) to 127", () => {
    expect(toProcessExitCode(-1)).toBe(127);
  });

  test("passes through child exit codes and 128+N signal codes", () => {
    expect(toProcessExitCode(0)).toBe(0);
    expect(toProcessExitCode(3)).toBe(3);
    expect(toProcessExitCode(130)).toBe(130);
  });
});

describe("commandExists", () => {
  test("finds commands on the given PATH", () => {
    expect(commandExists("sh", process.env.PATH)).toBe(true);
    expect(commandExists("definitely-not-a-real-command-xyz", process.env.PATH)).toBe(false);
  });

  test("checks explicit paths directly", () => {
    expect(commandExists(process.execPath, undefined)).toBe(true);
    expect(commandExists("./does-not-exist.sh", process.env.PATH)).toBe(false);
  });
});
