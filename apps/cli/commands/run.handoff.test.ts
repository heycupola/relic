import { beforeEach, describe, expect, mock, test } from "bun:test";

const calls: string[] = [];

mock.module("@repo/logger", () => ({
  createLogger: () => ({ error: mock(), info: mock(), debug: mock(), warn: mock() }),
  trackEvent: mock(),
  trackError: mock(),
  initLogger: mock(() => Promise.resolve()),
  flushTelemetry: mock(async () => {
    // Resolve on a later tick, so the order below only holds if the flush is awaited.
    await new Promise((resolve) => setTimeout(resolve, 5));
    calls.push("flush");
  }),
  saveTelemetryPreference: mock(),
  getTelemetryPreference: mock(() => null),
  pendingTelemetryNotice: mock(() => null),
  getConfigDir: mock(() => "/tmp"),
  getLogsDir: mock(() => "/tmp"),
}));

mock.module("../ffi/bridge", () => ({
  RunnerBridge: {
    getInstance: mock(() =>
      Promise.resolve({
        runWithSecrets: () => {
          calls.push("runner");
          return 0;
        },
      }),
    ),
  },
}));

// NOTE: mock.module() is global and persists to other test files, so only the two modules
// above are mocked. Everything else `runWithEnv` touches is real.

const { runWithEnv } = await import("./run");

describe("runWithEnv", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  // On macOS and Linux the runner replaces this process with the command, so telemetry that is
  // still queued when the runner is called is never sent.
  test.skipIf(process.platform === "win32")(
    "sends queued telemetry before the runner replaces the process",
    async () => {
      expect(await runWithEnv(["true"], { API_KEY: "value" })).toBe(0);
      expect(calls).toEqual(["flush", "runner"]);
    },
  );

  test.skipIf(process.platform !== "win32")(
    "does not delay the command on Windows, where the runner returns",
    async () => {
      expect(await runWithEnv(["cmd"], { API_KEY: "value" })).toBe(0);
      expect(calls).toEqual(["runner"]);
    },
  );
});
