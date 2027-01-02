/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useRef, useState } from "react";
import type { NewRecoveryCode as State } from "../../hooks/useNewRecoveryCode";
import { useTheme } from "../../theme/context";
import { wrapText } from "../ui/DialogConfirm";
import { Field } from "../ui/Field";
import type { Hint } from "../ui/Hints";
import { fitLines } from "../modals/lines";

const GROUPS_PER_ROW = 4;
const GROUP_WIDTH = 4;
const SEPARATOR = " - ";
/** The groups with their numbers over them, in two rows with one between them. */
const CODE_ROWS = 5;
const ERROR_ROWS = 2;
const FIELD_WIDTH = GROUP_WIDTH + 3;
const LABEL_WIDTH = "Group 8".length + 3;

const SHOW =
  "It opens your secrets if you forget your master password. Keep it in a password manager or on paper. It is shown only now.";
const CONFIRM = "Type two groups of the code you saved. The code works once they match.";

interface CopyOptions {
  /** A code is there already. It stays valid until the new one is confirmed. */
  replaces?: boolean;
  /** Said under the code, such as what skipping it means. */
  note?: string;
}

function noteOf({ replaces, note }: CopyOptions): string {
  return replaces ? "Your current code works until you confirm this one." : (note ?? "");
}

/** Rows the steps take at their largest, so nothing moves from one to the next. */
export function newRecoveryCodeRows(width: number, options: CopyOptions = {}): number {
  const note = noteOf(options);
  const show = wrapText(SHOW, width).length + 1 + CODE_ROWS + 1;
  return show + Math.max(ERROR_ROWS, note ? wrapText(note, width).length : 0);
}

/** The keys of the step that is shown. `leave` is what esc or the owner's own key does. */
export function newRecoveryCodeHints(step: State["step"], leave: Hint): Hint[] {
  switch (step) {
    case "show":
      return [{ key: "enter", label: "I saved it" }, leave, { key: "c", label: "copy" }];
    case "confirm":
      return [
        { key: "enter", label: "confirm" },
        { key: "esc", label: "show the code" },
        { key: "tab", label: "next" },
      ];
    case "failed":
      return [{ key: "enter", label: "try again" }, leave];
    default:
      return [{ ...leave, disabled: step === "saving" }];
  }
}

function CodeRow({ groups, first }: { groups: readonly string[]; first: number }) {
  const theme = useTheme();
  const gap = " ".repeat(GROUP_WIDTH - 1 + SEPARATOR.length);
  return (
    <>
      <text fg={theme.dim} wrapMode="none">
        {groups.map((_, index) => String(first + index)).join(gap)}
      </text>
      <text wrapMode="none">
        {groups.map((group, index) => (
          <span key={first + index}>
            {index > 0 && <span fg={theme.dim}>{SEPARATOR}</span>}
            <span fg={theme.text}>
              <b>{group}</b>
            </span>
          </span>
        ))}
      </text>
    </>
  );
}

function Lines({ lines, tone }: { lines: readonly string[]; tone: "muted" | "error" }) {
  const theme = useTheme();
  return lines.map((line, index) => (
    <text key={index} fg={theme[tone]} wrapMode="none">
      {line}
    </text>
  ));
}

interface NewRecoveryCodeProps extends CopyOptions {
  state: State;
  width: number;
  /** Rows there are for it. In too few of them the code stays and the text around it goes. */
  rows: number;
  /** Another dialog has the keys. */
  disabled?: boolean;
  onCopy: (code: string) => void;
}

/** A new recovery code: it is shown once, and then two of its groups are typed back. */
export function NewRecoveryCode({
  state,
  width,
  rows,
  disabled = false,
  onCopy,
  ...options
}: NewRecoveryCodeProps) {
  const theme = useTheme();
  const { step, error, code, groups, asked } = state;
  const [active, setActive] = useState<0 | 1>(0);
  // Read when enter arrives, which can be before React has rendered the last key.
  const typed = useRef<[string, string]>(["", ""]);
  const confirming = step === "confirm" || step === "saving";

  useKeyboard((key) => {
    if (disabled) return;
    if (step === "failed" && key.name === "return") {
      void state.make();
    } else if (step === "show" && code) {
      if (key.name === "return") {
        typed.current = ["", ""];
        setActive(0);
        state.proceed();
      } else if (key.name === "c" && !key.ctrl && !key.meta) onCopy(code);
    } else if (step === "confirm") {
      if (key.name === "tab" || key.name === "up" || key.name === "down") {
        setActive((field) => (field === 0 ? 1 : 0));
      } else if (key.name === "escape") state.back();
    }
  });

  const submit = (field: 0 | 1) => {
    if (!typed.current[1 - field]?.trim()) setActive(field === 0 ? 1 : 0);
    else void state.confirm(typed.current);
  };

  if (step === "making") return <Lines lines={["Making a recovery code..."]} tone="muted" />;
  const problem = error ? fitLines(wrapText(error, width), ERROR_ROWS, width) : [];
  const note = noteOf(options);
  const noteLines = note ? wrapText(note, width) : [];
  if (step === "failed") {
    return (
      <box width={width} flexDirection="column">
        <Lines lines={problem} tone="error" />
        <box height={1} />
        <Lines lines={noteLines} tone="muted" />
      </box>
    );
  }

  if (confirming) {
    return (
      <box width={width} flexDirection="column">
        <Lines lines={wrapText(CONFIRM, width)} tone="muted" />
        {([0, 1] as const).map((field) => (
          <box key={field} height={2} paddingTop={1} flexDirection="row">
            <box width={LABEL_WIDTH} height={1}>
              <text fg={active === field ? theme.text : theme.muted} wrapMode="none">
                {`Group ${asked[field] + 1}`}
              </text>
            </box>
            <Field
              width={FIELD_WIDTH}
              maxLength={GROUP_WIDTH}
              focused={!disabled && step === "confirm" && active === field}
              resubmit
              onChange={(value) => {
                typed.current[field] = value;
              }}
              onSubmit={() => submit(field)}
            />
          </box>
        ))}
        <box height={1} />
        <Lines lines={problem} tone="error" />
      </box>
    );
  }

  const about = wrapText(SHOW, width);
  const noteRows = noteLines.length > 0 ? noteLines.length + 1 : 0;
  const hasAbout = rows >= about.length + 1 + CODE_ROWS + noteRows;
  const hasNote = rows >= CODE_ROWS + noteRows;
  return (
    <box width={width} flexDirection="column">
      {hasAbout && (
        <>
          <Lines lines={about} tone="muted" />
          <box height={1} />
        </>
      )}
      <CodeRow groups={groups.slice(0, GROUPS_PER_ROW)} first={1} />
      {rows >= CODE_ROWS && <box height={1} />}
      <CodeRow groups={groups.slice(GROUPS_PER_ROW)} first={GROUPS_PER_ROW + 1} />
      {hasNote && noteLines.length > 0 && (
        <>
          <box height={1} />
          <Lines lines={noteLines} tone="muted" />
        </>
      )}
    </box>
  );
}
