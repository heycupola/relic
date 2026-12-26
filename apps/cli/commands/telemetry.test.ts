import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The preference lives in the home directory, so the command runs in a process with one of its own.
describe("relic telemetry", () => {
  const entry = join(import.meta.dir, "..", "index.ts");
  let home: string;

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "relic-telemetry-"));
  });

  afterAll(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function telemetry(action: string): Promise<string[]> {
    const child = Bun.spawn([process.execPath, entry, "telemetry", action], {
      cwd: home,
      env: { PATH: process.env.PATH ?? "", HOME: home, NO_COLOR: "1", RELIC_TELEMETRY: "false" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    expect(exitCode).toBe(0);
    return stdout.trimEnd().split("\n");
  }

  test("says the new state after a change, and what is sent with the status", async () => {
    expect(await telemetry("disable")).toEqual(["✔ Telemetry is off"]);

    const off = await telemetry("status");
    expect(off).toHaveLength(3);
    expect(off[0]).toBe("ℹ Telemetry is off");
    expect(off[1]).toStartWith("  Relic collects anonymous usage data to improve the product. ");
    expect(off[1]).toContain("No secrets, secret names, project names or IDs");
    expect(off[2]).toBe("  Turn it on with `relic telemetry enable`");

    expect(await telemetry("enable")).toEqual(["✔ Telemetry is on"]);

    const on = await telemetry("status");
    expect(on[0]).toBe("ℹ Telemetry is on");
    expect(on[1]).toBe(off[1]);
    expect(on[2]).toBe("  Turn it off with `relic telemetry disable`");
  });
});
