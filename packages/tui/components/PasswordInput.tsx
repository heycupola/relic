/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { checkPasswordRequirements, validatePassword } from "@repo/auth";
import { useState } from "react";
import { useTheme } from "../theme/context";
import { DOT_POINT, DOT_TICK } from "../utils/dots";
import { Field } from "./ui/Field";
import type { Hint } from "./ui/Hints";
import { clip } from "./ui/segments";

/** A new password, a new one in place of the current one, or the current one alone. */
export type PasswordMode = "setup" | "change" | "verify";
type FieldName = "current" | "password" | "confirm";

const FIELDS: Record<PasswordMode, readonly FieldName[]> = {
  setup: ["password", "confirm"],
  change: ["current", "password", "confirm"],
  verify: ["password"],
};

const LABELS: Record<PasswordMode, Record<FieldName, string>> = {
  setup: { current: "", password: "Password", confirm: "Confirm password" },
  change: { current: "Current password", password: "New password", confirm: "Confirm password" },
  verify: { current: "", password: "Password", confirm: "" },
};

const MATCH_LABEL = "Both passwords match";
const MAX_LENGTH = 64;
const LABEL_GAP = 3;
// One line for each requirement and one for the two passwords being the same.
const CHECK_ROWS = checkPasswordRequirements("").length + 1;

/** Rows the fields take, so the screen or dialog around them can keep those free. */
export function passwordInputRows(mode: PasswordMode, compact = false): number {
  const fields = FIELDS[mode].length;
  if (mode === "verify") return fields + 1;
  // A row between the fields, one over the list and one under it.
  const gaps = compact ? 0 : fields + 1;
  return fields + CHECK_ROWS + gaps + 1;
}

/** The keys of the fields, for the hints of the screen or dialog around them. */
export function passwordHints(mode: PasswordMode, action: string, shown: boolean): Hint[] {
  return [
    { key: "enter", label: action },
    ...(mode === "verify" ? [] : [{ key: "tab", label: "next" }]),
    { key: "ctrl+v", label: shown ? "hide" : "show" },
  ];
}

interface PasswordInputProps {
  mode: PasswordMode;
  /** One password in `setup` and `verify`; the current and the new one in `change`. */
  onSubmit: (password: string, newPassword?: string) => void;
  onCancel?: () => void;
  width?: number;
  /** Stops the fields while the password is being checked or saved. */
  disabled?: boolean;
  /** Why the last try was refused. Its row is always kept free. */
  error?: string | null;
  /** Leaves out the empty rows between the parts, for a short terminal. */
  compact?: boolean;
  /** Called when `ctrl+v` shows or hides what is typed. */
  onRevealChange?: (shown: boolean) => void;
}

function PasswordField({
  label,
  labelWidth,
  width,
  current,
  active,
  shown,
  onChange,
}: {
  label: string;
  labelWidth: number;
  width: number;
  /** This is the field the keys go to, or would go to if the fields were not stopped. */
  current: boolean;
  active: boolean;
  shown: boolean;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  return (
    <box width={width} height={1} flexDirection="row">
      <box width={labelWidth} height={1}>
        <text fg={current ? theme.text : theme.muted} wrapMode="none">
          {label}
        </text>
      </box>
      <Field
        width={Math.max(4, width - labelWidth)}
        maxLength={MAX_LENGTH}
        masked
        reveal={shown}
        focused={active}
        onChange={onChange}
      />
    </box>
  );
}

function Check({ met, label }: { met: boolean; label: string }) {
  const theme = useTheme();
  return (
    <box height={1}>
      <text wrapMode="none">
        <span fg={met ? theme.success : theme.dim}>{met ? DOT_TICK : DOT_POINT}</span>
        <span fg={met ? theme.text : theme.muted}> {label}</span>
      </text>
    </box>
  );
}

/**
 * The password fields of every screen that asks for one. A new password comes with the list of
 * what it needs, ticked off as it is typed.
 */
export function PasswordInput({
  mode,
  onSubmit,
  onCancel,
  width = 56,
  disabled = false,
  error = null,
  compact = false,
  onRevealChange,
}: PasswordInputProps) {
  const theme = useTheme();
  const fields = FIELDS[mode];
  const labels = LABELS[mode];
  const [focused, setFocused] = useState<FieldName>(fields[0] ?? "password");
  const [shown, setShown] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const requirements = checkPasswordRequirements(password);
  const matches = confirm.length > 0 && confirm === password;
  const labelWidth = Math.max(...fields.map((field) => labels[field].length)) + LABEL_GAP;

  const cycle = (by: number) => {
    const next = (fields.indexOf(focused) + by + fields.length) % fields.length;
    setFocused(fields[next] ?? "password");
  };

  const submit = () => {
    if (mode === "verify") {
      if (password.length > 0) onSubmit(password);
      return;
    }
    // The list under the fields says what is missing, so the cursor only goes to the field.
    if (mode === "change" && current.length === 0) return setFocused("current");
    if (!validatePassword(password).isValid) return setFocused("password");
    if (!matches) return setFocused("confirm");
    if (mode === "change") onSubmit(current, password);
    else onSubmit(password);
  };

  useKeyboard((key) => {
    if (disabled) return;
    if (key.name === "v" && key.ctrl) {
      setShown(!shown);
      onRevealChange?.(!shown);
    } else if (key.name === "escape") {
      onCancel?.();
    } else if (key.name === "tab" && fields.length > 1) {
      cycle(key.shift ? -1 : 1);
    } else if (key.name === "return") {
      submit();
    }
  });

  const field = (name: FieldName, onChange: (value: string) => void) => (
    <PasswordField
      label={labels[name]}
      labelWidth={labelWidth}
      width={width}
      current={focused === name}
      active={!disabled && focused === name}
      shown={shown}
      onChange={onChange}
    />
  );
  const gap = compact ? null : <box height={1} />;

  return (
    <box width={width} height={passwordInputRows(mode, compact)} flexDirection="column">
      {mode === "change" && (
        <>
          {field("current", setCurrent)}
          {gap}
        </>
      )}
      {field("password", setPassword)}
      {mode !== "verify" && (
        <>
          {gap}
          {field("confirm", setConfirm)}
          {gap}
          {requirements.map((requirement) => (
            <Check key={requirement.id} met={requirement.met} label={requirement.label} />
          ))}
          <Check met={matches} label={MATCH_LABEL} />
          {gap}
        </>
      )}
      <box height={1}>
        {error && (
          <text fg={theme.error} wrapMode="none">
            {clip(error, width)}
          </text>
        )}
      </box>
    </box>
  );
}
