/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useTheme } from "../../theme/context";
import { Dialog, useDialogLayout } from "./Dialog";
import { breakText, cells, printable } from "./segments";

/**
 * Breaks a sentence into lines of at most `width` cells, at spaces. A word that is longer than a
 * line, such as a link, is broken where the line is full. Every line is safe to draw.
 */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of printable(paragraph).split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (cells(next) > width && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
      if (cells(line) > width) {
        const parts = breakText(line, width);
        line = parts.pop() ?? "";
        lines.push(...parts);
      }
    }
    lines.push(line);
  }
  return lines;
}

interface DialogConfirmProps {
  /** The question, with the name of what it is about: `Delete "staging"?` */
  title: string;
  /** What happens, when the question alone does not say. */
  message?: string;
  /** What `y` does, for the hint: "delete", "archive", "log out". */
  action: string;
  /** The step cannot be taken back, so its hint is drawn in the error color. */
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** A question answered with `y` or `n`. Enter does nothing, so a held key cannot confirm. */
export function DialogConfirm({
  title,
  message,
  action,
  destructive = false,
  onConfirm,
  onClose,
}: DialogConfirmProps) {
  const theme = useTheme();
  const probe = useDialogLayout({ rows: 1 });
  const lines = message ? wrapText(message, probe.inner) : [];
  const layout = useDialogLayout({ rows: lines.length + (lines.length > 0 ? 2 : 1) });

  useKeyboard((key) => {
    if (key.ctrl || key.meta) return;
    if (key.name === "y") onConfirm();
    else if (key.name === "n" || key.name === "escape") onClose();
  });

  return (
    <Dialog title={title} layout={layout} hints={undefined}>
      {lines.map((line, index) => (
        <text key={index} fg={theme.muted} wrapMode="none">
          {line}
        </text>
      ))}
      {lines.length > 0 && <box height={1} />}
      <text wrapMode="none">
        <span fg={destructive ? theme.error : theme.text}>y</span>
        <span fg={theme.muted}> {action}</span>
        <span>{"   "}</span>
        <span fg={theme.text}>n</span>
        <span fg={theme.muted}> cancel</span>
      </text>
    </Dialog>
  );
}
