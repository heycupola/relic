/** @jsxImportSource @opentui/react */
import { useTerminalDimensions } from "@opentui/react";
import { useState } from "react";
import { useTheme } from "../../theme/context";
import { PasswordInput, passwordHints, passwordInputRows } from "../PasswordInput";
import { Dialog, dialogLayout } from "../ui/Dialog";
import { clip } from "../ui/segments";

// The sentence and the row under it.
const HEAD_ROWS = 2;

interface ChangePasswordDialogProps {
  /** The new password is being checked and saved. */
  busy: boolean;
  error: string | null;
  onSubmit: (currentPassword: string, newPassword: string) => void;
  onClose: () => void;
}

/** The current master password and the new one, in one dialog. */
export function ChangePasswordDialog({
  busy,
  error,
  onSubmit,
  onClose,
}: ChangePasswordDialogProps) {
  const theme = useTheme();
  const [shown, setShown] = useState(false);
  const terminal = useTerminalDimensions();
  // A short terminal gets the fields without the empty rows between them.
  const full = HEAD_ROWS + passwordInputRows("change");
  const compact = dialogLayout(terminal, { rows: full }).rows < full;
  const layout = dialogLayout(terminal, {
    rows: HEAD_ROWS + passwordInputRows("change", compact),
  });

  return (
    <Dialog
      title="Change password"
      layout={layout}
      hints={passwordHints("change", "save", shown).map((hint) => ({ ...hint, disabled: busy }))}
    >
      <box height={1}>
        <text fg={theme.muted} wrapMode="none">
          {clip("It encrypts your private key again, on this device.", layout.inner)}
        </text>
      </box>
      <box height={1} />
      <PasswordInput
        mode="change"
        width={layout.inner}
        compact={compact}
        disabled={busy}
        error={error}
        onRevealChange={setShown}
        onSubmit={(currentPassword, newPassword) => {
          if (currentPassword && newPassword) onSubmit(currentPassword, newPassword);
        }}
        onCancel={onClose}
      />
    </Dialog>
  );
}
