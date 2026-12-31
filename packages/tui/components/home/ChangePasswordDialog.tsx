/** @jsxImportSource @opentui/react */
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useState } from "react";
import { useTheme } from "../../theme/context";
import { PasswordInput, passwordHints, passwordInputRows } from "../PasswordInput";
import { Dialog, dialogLayout } from "../ui/Dialog";
import type { Hint } from "../ui/Hints";
import { clip } from "../ui/segments";

// The sentence and the row under it.
const HEAD_ROWS = 2;

const FORGOT: Hint = { key: "ctrl+r", label: "forgot it" };

interface ChangePasswordDialogProps {
  /** This device knows the current password. One that has only the key does not ask for it. */
  hasOld?: boolean;
  /** The new password is being checked and saved. */
  busy: boolean;
  error: string | null;
  /** `currentPassword` is null when the person does not know it. */
  onSubmit: (currentPassword: string | null, newPassword: string) => void;
  /** The person does not know the current password, so its error has no use any more. */
  onForgot?: () => void;
  onClose: () => void;
}

/**
 * The current master password and the new one, in one dialog. Whoever forgot the current one sets
 * the new one with the key that this device has.
 */
export function ChangePasswordDialog({
  hasOld = true,
  busy,
  error,
  onSubmit,
  onForgot,
  onClose,
}: ChangePasswordDialogProps) {
  const theme = useTheme();
  const [shown, setShown] = useState(false);
  const [asksOld, setAsksOld] = useState(hasOld);
  const mode = asksOld ? "change" : "setup";
  const terminal = useTerminalDimensions();
  // A short terminal gets the fields without the empty rows between them.
  const full = HEAD_ROWS + passwordInputRows("change");
  const compact = dialogLayout(terminal, { rows: full }).rows < full;
  const layout = dialogLayout(terminal, {
    rows: HEAD_ROWS + passwordInputRows("change", compact),
  });

  useKeyboard((key) => {
    if (busy || !asksOld || !key.ctrl || key.name !== "r") return;
    setShown(false);
    setAsksOld(false);
    onForgot?.();
  });

  const hints = [...passwordHints(mode, "save", shown), ...(asksOld ? [FORGOT] : [])];
  return (
    <Dialog
      title={asksOld ? "Change master password" : "Set a new master password"}
      layout={layout}
      hints={hints.map((hint) => ({ ...hint, disabled: busy }))}
    >
      <box height={1}>
        <text fg={theme.muted} wrapMode="none">
          {clip(
            asksOld
              ? "It encrypts your private key again, on this device."
              : "This device has your key, so it needs no old password.",
            layout.inner,
          )}
        </text>
      </box>
      <box height={1} />
      <PasswordInput
        key={mode}
        mode={mode}
        width={layout.inner}
        compact={compact}
        disabled={busy}
        error={error}
        onRevealChange={setShown}
        onSubmit={(password, newPassword) => {
          if (newPassword === undefined) onSubmit(null, password);
          else onSubmit(password, newPassword);
        }}
        onCancel={onClose}
      />
    </Dialog>
  );
}
