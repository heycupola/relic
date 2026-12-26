import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

const realLogger = { ...(await import("@repo/logger")) };

mock.module("@repo/logger", () => ({
  ...realLogger,
  createLogger: () => ({ error: mock(), info: mock(), debug: mock(), warn: mock() }),
  trackEvent: mock(),
  flushTelemetry: mock(() => Promise.resolve()),
  initLogger: mock(() => Promise.resolve()),
}));

const { validateRunOptions } = await import("./run");

afterAll(() => {
  mock.module("@repo/logger", () => realLogger);
});

const ID = "00000000-0000-4000-8000-000000000001";

describe("run database lease validation", () => {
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

  test("allows a lease without an environment and validates the flag pair", async () => {
    await validateRunOptions({ environment: "", dbLease: ID, ttl: "1h" });
    expect(exitSpy).not.toHaveBeenCalled();

    for (const [options, message] of [
      [{ environment: "", dbLease: ID }, "--db-lease requires --ttl"],
      [{ environment: "development", ttl: "1h" }, "--ttl requires --db-lease"],
      [{ environment: "", ttl: "1h" }, "-e, --environment is required"],
    ] as const) {
      exitSpy.mockClear();
      errorSpy.mockClear();
      try {
        await validateRunOptions(options);
      } catch {
        // process.exit throws in the test.
      }
      expect(exitSpy).toHaveBeenCalledWith(1);
      const output = errorSpy.mock.calls.map((call: unknown[]) => String(call[0])).join(" ");
      expect(output).toContain(message);
    }
  });
});
