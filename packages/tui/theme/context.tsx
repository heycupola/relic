/** @jsxImportSource @opentui/react */
import { createContext, type ReactNode, useContext } from "react";
import { relic } from "./relic";
import type { Theme, ThemeMode, Tone } from "./types";

const ThemeContext = createContext<Theme>(relic.dark);

/** The colors to draw with. Without a provider it is Relic's dark look. */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function ThemeProvider({ theme, children }: { theme: Theme; children: ReactNode }) {
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function toneColor(theme: Theme, tone: Tone = "text"): string {
  return theme[tone];
}

/** What a screen needs to list the themes and change the one in use. */
export interface ThemeControls {
  /** Every theme that can be chosen, in the order they are listed. */
  themes: readonly { id: string; label: string }[];
  /** The id of the chosen theme. */
  current: string;
  /** Whether the terminal is dark or light. A theme has a look for each. */
  mode: ThemeMode;
  /** Shows a theme without choosing it. Null goes back to the chosen one. */
  preview: (id: string | null) => void;
  /** Chooses a theme, ends a preview and remembers the choice for the next start. */
  choose: (id: string) => void;
}

const ThemeControlsContext = createContext<ThemeControls>({
  themes: [{ id: relic.id, label: relic.label }],
  current: relic.id,
  mode: "dark",
  preview: () => {},
  choose: () => {},
});

export const ThemeControlsProvider = ThemeControlsContext.Provider;

export function useThemeControls(): ThemeControls {
  return useContext(ThemeControlsContext);
}
