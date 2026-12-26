/** @jsxImportSource @opentui/react */
import { useTheme } from "../../theme/context";
import type { DialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { cells, printable } from "../ui/segments";

/** One answer to a question: the key and what it does. */
export interface QuestionKey {
  key: string;
  label: string;
  /** The step cannot be taken back, so its key is drawn in the error color. */
  destructive?: boolean;
}

const GAP = 3;

/**
 * The layout of a dialog while it asks a question in place of its list. The question has no row
 * of hints, so those rows go to the body and the panel keeps its size.
 */
export function questionLayout(layout: DialogLayout): DialogLayout {
  return { ...layout, rows: layout.rows + 2 };
}

/** The answers in as many lines as they need at `width` cells. */
function keyLines(keys: readonly QuestionKey[], width: number): QuestionKey[][] {
  const lines: QuestionKey[][] = [];
  let room = 0;
  for (const item of keys) {
    const size = cells(item.key) + 1 + cells(item.label);
    const line = lines[lines.length - 1];
    if (line && size + GAP <= room) {
      line.push(item);
      room -= size + GAP;
    } else {
      lines.push([item]);
      room = width - size;
    }
  }
  return lines;
}

/** The line of answers under a question, as `DialogConfirm` draws it. */
export function QuestionKeys({ keys, width }: { keys: readonly QuestionKey[]; width: number }) {
  const theme = useTheme();
  return (
    <>
      {keyLines(keys, width).map((line) => (
        <text key={line[0]?.key} wrapMode="none">
          {line.map((item, index) => (
            <span key={item.key}>
              {index > 0 && " ".repeat(GAP)}
              <span fg={item.destructive ? theme.error : theme.text}>{printable(item.key)}</span>
              <span fg={theme.muted}> {printable(item.label)}</span>
            </span>
          ))}
        </text>
      ))}
    </>
  );
}

/**
 * What a dialog shows in place of its content while it asks before a step: what the step does,
 * and the keys that answer. The dialog's title is the question. In a dialog too short for all of
 * it the keys stay, the gap goes first, and what the step does is said whole or not at all.
 */
export function Question({
  message,
  keys,
  width,
  rows,
}: {
  message?: string;
  keys: readonly QuestionKey[];
  width: number;
  /** Rows of the dialog's body. */
  rows: number;
}) {
  const theme = useTheme();
  const room = rows - keyLines(keys, width).length;
  const wrapped = message ? wrapText(message, width) : [];
  const lines = wrapped.length <= room ? wrapped : [];
  return (
    <>
      {lines.map((line, index) => (
        <text key={index} fg={theme.muted} wrapMode="none">
          {line}
        </text>
      ))}
      {lines.length > 0 && lines.length < room && <box height={1} />}
      <QuestionKeys keys={keys} width={width} />
    </>
  );
}
