import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contrast } from "./color";
import { readThemePreferences, saveThemePreferences } from "./preferences";
import { DEFAULT_THEME_ID, resolveTheme, THEMES } from "./registry";
import { relic } from "./relic";
import { readTerminalLook, readTerminalPalette } from "./startup";
import { systemTheme, type TerminalPalette } from "./system";
import type { Theme, ThemeMode } from "./types";

const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const MODES: ThemeMode[] = ["dark", "light"];
const INKS = ["accent", "success", "warning", "error", "info"] as const;

/** Pairs of a theme that miss their ratio, as "theme mode ink on surface ratio". */
function misses(name: string, theme: Theme, background: string, text: number, muted: number) {
  const surfaces = { background, panel: theme.panel, element: theme.element };
  const missed: string[] = [];
  const check = (ink: keyof Omit<Theme, "syntax">, on: string, surface: string, least: number) => {
    const ratio = contrast(theme[ink], surface);
    if (ratio < least) missed.push(`${name} ${ink} on ${on} ${ratio.toFixed(2)}`);
  };
  for (const [on, surface] of Object.entries(surfaces)) {
    check("text", on, surface, text);
    check("muted", on, surface, muted);
    if (on !== "element") for (const ink of INKS) check(ink, on, surface, 3);
  }
  check("selectionText", "selection", theme.selection, 4.5);
  check("dim", "background", background, 1.8);
  return missed;
}

describe("the registry", () => {
  test("lists relic, then system, then the rest by label, each once", () => {
    const ids = THEMES.map((theme) => theme.id);
    expect(ids.slice(0, 2)).toEqual([DEFAULT_THEME_ID, "system"]);
    expect(new Set(ids).size).toBe(ids.length);
    const labels = THEMES.slice(2).map((theme) => theme.label);
    expect(labels).toEqual(labels.toSorted((a, b) => a.localeCompare(b)));
  });

  test("gives relic for an unknown id", () => {
    expect(resolveTheme("gone", "light")).toBe(relic.light);
    expect(resolveTheme("nord", "light")).not.toBe(relic.light);
  });

  for (const family of THEMES) {
    for (const mode of MODES) {
      test(`${family.id} ${mode} has every color, and they can be read`, () => {
        const theme = family[mode];
        const { syntax, background, ...rest } = theme;
        expect(Object.keys(theme).toSorted()).toEqual(Object.keys(relic.dark).toSorted());
        expect(Object.keys(syntax).toSorted()).toEqual(Object.keys(relic.dark.syntax).toSorted());
        if (background !== "transparent") expect(background).toMatch(COLOR);
        for (const color of [...Object.values(rest), ...Object.values(syntax)]) {
          expect(color).toMatch(COLOR);
        }

        const extreme = mode === "dark" ? "#000000" : "#ffffff";
        const page = background === "transparent" ? extreme : background;
        expect(misses(`${family.id} ${mode}`, theme, page, 7, 4.5)).toEqual([]);
      });
    }
  }
});

const DRACULA: TerminalPalette = {
  // Normal, then bright.
  palette: `#21222c #ff5555 #50fa7b #f1fa8c #bd93f9 #ff79c6 #8be9fd #f8f8f2
     #6272a4 #ff6e6e #69ff94 #ffffa5 #d6acff #ff92df #a4ffff #ffffff`.split(/\s+/),
  defaultForeground: "#f8f8f2",
  defaultBackground: "#282a36",
};

/** A terminal where every color is the same. */
function flat(color: string): TerminalPalette {
  return {
    palette: Array.from({ length: 16 }, () => color),
    defaultForeground: color,
    defaultBackground: color,
  };
}

