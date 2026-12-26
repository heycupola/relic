/** @jsxImportSource @opentui/react */
import { useTheme } from "../../theme/context";
import { cells, printable } from "./segments";

/** A key and what it does, as the footer and a dialog list them. */
export interface Hint {
  key: string;
  label: string;
  disabled?: boolean;
}

const GAP = 3;

function hintWidth(hint: Hint): number {
  return cells(hint.key) + 1 + cells(hint.label);
}

/** The hints that fit in `room` cells, in order. `pinned` hints are kept before any other is. */
export function fitHints(
  hints: readonly Hint[],
  room: number,
  pinned: readonly Hint[] = [],
): Hint[] {
  let left = room - pinned.reduce((sum, hint) => sum + hintWidth(hint) + GAP, 0);
  const kept: Hint[] = [];
  for (const hint of hints) {
    const size = hintWidth(hint) + (kept.length > 0 ? GAP : 0);
    if (size > left) break;
    kept.push(hint);
    left -= size;
  }
  return [...kept, ...pinned];
}

/** One line of key hints: the key in the text color, what it does in the muted one. */
export function Hints({ hints }: { hints: readonly Hint[] }) {
  const theme = useTheme();
  return (
    <text wrapMode="none">
      {hints.map((hint, index) => (
        <span key={`${hint.key}:${hint.label}`}>
          {index > 0 && " ".repeat(GAP)}
          <span fg={hint.disabled ? theme.dim : theme.text}>{printable(hint.key)}</span>
          <span fg={hint.disabled ? theme.dim : theme.muted}> {printable(hint.label)}</span>
        </span>
      ))}
    </text>
  );
}
