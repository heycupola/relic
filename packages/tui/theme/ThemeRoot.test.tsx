/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliRenderEvents, parseColor } from "@opentui/core";
import { testRender } from "@opentui/react/test-utils";
import { act, type ComponentProps } from "react";
import { Dialog, dialogLayout } from "../components/ui/Dialog";
import { Shell } from "../components/ui/Shell";
import { type ThemeControls, ThemeProvider, useTheme, useThemeControls } from "./context";
import { readThemePreferences } from "./preferences";
import { relic } from "./relic";
import { systemTheme, type TerminalPalette } from "./system";
import { ThemeRoot } from "./ThemeRoot";
import { github } from "./themes/github";
import { nord } from "./themes/nord";
import type { Theme } from "./types";

type Setup = Awaited<ReturnType<typeof testRender>>;

const LIGHT_TERMINAL: TerminalPalette = {
  palette: Array.from({ length: 16 }, () => null),
  defaultForeground: "#222222",
  defaultBackground: "#ffffff",
};

let directory: string;
let setup: Setup | null = null;
let theme: Theme;
let controls: ThemeControls;

function Probe() {
  theme = useTheme();
  controls = useThemeControls();
  return <text>page</text>;
}

async function renderRoot(props: Partial<ComponentProps<typeof ThemeRoot>> = {}) {
  let rendered!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    rendered = await testRender(
      <ThemeRoot
        theme="relic"
        modePreference="auto"
        terminalMode="dark"
        directory={directory}
        {...props}
      >
        <Probe />
      </ThemeRoot>,
      { width: 60, height: 20 },
    );
  });
  setup = rendered;
  return rendered;
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "relic-theme-root-"));
});

afterEach(() => {
  act(() => setup?.renderer.destroy());
  setup = null;
  rmSync(directory, { recursive: true, force: true });
});

test("a preview changes the colors and saves nothing", async () => {
  await renderRoot({ theme: "github" });
  expect(theme).toBe(github.dark);

  act(() => controls.preview("nord"));
  expect(theme).toBe(nord.dark);
  expect(controls.current).toBe("github");
  expect(readThemePreferences(directory).theme).toBe("relic");

  act(() => controls.preview(null));
  expect(theme).toBe(github.dark);
});

test("a choice ends the preview and is saved", async () => {
  await renderRoot();
  act(() => controls.preview("github"));
  act(() => controls.choose("nord"));
  expect(theme).toBe(nord.dark);
  expect(controls.current).toBe("nord");
  expect(readThemePreferences(directory)).toEqual({ theme: "nord", mode: "auto" });
});

test("auto follows the terminal, and a fixed mode does not", async () => {
  const auto = await renderRoot();
  act(() => void auto.renderer.emit(CliRenderEvents.THEME_MODE, "light"));
  expect(theme).toBe(relic.light);
  expect(controls.mode).toBe("light");
  act(() => auto.renderer.destroy());

  const fixed = await renderRoot({ modePreference: "dark" });
  act(() => void fixed.renderer.emit(CliRenderEvents.THEME_MODE, "light"));
  expect(theme).toBe(relic.dark);
});

test("system asks for the palette when it is first shown", async () => {
  const { renderer } = await renderRoot();
  let asked = 0;
  renderer.getPalette = async () => {
    asked++;
    return LIGHT_TERMINAL as never;
  };
  await act(async () => controls.preview("nord"));
  expect(asked).toBe(0);
  await act(async () => controls.preview("system"));
  expect(asked).toBe(1);
  expect(theme).toEqual(systemTheme(LIGHT_TERMINAL)!);
});

test("a dialog of the system theme shades the page in the terminal's own colors", async () => {
  const system = systemTheme(LIGHT_TERMINAL)!;
  let rendered!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    rendered = await testRender(
      <ThemeProvider theme={system}>
        <Shell breadcrumb={["api"]}>
          <text fg={system.text}>page</text>
        </Shell>
        <Dialog
          title="Theme"
          layout={dialogLayout({ width: 60, height: 20 }, { rows: 3, width: 30 })}
        >
          <text fg={system.text}>inside</text>
        </Dialog>
      </ThemeProvider>,
      { width: 60, height: 20 },
    );
  });
  setup = rendered;
  await rendered.renderOnce();
  const spans = rendered.captureSpans().lines.flatMap((line) => line.spans);
  const find = (text: string) => spans.find((span) => span.text.includes(text))!;

  expect(find("inside").bg.toInts()).toEqual(parseColor(system.panel).toInts());
  expect(find("inside").fg.toInts()).toEqual(parseColor(system.text).toInts());
  // The page is a light gray, not the black that a black shade gives on a transparent page.
  const [shade] = find("page").bg.toInts();
  expect(shade).toBeGreaterThan(150);
  expect(shade).toBeLessThan(230);
});