describe("the system theme", () => {
  test("takes the colors of the terminal", () => {
    const theme = resolveTheme("system", "dark", DRACULA);
    expect(theme).toMatchObject({
      background: "transparent",
      text: "#f8f8f2",
      accent: "#ff79c6",
      success: "#50fa7b",
      warning: "#f1fa8c",
      error: "#ff5555",
      info: "#bd93f9",
      selectionText: "#000000",
    });
  });

  test("is relic when the terminal does not report its colors", () => {
    const silent = { ...DRACULA, defaultBackground: null };
    expect(resolveTheme("system", "dark")).toBe(relic.dark);
    expect(resolveTheme("system", "light", null)).toBe(relic.light);
    expect(resolveTheme("system", "light", silent)).toBe(relic.light);
  });

  test("fills in the ANSI colors a terminal leaves out", () => {
    const theme = systemTheme({ ...DRACULA, palette: Array.from({ length: 16 }, () => null) })!;
    expect(theme.error).toBe(relic.dark.error);
    expect(misses("bare", theme, DRACULA.defaultBackground!, 4.5, 4.5)).toEqual([]);
  });

  test("stays readable whatever the colors are", () => {
    const palettes = ["#000000", "#ffffff", "#767676", "#808080", "#fdf6e3", "#0000ff"].map(flat);
    palettes.push({ ...DRACULA, defaultForeground: "#3a3c48" });
    palettes.push({ ...DRACULA, defaultBackground: "#ffffff", defaultForeground: "#dddddd" });
    palettes.push({ ...DRACULA, defaultBackground: "#777777", defaultForeground: "#ffffff" });
    for (const palette of palettes) {
      const background = palette.defaultBackground!;
      expect(misses(background, systemTheme(palette)!, background, 4.5, 4.5)).toEqual([]);
    }
  });
});

describe("the preferences", () => {
  let directory: string;
  const file = () => join(directory, "tui.json");

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "relic-theme-"));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  test("come back as they were saved, in a directory that is made for them", () => {
    const nested = join(directory, "a", "b");
    saveThemePreferences({ theme: "nord", mode: "light" }, nested);
    expect(readThemePreferences(nested)).toEqual({ theme: "nord", mode: "light" });
    // The rest is kept, and no temporary file stays behind.
    saveThemePreferences({ theme: "github" }, nested);
    expect(readThemePreferences(nested)).toEqual({ theme: "github", mode: "light" });
    expect(readdirSync(nested)).toEqual(["tui.json"]);
    expect(JSON.parse(readFileSync(join(nested, "tui.json"), "utf-8"))).toEqual({
      theme: "github",
      mode: "light",
    });
  });

  test("are the defaults without a file or with a malformed one", () => {
    const defaults = { theme: "relic", mode: "auto" } as const;
    expect(readThemePreferences(directory)).toEqual(defaults);
    for (const content of ["", "{", "null", "[]", "3", '{"theme":7,"mode":{}}']) {
      writeFileSync(file(), content);
      expect(readThemePreferences(directory)).toEqual(defaults);
    }
  });

  test("keep a known mode beside an unknown theme", () => {
    writeFileSync(file(), '{"theme":"gone","mode":"light"}');
    expect(readThemePreferences(directory)).toEqual({ theme: "relic", mode: "light" });
  });
});

describe("the look of the terminal at startup", () => {
  const answers = {
    waitForThemeMode: async () => "light" as const,
    getPalette: async () => DRACULA as never,
    clearPaletteCache: () => {},
  };
  const silent = {
    waitForThemeMode: () => new Promise<never>(() => {}),
    getPalette: () => new Promise<never>(() => {}),
    clearPaletteCache: () => {},
  };

  test("asks only for what the first frame needs", async () => {
    expect(await readTerminalLook(answers, { theme: "relic", mode: "auto" })).toEqual({
      mode: "light",
      palette: null,
    });
    expect(await readTerminalLook(answers, { theme: "system", mode: "dark" })).toEqual({
      mode: "dark",
      palette: DRACULA,
    });
  });

  test("asks a terminal again that did not say its colors in the first try", async () => {
    const asked: unknown[] = [];
    let kept = true;
    const palette = await readTerminalPalette({
      getPalette: async (options) => {
        asked.push(options?.timeout);
        return { ...DRACULA, ...(kept && { defaultBackground: null }) } as never;
      },
      clearPaletteCache: () => {
        kept = false;
      },
    });
    expect(palette).toEqual(DRACULA);
    expect(asked).toEqual([100, undefined]);
  });

  test("does not wait for a terminal that says nothing", async () => {
    const start = performance.now();
    const look = await readTerminalLook(silent, { theme: "system", mode: "auto" }, 30);
    expect(look).toEqual({ mode: "dark", palette: null });
    expect(performance.now() - start).toBeLessThan(200);
  });
});
