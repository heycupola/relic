/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import { type OpenedAccount, useRecoveryCodeEntry } from "../../hooks/useRecoveryCodeEntry";
import { useTheme } from "../../theme/context";
import { fitLines } from "../modals/lines";
import { wrapText } from "../ui/DialogConfirm";
import { Field } from "../ui/Field";
import { useAuthLayout } from "./AuthFrame";
import { AuthStep } from "./AuthStep";

const ERROR_ROWS = 2;
const LAST_ROWS = 2;
const LAST =
  "Without the code, the password and another unlocked device, nobody can open your secrets.";

interface RecoveryCodeStepProps {
  disabled: boolean;
  onOpened: (opened: OpenedAccount) => void;
  onBack: () => void;
}

/** Opens the account with the recovery code. The code is shown as it is typed, to compare it. */
export function RecoveryCodeStep({ disabled, onOpened, onBack }: RecoveryCodeStepProps) {
  const theme = useTheme();
  const layout = useAuthLayout();
  const { width } = layout;
  const [hidden, setHidden] = useState(false);
  const { check, isChecking, error, clearError } = useRecoveryCodeEntry(onOpened);

  useKeyboard((key) => {
    if (!disabled && !isChecking && key.ctrl && key.name === "v") setHidden((value) => !value);
  });

  return (
    <AuthStep
      layout={layout}
      title="Enter your recovery code"
      about="It opens your secrets. After that you can set a new master password."
      rows={1 + ERROR_ROWS + 1 + LAST_ROWS}
      busy={isChecking}
      hints={[
        { key: "enter", label: "continue" },
        { key: "esc", label: "back" },
        { key: "ctrl+v", label: hidden ? "show" : "hide" },
      ]}
    >
      <Field
        width={width}
        maxLength={80}
        masked
        reveal={!hidden}
        focused={!disabled && !isChecking}
        resubmit
        onChange={clearError}
        onSubmit={(code) => void check(code)}
        onCancel={onBack}
      />
      <box height={ERROR_ROWS} flexDirection="column">
        {error &&
          fitLines(wrapText(error, width), ERROR_ROWS, width).map((line, row) => (
            <text key={row} fg={theme.error} wrapMode="none">
              {line}
            </text>
          ))}
      </box>
      <box height={1} />
      <box height={LAST_ROWS} flexDirection="column">
        {wrapText(LAST, width).map((line, row) => (
          <text key={row} fg={theme.muted} wrapMode="none">
            {line}
          </text>
        ))}
      </box>
    </AuthStep>
  );
}
