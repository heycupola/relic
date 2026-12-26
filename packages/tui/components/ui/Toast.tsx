/** @jsxImportSource @opentui/react */
import { useTerminalDimensions } from "@opentui/react";
import { type DotState, useDots } from "../../hooks/useDots";
import { type TaskStatus, useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import type { Tone } from "../../theme/types";
import { DOT_BANG, DOT_CROSS } from "../../utils/dots";
import { wrapText } from "./DialogConfirm";
import { cells, clip } from "./segments";

const DOTS: Record<TaskStatus, DotState> = {
  idle: "off",
  pending: "off",
  running: "running",
  success: "done",
  error: "off",
};

const TONES: Record<TaskStatus, Tone> = {
  idle: "muted",
  pending: "warning",
  running: "accent",
  success: "success",
  error: "error",
};

const MAX_WIDTH = 56;
const MAX_LINES = 3;

/** "Saving 3 secrets..." is drawn with the dots, so the ones in the text go. */
export function toastText(message: string): string {
  return message.replace(/\s*(\.{3}|…)\s*$/, "");
}

/**
 * What the last action is doing or how it ended, over the top right corner of the page. It takes
 * no room in the layout, so nothing moves when it comes and goes.
 */
export function Toast() {
  const theme = useTheme();
  const { width } = useTerminalDimensions();
  const { task } = useTaskQueue();
  const dots = useDots(task.message, DOTS[task.status]);

  if (task.status === "idle" || !task.message) return null;

  const glyph = dots || (task.status === "error" ? DOT_CROSS : DOT_BANG);
  const tone = theme[TONES[task.status]];
  const room = Math.max(12, Math.min(MAX_WIDTH, width - 4) - 4 - cells(glyph) - 1);
  const wrapped = wrapText(toastText(task.message), room);
  const lines = wrapped.slice(0, MAX_LINES);
  if (wrapped.length > MAX_LINES) {
    lines[MAX_LINES - 1] = clip(`${lines[MAX_LINES - 1]} …`, room);
  }
  const textWidth = Math.max(...lines.map(cells));
  const boxWidth = textWidth + cells(glyph) + 1 + 4;

  return (
    <box
      position="absolute"
      top={1}
      left={Math.max(0, width - boxWidth - 2)}
      width={boxWidth}
      height={lines.length + 2}
      zIndex={200}
      border
      borderStyle="rounded"
      borderColor={task.status === "running" ? theme.border : tone}
      // The fill of a box reaches under its border, so a fill of its own would show as a band
      // outside the line. The page's color leaves only the line.
      backgroundColor={theme.background}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="column"
    >
      {lines.map((line, index) => (
        <text key={index} wrapMode="none">
          <span fg={tone}>{index === 0 ? glyph : " ".repeat(cells(glyph))}</span>
          <span fg={theme.text}> {line}</span>
        </text>
      ))}
    </box>
  );
}
