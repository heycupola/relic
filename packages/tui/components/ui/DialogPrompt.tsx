/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import { useTheme } from "../../theme/context";
import { Dialog, useDialogLayout } from "./Dialog";
import { Field } from "./Field";
import type { Hint } from "./Hints";
import { clip } from "./segments";

interface DialogPromptProps {
  title: string;
  /** One line over the field, when the title does not say what to type. */
  label?: string;
  initialValue?: string;
  placeholder?: string;
  maxLength?: number;
  /** A password: a dot for each character, until `ctrl+v` shows what is typed. */
  masked?: boolean;
  /** What enter does, for the hint: "create", "rename", "save". */
  action?: string;
  /** More keys this prompt answers, listed after enter. The owner handles them. */
  hints?: Hint[];
  /** Why the last value was refused. Its row is kept free, so the dialog does not move. */
  error?: string | null;
  /** Returns why a value cannot be sent, or null. */
  validate?: (value: string) => string | null;
  /** Stops the field while the value is being saved. */
  busy?: boolean;
  onChange?: (value: string) => void;
  onSubmit: (value: string) => void;
  onClose: () => void;
}

/** One value to type: a name, a number of days, a password. */
export function DialogPrompt({
  title,
  label,
  initialValue,
  placeholder,
  maxLength = 64,
  masked = false,
  action = "save",
  hints = [],
  error,
  validate,
  busy = false,
  onChange,
  onSubmit,
  onClose,
}: DialogPromptProps) {
  const theme = useTheme();
  const [refused, setRefused] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const layout = useDialogLayout({ rows: (label ? 2 : 0) + 2 });
  const problem = refused ?? error ?? null;

  useKeyboard((key) => {
    if (masked && key.ctrl && key.name === "v") setReveal((shown) => !shown);
  });

  const allHints: Hint[] = [
    { key: "enter", label: action },
    ...(masked ? [{ key: "ctrl+v", label: reveal ? "hide" : "show" }] : []),
    ...hints,
  ];

  return (
    <Dialog title={title} layout={layout} hints={allHints}>
      {label && (
        <>
          <text fg={theme.muted} wrapMode="none">
            {clip(label, layout.inner)}
          </text>
          <box height={1} />
        </>
      )}
      <Field
        width={layout.inner}
        initialValue={initialValue}
        placeholder={placeholder}
        maxLength={maxLength}
        masked={masked}
        reveal={reveal}
        focused={!busy}
        resubmit
        onChange={(value) => {
          setRefused(null);
          onChange?.(value);
        }}
        onSubmit={(value) => {
          const reason = validate?.(value) ?? null;
          setRefused(reason);
          if (!reason) onSubmit(value);
        }}
        onCancel={onClose}
      />
      <box height={1}>
        {problem && (
          <text fg={theme.error} wrapMode="none">
            {clip(problem, layout.inner)}
          </text>
        )}
      </box>
    </Dialog>
  );
}
