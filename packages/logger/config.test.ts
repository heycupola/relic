import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfigDir } from "./config";

describe("resolveConfigDir", () => {
  test("uses ~/.config on macOS and Linux", () => {
    expect(resolveConfigDir("relic", "linux", {}, "/home/dev")).toBe("/home/dev/.config/relic");
  });

  test("uses %APPDATA% on Windows and falls back to the Roaming folder", () => {
    expect(resolveConfigDir("relic", "win32", { APPDATA: "C:\\Roaming" }, "C:\\Users\\dev")).toBe(
      "C:\\Roaming\\relic",
    );
    expect(resolveConfigDir("relic", "win32", {}, "C:\\Users\\dev")).toBe(
      "C:\\Users\\dev\\AppData\\Roaming\\relic",
    );
  });
});

// Every case is a process of its own, with its own home and a server in place of the proxy.
describe("what a run sends", () => {
  let home: string;
  let file: string;
  let requests: number;
  let server: ReturnType<typeof Bun.serve>;

  // The order of `apps/cli/index.ts`: a command module makes a logger, then the first run.
  const RUN = `
    import { createLogger, flushTelemetry, initLogger, isFirstRun, saveTelemetryPreference,
      trackEvent } from ${JSON.stringify(join(import.meta.dir, "index.ts"))};
    createLogger("cli");
    await initLogger();
    if (isFirstRun()) saveTelemetryPreference(true);
    trackEvent("test_event");
    await flushTelemetry();
  `;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "relic-logger-"));
    file = join(home, ".config", "relic", "telemetry.json");
    requests = 0;
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        requests++;
        return Response.json({});
      },
    });
  });

  afterEach(async () => {
    await server.stop(true);
    await rm(home, { recursive: true, force: true });
  });

  async function run(where: "terminal" | "pipe", env: Record<string, string> = {}) {
    const child = Bun.spawn([process.execPath, "-e", RUN], {
      cwd: home,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        RELIC_POSTHOG_KEY: "test",
        RELIC_TELEMETRY_URL: `http://127.0.0.1:${server.port}`,
        ...env,
      },
      ...(where === "terminal"
        ? { terminal: { cols: 80, rows: 24 } }
        : { stdout: "ignore", stderr: "pipe" }),
    });
    expect(await child.exited).toBe(0);
    child.terminal?.close();
  }

  async function save(enabled: boolean) {
    await mkdir(join(home, ".config", "relic"), { recursive: true });
    await writeFile(file, JSON.stringify({ enabled }));
  }

  test("nothing and no preference without a terminal, then the first run in one", async () => {
    await run("pipe");
    expect(requests).toBe(0);
    expect(existsSync(file)).toBe(false);

    await run("terminal");
    expect(requests).toBeGreaterThan(0);
    expect(await Bun.file(file).json()).toEqual({ enabled: true });
  });

  test("no first run in CI, where nobody reads the notice", async () => {
    await run("terminal", { CI: "true" });
    expect(requests).toBe(0);
    expect(existsSync(file)).toBe(false);
  });

  test("events without a terminal once the preference is on", async () => {
    await save(true);
    await run("pipe");
    expect(requests).toBeGreaterThan(0);
  });

  test("nothing when the preference or RELIC_TELEMETRY is off", async () => {
    await save(false);
    await run("terminal");
    await run("pipe");
    await save(true);
    await run("terminal", { RELIC_TELEMETRY: "false" });
    await run("pipe", { RELIC_TELEMETRY: "false" });
    expect(requests).toBe(0);
  });
});
