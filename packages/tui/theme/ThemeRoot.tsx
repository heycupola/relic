/** @jsxImportSource @opentui/react */
import { CliRenderEvents } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { createLogger } from "@repo/logger";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { type ThemeControls, ThemeControlsProvider, ThemeProvider } from "./context";
import { type ModePreference, saveThemePreferences } from "./preferences";
import { resolveTheme, SYSTEM_THEME_ID, THEME_OPTIONS } from "./registry";
import { readTerminalPalette } from "./startup";
import type { TerminalPalette } from "./system";
import type { ThemeMode } from "./types";

const logger = createLogger("tui");

interface ThemeRootProps {
  /** The id of the saved theme. */
  theme: string;
  modePreference: ModePreference;
  /** What the terminal reported before the first frame. */
  terminalMode: ThemeMode;
  /** The terminal's colors, when the saved theme needs them. */
  palette?: TerminalPalette | null;
  /** Where the choice is saved. Relic's config directory when it is left out. */
  directory?: string;
  children: ReactNode;
}

/** Gives the app its colors, and changes them with the person's choice and with the terminal. */
export function ThemeRoot({
  theme: savedTheme,
  modePreference,
  terminalMode: startMode,
  palette: startPalette = null,
  directory,
  children,
}: ThemeRootProps) {
  const renderer = useRenderer();
  const [chosen, setChosen] = useState(savedTheme);
  const [previewed, setPreviewed] = useState<string | null>(null);
  const [terminalMode, setTerminalMode] = useState(startMode);
  const [palette, setPalette] = useState(startPalette);

  const shown = previewed ?? chosen;
  const mode = modePreference === "auto" ? terminalMode : modePreference;

  useEffect(() => {
    // The terminal may have answered between the timeout at startup and now.
    if (renderer.themeMode) setTerminalMode(renderer.themeMode);
    renderer.on(CliRenderEvents.THEME_MODE, setTerminalMode);
    return () => {
      renderer.off(CliRenderEvents.THEME_MODE, setTerminalMode);
    };
  }, [renderer]);

  const usesPalette = shown === SYSTEM_THEME_ID;
  useEffect(() => {
    if (!usesPalette) return;
    let cancelled = false;
    // The renderer keeps a full answer until the terminal changes its mode, so asking again is
    // free. The old colors stay until the new ones are here.
    readTerminalPalette(renderer)
      .then((colors) => {
        if (!cancelled) setPalette(colors);
      })
      .catch(() => {
        // A suspended renderer cannot ask. The colors stay as they are.
      });
    return () => {
      cancelled = true;
    };
  }, [renderer, usesPalette, terminalMode]);

  const choose = useCallback(
    (id: string) => {
      setChosen(id);
      setPreviewed(null);
      try {
        saveThemePreferences({ theme: id }, directory);
      } catch (error) {
        logger.error("Failed to save the theme:", error);
      }
    },
    [directory],
  );

  const theme = useMemo(() => resolveTheme(shown, mode, palette), [shown, mode, palette]);
  const controls = useMemo<ThemeControls>(
    () => ({ themes: THEME_OPTIONS, current: chosen, mode, preview: setPreviewed, choose }),
    [chosen, mode, choose],
  );

  return (
    <ThemeProvider theme={theme}>
      <ThemeControlsProvider value={controls}>{children}</ThemeControlsProvider>
    </ThemeProvider>
  );
}
