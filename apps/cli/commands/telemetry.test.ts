import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The preference lives in the home directory, so the command runs in a process with one of its own.
describe("relic telemetry", () => {
  const entry = join(import.meta.dir, "..", "index.ts");
  let home: string;
  let file: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "relic-telemetry-"));
    file = join(home, ".config", "relic", "telemetry.json");
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  const env = () => ({
    PATH: process.env.PATH ?? "",
    HOME: home,
    NO_COLOR: "1",
    RELIC_TELEMETRY: "false",
  });

  async function relic(...args: string[]) {
    const child = Bun.spawn([process.execPath, entry, ...args], {
      cwd: home,
      env: env(),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  async function relicInTerminal(...args: string[]): Promise<string> {
    let output = "";
    const decoder = new TextDecoder();
    const child = Bun.spawn([process.execPath, entry, ...args], {
      cwd: home,
      env: env(),
      terminal: {
        cols: 120,
        rows: 40,
        data: (_terminal, data) => {
          output += decoder.decode(data, { stream: true });
        },
      },
    });
    expect(await child.exited).toBe(0);
    child.terminal?.close();
    return output;
  }

  async function telemetry(action: string): Promise<string[]> {
    const { stdout, exitCode } = await relic("telemetry", action);
    expect(exitCode).toBe(0);
    return stdout.trimEnd().split("\n");
  }

  async function saveAs(content: string) {
    await mkdir(join(home, ".config", "relic"), { recursive: true });
    await writeFile(file, content);
  }

  const saved = async () => JSON.parse(await readFile(file, "utf-8"));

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

  test("prints one JSON document with the setting", async () => {
    for (const [action, enabled] of [
      ["enable", true],
      ["status", true],
      ["disable", false],
      ["status", false],
    ] as const) {
      const result = await relic("telemetry", action, "--json");
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ enabled });
      expect(result.stderr).toBe("");
      expect(await saved()).toEqual({ enabled, version: 2 });
    }
  });

  test("fails when the setting cannot be saved", async () => {
    await mkdir(file, { recursive: true });

    const json = await relic("telemetry", "disable", "--json");
    expect(json.exitCode).toBe(1);
    expect(JSON.parse(json.stdout)).toEqual({
      error: { code: "failed", message: "Couldn't save the telemetry setting." },
    });

    const text = await relic("telemetry", "disable");
    expect(text.exitCode).toBe(1);
    expect(text.stdout).toBe("");
    expect(text.stderr).toBe("✖ Couldn't save the telemetry setting.\n");
  });

  test("leaves the first run to the next run in a terminal", async () => {
    for (const args of [
      ["--version"],
      ["telemetry", "status"],
      ["telemetry", "status", "--json"],
    ]) {
      const piped = await relic(...args);
      expect(piped.exitCode).toBe(0);
      expect(piped.stderr).toBe("");
      expect(existsSync(file)).toBe(false);
    }
    expect((await telemetry("status"))[0]).toBe("ℹ Telemetry is off");

    expect(await relicInTerminal("--version")).toContain(
      "Run `relic telemetry disable` to opt out.",
    );
    expect(await saved()).toEqual({ enabled: true, version: 2 });
    expect(await relicInTerminal("--version")).not.toContain("opt out");
  }, 30_000);

  test("saves nothing for the status as JSON in a terminal", async () => {
    const output = await relicInTerminal("telemetry", "status", "--json");
    expect(JSON.parse(output)).toEqual({ enabled: false });
    expect(existsSync(file)).toBe(false);
  });

  test("keeps a saved choice in a terminal", async () => {
    for (const choice of [
      { enabled: false },
      { enabled: false, version: 2 },
      { enabled: true, version: 2 },
    ]) {
      await saveAs(JSON.stringify(choice));
      const output = await relicInTerminal("--version");
      expect(output).not.toContain("opt out");
      expect(output).not.toContain("Telemetry is off");
      expect(await saved()).toEqual(choice);
    }
  }, 30_000);

  test("reports off when an earlier version had saved on, until it is enabled", async () => {
    await saveAs('{"enabled":true}');
    expect((await telemetry("status"))[0]).toBe("ℹ Telemetry is off");
    const json = await relic("telemetry", "status", "--json");
    expect(JSON.parse(json.stdout)).toEqual({ enabled: false });
    expect(json.stderr).toBe("");
    expect(await saved()).toEqual({ enabled: true });

    expect(await telemetry("enable")).toEqual(["✔ Telemetry is on"]);
    expect((await telemetry("status"))[0]).toBe("ℹ Telemetry is on");
    expect(await saved()).toEqual({ enabled: true, version: 2 });
  }, 30_000);

  test("says once in a terminal that the setting of an earlier version is off", async () => {
    await saveAs('{"enabled":true}');
    const json = await relicInTerminal("telemetry", "status", "--json");
    expect(JSON.parse(json)).toEqual({ enabled: false });
    expect(await saved()).toEqual({ enabled: true });

    const output = await relicInTerminal("--version");
    expect(output).toContain(
      "Telemetry is off. An earlier version could turn it on before its notice was shown, so that setting is no longer used. Run `relic telemetry enable` to turn it on.\r\n\r\n",
    );
    expect(output).not.toContain("Get started");
    expect(await saved()).toEqual({ enabled: false, version: 2 });
    expect(await relicInTerminal("--version")).not.toContain("Telemetry is off");
  }, 30_000);

  test("leaves that notice out when the command itself sets the choice", async () => {
    for (const [action, enabled] of [
      ["enable", true],
      ["disable", false],
    ] as const) {
      await saveAs('{"enabled":true}');
      const output = await relicInTerminal("telemetry", action);
      expect(output).not.toContain("no longer used");
      expect(output).toContain(`Telemetry is ${enabled ? "on" : "off"}`);
      expect(await saved()).toEqual({ enabled, version: 2 });
      expect(await relicInTerminal("--version")).not.toContain("no longer used");
    }
  }, 30_000);
});
