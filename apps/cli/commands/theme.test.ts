import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { THEME_OPTIONS } from "@repo/tui/theme/registry";
import { capturePrinter } from "../lib/ui.capture";
import { renderThemes } from "./theme";

test("the listing shows what is in use and every theme", () => {
  const { lines, to } = capturePrinter();
  renderThemes({ theme: "nord", mode: "auto" }, to);

  expect(lines.slice(0, 5)).toEqual([
    "Theme  nord",
    "Mode   auto",
    "",
    "ID          NAME",
    "relic       Relic",
  ]);
  expect(lines).toHaveLength(4 + THEME_OPTIONS.length + 2);
  expect(lines.at(-1)).toBe("Choose one with relic theme <id>");
});

// The choice lives in the home directory, so the command runs in a process with one of its own.
describe("relic theme", () => {
  const entry = join(import.meta.dir, "..", "index.ts");
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "relic-theme-"));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function theme(...args: string[]) {
    const child = Bun.spawn([process.execPath, entry, "theme", ...args], {
      cwd: home,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        APPDATA: home,
        NO_COLOR: "1",
        RELIC_TELEMETRY: "false",
      },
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

  test("starts with the defaults, and --json prints nothing but JSON", async () => {
    const { stdout, exitCode } = await theme("--json");
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ theme: "relic", mode: "auto", themes: THEME_OPTIONS });
  });

  test("chooses a theme and a mode, each without losing the other", async () => {
    const chosen = await theme("nord");
    expect(chosen.exitCode).toBe(0);
    expect(chosen.stdout).toMatch(/^\S Theme is Nord\n$/);

    const mode = await theme("--mode", "light");
    expect(mode.stdout).toMatch(/^\S Mode is light\n$/);
    expect((await theme()).stdout).toStartWith("Theme  nord\nMode   light\n");

    const both = await theme("gruvbox", "--mode", "dark", "--json");
    expect(JSON.parse(both.stdout)).toEqual({
      theme: "gruvbox",
      mode: "dark",
      themes: THEME_OPTIONS,
    });
    const file = await readFile(
      join(home, process.platform === "win32" ? "relic" : ".config/relic", "tui.json"),
      "utf-8",
    );
    expect(JSON.parse(file)).toEqual({ theme: "gruvbox", mode: "dark" });
  });

  test("names the valid ids for an unknown one and changes nothing", async () => {
    const unknown = 'Unknown theme "solarized". Choose one of: relic, system, ';
    const result = await theme("solarized", "--mode", "light", "--json");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain("Unknown theme");
    expect(JSON.parse(result.stdout)).toEqual({
      error: { code: "invalid_option", message: expect.stringContaining(unknown) },
    });
    const person = await theme("solarized");
    expect(person.exitCode).toBe(1);
    expect(person.stdout).toBe("");
    expect(person.stderr).toContain(unknown);
    expect(JSON.parse((await theme("--json")).stdout)).toMatchObject({
      theme: "relic",
      mode: "auto",
    });
  });

  test("reports a choice that cannot be saved, as JSON with --json", async () => {
    // A file where the folder of the preferences belongs.
    await writeFile(join(home, process.platform === "win32" ? "relic" : ".config"), "");

    const json = await theme("nord", "--json");
    expect(json.exitCode).toBe(1);
    const { error } = JSON.parse(json.stdout);
    expect(error).toEqual({ code: "failed", message: expect.any(String) });
    expect(json.stderr).not.toContain(error.message);

    const person = await theme("nord");
    expect(person.exitCode).toBe(1);
    expect(person.stdout).toBe("");
    expect(person.stderr).toContain(error.message);
  });

  test("refuses an unknown mode", async () => {
    const result = await theme("--mode", "dim");
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("auto, dark, light");
  });
});
