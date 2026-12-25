/** The colors of one look of the terminal UI. Every component reads them through `useTheme`. */
export interface Theme {
  /** The page. `transparent` leaves the terminal's own background. */
  background: string;
  /** A raised surface: the sidebar, a dialog, a toast. */
  panel: string;
  /** A field, and the selected row of a list that does not have the focus. */
  element: string;
  /** The selected row of the list that has the focus, and the text on it. */
  selection: string;
  selectionText: string;
  text: string;
  /** Secondary text a person still has to read. */
  muted: string;
  /** Decoration only: separators, placeholders, masked values. */
  dim: string;
  /** The brand ink, for the few things that act. */
  accent: string;
  border: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  /** The shade over the page behind a dialog. */
  backdrop: string;
  /** The editor for `.env` and JSON. */
  syntax: {
    key: string;
    value: string;
    comment: string;
    number: string;
    keyword: string;
    punctuation: string;
  };
}

export type ThemeMode = "dark" | "light";

/** A theme as it is listed: one look for a dark terminal and one for a light terminal. */
export interface ThemeFamily {
  id: string;
  label: string;
  dark: Theme;
  light: Theme;
}

/** What a color is for. Components name the role, and the theme has the color. */
export type Tone = "text" | "muted" | "dim" | "accent" | "success" | "warning" | "error" | "info";
