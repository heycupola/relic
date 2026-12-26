import { useCallback, useRef, useState } from "react";
import type { Key } from "../types/keyboard";

const CONTROL = /\p{Cc}/u;
const CONTROL_ALL = /\p{Cc}/gu;

const graphemes = new Intl.Segmenter();

/** The characters of a text as a person counts them: an emoji is one, however it is stored. */
export function characters(text: string): string[] {
  return Array.from(graphemes.segment(text), (part) => part.segment);
}

function insertAt(
  str: string,
  pos: number,
  text: string,
  maxLength?: number,
): { value: string; cursor: number } {
  const before = str.slice(0, pos);
  const after = str.slice(pos);
  const newText = before + text + after;
  // The limit must not leave half of a character that is stored in two parts.
  const limited = maxLength ? newText.slice(0, maxLength).replace(/[\ud800-\udbff]$/, "") : newText;
  return { value: limited, cursor: Math.min(pos + text.length, limited.length) };
}

function deleteAt(str: string, pos: number): { value: string; cursor: number } {
  const start = characterBefore(str, pos);
  return { value: str.slice(0, start) + str.slice(pos), cursor: start };
}

function characterBefore(str: string, pos: number): number {
  return pos - (characters(str.slice(0, pos)).at(-1)?.length ?? 0);
}

function characterAfter(str: string, pos: number): number {
  return pos + (characters(str.slice(pos))[0]?.length ?? 0);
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

  /** The value now, with the keys React has not rendered yet. */
  const getValue = useCallback(() => stateRef.current.value, []);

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
      const line = text.replace(CONTROL_ALL, "");
      if (line) apply(insertAt(current.value, current.cursor, line, maxLength));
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
        else apply({ value, cursor: characterBefore(value, cursor) });
        return true;
      }
      if (key.name === "right") {
        if (key.meta) apply({ value, cursor: value.length });
        else if (key.option) apply({ value, cursor: wordBoundaryAfter(value, cursor) });
        else apply({ value, cursor: characterAfter(value, cursor) });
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
        if (key.sequence.length !== 1 || CONTROL.test(key.sequence)) return false;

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
    getValue,
    setValue,
    setCursor,
    reset,
    handleKey,
    handlePaste,
  };
}
