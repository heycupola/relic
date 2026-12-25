/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useEffect, useRef } from "react";
import { useCursorBlink } from "../../hooks/useCursorBlink";
import { useSingleLineInput } from "../../hooks/useInput";
import { usePaste } from "../../hooks/usePaste";
import { useTheme } from "../../theme/context";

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

const EDGE = 3;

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
  useEffect(() => {
    onChangeRef.current?.(input.value);
  }, [input.value]);

  usePaste((text) => {
    if (!focused) return;
    // A name keeps the spaces typing allows; line breaks and tabs are dropped.
    const clean = masked ? text.replace(/[\r\n]/g, "") : text.replace(/[\r\n\t]/g, "");
    input.handlePaste(clean.slice(0, maxLength));
  });

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "escape") {
      onCancel?.();
      return;
    }
    if (key.name === "return") {
      if (submitted.current || !onSubmit) return;
      const value = masked ? input.value : input.value.trim();
      if (!value && !allowEmpty) return;
      submitted.current = !resubmit;
      onSubmit(value);
      return;
    }
    input.handleKey(key);
  });

  const shown = masked && !reveal ? "•".repeat(input.value.length) : input.value;
  const room = Math.max(1, width - 2 - (prefix ? prefix.length + 1 : 0) - 1);
  let start = 0;
  if (shown.length > room && input.cursor > room - EDGE) {
    start = Math.min(input.cursor - room + EDGE, shown.length - room);
  }
  const text = shown.slice(start, start + room);
  const cursor = input.cursor - start;
  const showCursor = focused && cursorOn;
  const empty = input.value.length === 0;

  return (
    <box width={width} height={1} paddingLeft={1} paddingRight={1} backgroundColor={theme.element}>
      <text wrapMode="none">
        {prefix && <span fg={theme.muted}>{`${prefix} `}</span>}
        <span fg={theme.text}>{text.slice(0, cursor)}</span>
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
        <span fg={theme.text}>{text.slice(cursor + 1)}</span>
        {empty && placeholder && <span fg={theme.dim}>{placeholder}</span>}
      </text>
    </box>
  );
}
