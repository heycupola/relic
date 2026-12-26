import { useCallback, useRef, useState } from "react";
import type { Key } from "../types/keyboard";

function insertAt(
  str: string,
  pos: number,
  text: string,
  maxLength?: number,
): { value: string; cursor: number } {
  const before = str.slice(0, pos);
  const after = str.slice(pos);
  const newText = before + text + after;
  const limited = maxLength ? newText.slice(0, maxLength) : newText;
  return { value: limited, cursor: Math.min(pos + text.length, limited.length) };
}

function deleteAt(str: string, pos: number): { value: string; cursor: number } {
  if (pos === 0) return { value: str, cursor: 0 };
  return { value: str.slice(0, pos - 1) + str.slice(pos), cursor: pos - 1 };
}

function wordBoundaryBefore(str: string, pos: number): number {
  if (pos === 0) return 0;
  let p = pos - 1;
  while (p > 0 && /\s/.test(str[p] ?? "")) p--;
  while (p > 0 && !/\s/.test(str[p - 1] ?? "")) p--;
  return p;
}

function wordBoundaryAfter(str: string, pos: number): number {
  let p = pos;
  while (p < str.length && !/\s/.test(str[p] ?? "")) p++;
  while (p < str.length && /\s/.test(str[p] ?? "")) p++;
  return p;
}

interface SingleLineInputOptions {
  initialValue?: string;
  maxLength?: number;
  onSubmit?: (value: string) => void;
}

export function useSingleLineInput(options: SingleLineInputOptions = {}) {
  const { initialValue = "", maxLength = 1000, onSubmit } = options;
  const [state, setState] = useState({ value: initialValue, cursor: initialValue.length });
  // Keys can arrive faster than React renders. Each one starts from the result of the one
  // before it, not from the last render, so no character is lost.
  const stateRef = useRef(state);

  const apply = useCallback((next: { value: string; cursor: number }) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const setValue = useCallback(
    (value: string) => apply({ value, cursor: Math.min(stateRef.current.cursor, value.length) }),
    [apply],
  );

  const setCursor = useCallback(
    (cursor: number) => apply({ value: stateRef.current.value, cursor }),
    [apply],
  );

  const reset = useCallback(() => {
    apply({ value: initialValue, cursor: initialValue.length });
  }, [apply, initialValue]);

  const handlePaste = useCallback(
    (text: string) => {
      const current = stateRef.current;
      apply(insertAt(current.value, current.cursor, text, maxLength));
    },
    [apply, maxLength],
  );

  const handleKey = useCallback(
    (key: Key): boolean => {
      const { value, cursor } = stateRef.current;

      if (key.name === "return" && onSubmit) {
        onSubmit(value);
        return true;
      }

      if (key.name === "escape") return false;
      if (key.name === "a" && key.ctrl) {
        apply({ value, cursor: 0 });
        return true;
      }
      if (key.name === "e" && key.ctrl) {
        apply({ value, cursor: value.length });
        return true;
      }
      if (key.name === "left") {
        if (key.meta) apply({ value, cursor: 0 });
        else if (key.option) apply({ value, cursor: wordBoundaryBefore(value, cursor) });
        else apply({ value, cursor: Math.max(0, cursor - 1) });
        return true;
      }
      if (key.name === "right") {
        if (key.meta) apply({ value, cursor: value.length });
        else if (key.option) apply({ value, cursor: wordBoundaryAfter(value, cursor) });
        else apply({ value, cursor: Math.min(value.length, cursor + 1) });
        return true;
      }

      // Deletion
      if (key.name === "u" && key.ctrl) {
        apply({ value: "", cursor: 0 });
        return true;
      }
      if (key.name === "backspace") {
        if (key.meta || key.option) {
          const newPos = wordBoundaryBefore(value, cursor);
          apply({ value: value.slice(0, newPos) + value.slice(cursor), cursor: newPos });
        } else {
          apply(deleteAt(value, cursor));
        }
        return true;
      }
      if (key.sequence && !key.ctrl && !key.meta && !key.option) {
        const charCode = key.sequence.charCodeAt(0);
        const isPrintable = key.sequence.length === 1 && charCode >= 32 && charCode !== 127;
        if (!isPrintable) return false;

        apply(insertAt(value, cursor, key.sequence, maxLength));
        return true;
      }

      return false;
    },
    [apply, maxLength, onSubmit],
  );

  return {
    value: state.value,
    cursor: state.cursor,
    setValue,
    setCursor,
    reset,
    handleKey,
    handlePaste,
  };
}
