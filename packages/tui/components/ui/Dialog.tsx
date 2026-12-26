/** @jsxImportSource @opentui/react */
import { useTerminalDimensions } from "@opentui/react";
import type { ReactNode } from "react";
import { useTheme } from "../../theme/context";
import { fitHints, type Hint, Hints } from "./Hints";
import { cells, clip, printable } from "./segments";

/** Columns between the edge of a dialog and what is in it. */
export const DIALOG_PAD = 2;
export const DIALOG_WIDTH = 60;
export const DIALOG_WIDTH_LARGE = 84;

export interface DialogLayout {
  /** Outer width of the dialog. */
  width: number;
  /** Width of what is in it. */
  inner: number;
  /** Rows of the body. */
  rows: number;
  /** Rows above the dialog. */
  top: number;
}

/**
 * Rows a dialog leaves free at the top and at the bottom of the terminal. A short terminal
 * gives a tall dialog all but one row at each end. A tall one keeps up to three, so the page's
 * header and footer stay whole around the dialog instead of showing at its sides.
 */
function edgeRows(height: number): number {
  return Math.max(1, Math.min(3, Math.floor((height - 24) / 3)));
}

/**
 * Where a dialog goes and how much of what it asks for it gets. It hangs a quarter down the
 * terminal and moves up before its body is cut. Ask for the rows of the dialog at its largest,
 * so it keeps its size while it is open.
 */
export function dialogLayout(
  terminal: { width: number; height: number },
  want: { width?: number; rows: number; hints?: boolean },
): DialogLayout {
  // Padding, title and the row under it, plus the hints and the row over them.
  const chrome = 4 + (want.hints === false ? 0 : 2);
  const edge = edgeRows(terminal.height);
  const width = Math.max(24, Math.min(want.width ?? DIALOG_WIDTH, terminal.width - 4));
  const rows = Math.max(1, Math.min(want.rows, terminal.height - chrome - edge * 2));
  const top = Math.max(
    0,
    Math.min(Math.floor(terminal.height / 4), terminal.height - chrome - rows - edge),
  );
  return { width, inner: width - DIALOG_PAD * 2, rows, top };
}

export function useDialogLayout(want: { width?: number; rows: number; hints?: boolean }) {
  return dialogLayout(useTerminalDimensions(), want);
}

interface DialogProps {
  title: string;
  /** Text at the right of the title in place of "esc", such as a count. */
  aside?: string;
  layout: DialogLayout;
  hints?: Hint[];
  children: ReactNode;
}

/**
 * A panel over the page, which is dimmed behind it. One dialog is open at a time: a step that
 * follows replaces what is in it.
 */
export function Dialog({ title, aside = "esc", layout, hints, children }: DialogProps) {
  const theme = useTheme();
  const { width, height } = useTerminalDimensions();

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      zIndex={100}
      backgroundColor={theme.backdrop}
      alignItems="center"
      paddingTop={layout.top}
    >
      <box
        width={layout.width}
        flexDirection="column"
        backgroundColor={theme.panel}
        paddingTop={1}
        paddingBottom={1}
        paddingLeft={DIALOG_PAD}
        paddingRight={DIALOG_PAD}
      >
        <box height={1} flexDirection="row" justifyContent="space-between">
          <text fg={theme.text} wrapMode="none">
            <b>{clip(title, layout.inner - cells(aside) - 2)}</b>
          </text>
          <text fg={theme.muted} wrapMode="none">
            {printable(aside)}
          </text>
        </box>
        <box height={1} />
        <box height={layout.rows} flexDirection="column">
          {children}
        </box>
        {hints && (
          <>
            <box height={1} />
            <box height={1}>
              <Hints hints={fitHints(hints, layout.inner)} />
            </box>
          </>
        )}
      </box>
    </box>
  );
}
