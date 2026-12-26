import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isOnboardingTelemetryEnabled,
  recordLoginForOnboarding,
  sanitizeStack,
  trackFirstSuccessfulRun,
} from "./telemetry";

describe("sanitizeStack", () => {
  test("reduces absolute paths to file basenames", () => {
    const stack = [
      "Error: boom",
      "    at run (/Users/alice/projects/relic/apps/cli/commands/run.ts:12:5)",
      "    at file:///home/bob/.bun/install/global/node_modules/relic/dist/cli.js:1:2",
      "    at C:\\Users\\carol\\relic\\cli.js:3:4",
    ].join("\n");

    const sanitized = sanitizeStack(stack)!;
    expect(sanitized).toContain("run (run.ts:12:5)");
    expect(sanitized).toContain("at cli.js:1:2");
    expect(sanitized).not.toContain("alice");
    expect(sanitized).not.toContain("bob");
    expect(sanitized).not.toContain("carol");
  });

  test("returns undefined without a stack", () => {
    expect(sanitizeStack(undefined)).toBeUndefined();
  });
});

describe("first-run onboarding telemetry", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "relic-onboarding-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function collectEvents() {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    return {
      events,
      track: (event: string, properties?: Record<string, unknown>) => {
        events.push({ event, properties });
      },
    };
  }

  test("sends only the elapsed time once after login", () => {
    const { events, track } = collectEvents();

    recordLoginForOnboarding({ configDir: dir, now: 1_000, enabled: true });
    expect(trackFirstSuccessfulRun({ configDir: dir, now: 4_500, enabled: true, track })).toBe(
      true,
    );

    expect(events).toEqual([
      { event: "cli_first_run_completed", properties: { duration_ms: 3_500 } },
    ]);
    expect(Object.keys(events[0]!.properties!)).toEqual(["duration_ms"]);

    expect(trackFirstSuccessfulRun({ configDir: dir, now: 9_000, enabled: true, track })).toBe(
      false,
    );
    expect(events).toHaveLength(1);
  });

  test("measures from the most recent login before the first run", () => {
    const { events, track } = collectEvents();

    recordLoginForOnboarding({ configDir: dir, now: 1_000, enabled: true });
    recordLoginForOnboarding({ configDir: dir, now: 2_000, enabled: true });
    trackFirstSuccessfulRun({ configDir: dir, now: 4_500, enabled: true, track });

    expect(events).toEqual([
      { event: "cli_first_run_completed", properties: { duration_ms: 2_500 } },
    ]);
  });

  test("does not send without a successful login", () => {
    const { events, track } = collectEvents();

    expect(trackFirstSuccessfulRun({ configDir: dir, now: 4_500, enabled: true, track })).toBe(
      false,
    );
    expect(events).toHaveLength(0);
  });

  test("does not record a login or send when telemetry is disabled at login", () => {
    const { events, track } = collectEvents();

    recordLoginForOnboarding({ configDir: dir, now: 1_000, enabled: false });
    expect(trackFirstSuccessfulRun({ configDir: dir, now: 4_500, enabled: true, track })).toBe(
      false,
    );
    expect(events).toHaveLength(0);
  });

  test("does not send a stale event if telemetry is disabled before the first run", () => {
    const { events, track } = collectEvents();

    recordLoginForOnboarding({ configDir: dir, now: 1_000, enabled: true });
    expect(trackFirstSuccessfulRun({ configDir: dir, now: 4_500, enabled: false, track })).toBe(
      true,
    );
    expect(events).toHaveLength(0);

    expect(trackFirstSuccessfulRun({ configDir: dir, now: 9_000, enabled: true, track })).toBe(
      false,
    );
    expect(events).toHaveLength(0);
  });

  test("respects the existing telemetry preference and environment gates", () => {
    expect(isOnboardingTelemetryEnabled({}, null)).toBe(false);
    expect(isOnboardingTelemetryEnabled({}, true)).toBe(true);
    expect(isOnboardingTelemetryEnabled({}, false)).toBe(false);
    expect(isOnboardingTelemetryEnabled({ RELIC_TELEMETRY: "false" }, true)).toBe(false);
    expect(isOnboardingTelemetryEnabled({ CI: "1" }, true)).toBe(false);
    expect(isOnboardingTelemetryEnabled({ DEV: "true" }, true)).toBe(false);
  });

  test("counts a saved preference that is on only when this format saved it", async () => {
    // The preference lives in the home directory, so it is read in a process with one of its own.
    const script = `
      import { isOnboardingTelemetryEnabled } from ${JSON.stringify(join(import.meta.dir, "telemetry.ts"))};
      process.stdout.write(String(isOnboardingTelemetryEnabled({})));
    `;
    await mkdir(join(dir, ".config", "relic"), { recursive: true });
    for (const [saved, enabled] of [
      [{ enabled: true }, "false"],
      [{ enabled: true, version: 2 }, "true"],
      [{ enabled: false, version: 2 }, "false"],
    ] as const) {
      await writeFile(join(dir, ".config", "relic", "telemetry.json"), JSON.stringify(saved));
      const child = Bun.spawn([process.execPath, "-e", script], {
        cwd: dir,
        env: { PATH: process.env.PATH ?? "", HOME: dir },
        stdout: "pipe",
      });
      expect(await new Response(child.stdout).text()).toBe(enabled);
      expect(await child.exited).toBe(0);
    }
  });
});
