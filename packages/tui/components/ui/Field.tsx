/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useEffect, useRef } from "react";
import { useCursorBlink } from "../../hooks/useCursorBlink";
import { characters, useSingleLineInput } from "../../hooks/useInput";
import { usePaste } from "../../hooks/usePaste";
import { useTheme } from "../../theme/context";
import { cells, clip, printable } from "./segments";

interface FieldProps {
  width: number;
  initialValue?: string;
  placeholder?: string;
  maxLength?: number;
  /** Takes the keys and shows the cursor. */
  focused?: boolean;
  /** Draws a dot for each character, unless `reveal` is set. */
  masked?: boolean;
  reveal?: boolean;
  /** Text in front of the value, such as the slash of a filter. */
  prefix?: string;
  /** Sends an empty value on enter too. */
  allowEmpty?: boolean;
  /**
   * Enter sends every time. Without it enter sends once, until the field has lost the focus and
   * has it again, so a form is not sent twice while it is being saved.
   */
  resubmit?: boolean;
  onChange?: (value: string) => void;
  onSubmit?: (value: string) => void;
  onCancel?: () => void;
}

/** Characters kept in view after the cursor. */
const EDGE = 3;

/** The part of a long value that is drawn: at most `room` cells, with the cursor in them. */
function visiblePart(all: string[], cursor: number, room: number) {
  const widths = all.map(cells);
  const ahead = Math.min(all.length, cursor + EDGE);
  let start = 0;
  let taken = 0;
  for (let index = 0; index < ahead; index += 1) taken += widths[index]!;
  while (start < cursor && taken > room) {
    taken -= widths[start]!;
    start += 1;
  }
  let end = start;
  let shown = 0;
  while (end < all.length && shown + widths[end]! <= room) {
    shown += widths[end]!;
    end += 1;
  }
  return { start, end };
}

/** One line of text to type into, on the field color. */
export function Field({
  width,
  initialValue = "",
  placeholder,
  maxLength = 64,
  focused = true,
  masked = false,
  reveal = false,
  prefix,
  allowEmpty = false,
  resubmit = false,
  onChange,
  onSubmit,
  onCancel,
}: FieldProps) {
  const theme = useTheme();
  const input = useSingleLineInput({ maxLength, initialValue });
  const cursorOn = useCursorBlink(focused);
  const submitted = useRef(false);

  useEffect(() => {
    if (focused) submitted.current = false;
  }, [focused]);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const { getValue } = input;
  useEffect(() => {
    onChangeRef.current?.(getValue());
  }, [getValue]);

  // The owner hears of a change at once. Told after a render, it would answer the next key of
  // the same chunk with the value from before.
  const change = (edit: () => void) => {
    const before = getValue();
    edit();
    const after = getValue();
    if (after !== before) onChangeRef.current?.(after);
  };

  // A field that can be submitted again takes one enter until its owner has answered with a
  // render: busy, a refusal, or closing. Two enters in one chunk would submit twice otherwise.
  const sent = useRef(false);
  useEffect(() => {
    sent.current = false;
  });

  usePaste((text) => {
    if (focused) change(() => input.handlePaste(text));
  });

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "escape") {
      onCancel?.();
      return;
    }
    if (key.name === "return") {
      if (submitted.current || sent.current || !onSubmit) return;
      const value = masked ? getValue() : getValue().trim();
      if (!value && !allowEmpty) return;
      submitted.current = !resubmit;
      sent.current = true;
      onSubmit(value);
      return;
    }
    change(() => input.handleKey(key));
  });

  // The value is split at the cursor first, because what is drawn can be shorter than the value.
  const draw = (text: string) => {
    const drawn = characters(printable(text));
    return masked && !reveal ? drawn.map(() => "•") : drawn;
  };
  const before = draw(input.value.slice(0, input.cursor));
  const all = [...before, ...draw(input.value.slice(input.cursor))];
  // One cell is kept for the cursor after the last character.
  const room = Math.max(1, width - 2 - (prefix ? cells(prefix) + 1 : 0) - 1);
  const { start, end } = visiblePart(all, before.length, room);
  const text = all.slice(start, end);
  const cursor = before.length - start;
  const showCursor = focused && cursorOn;
  const empty = input.value.length === 0;

  return (
    <box width={width} height={1} paddingLeft={1} paddingRight={1} backgroundColor={theme.element}>
      <text wrapMode="none">
        {prefix && <span fg={theme.muted}>{`${printable(prefix)} `}</span>}
        <span fg={theme.text}>{text.slice(0, cursor).join("")}</span>
        {showCursor ? (
          <span
            bg={theme.text}
            fg={theme.background === "transparent" ? theme.panel : theme.background}
          >
            {text[cursor] ?? " "}
          </span>
        ) : (
          <span fg={theme.text}>{text[cursor] ?? " "}</span>
        )}
        <span fg={theme.text}>{text.slice(cursor + 1).join("")}</span>
        {empty && placeholder && <span fg={theme.dim}>{clip(placeholder, room)}</span>}
      </text>
    </box>
  );
}
