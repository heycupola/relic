/** @jsxImportSource @opentui/react */
import {
  extractErrorMessage,
  rememberNewPassword,
  rememberPrivateKey,
  resetMasterPassword,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { useState } from "react";
import { getProtectedApi } from "../../api";
import type { OpenedAccount } from "../../hooks/useRecoveryCodeEntry";
import { PasswordInput, passwordHints, passwordInputRows } from "../PasswordInput";
import { useAuthLayout } from "./AuthFrame";
import { AuthStep, stepHeadRows } from "./AuthStep";

const logger = createLogger("tui");

const TITLE = "Set a new master password";
const ABOUT = "Your recovery code stays valid. Other devices ask for the new password.";

interface NewPasswordStepProps {
  disabled: boolean;
  /** What the recovery code opened. */
  opened: OpenedAccount;
  /** This device can open the account now. `saved` is false when only this process can. */
  onDone: (saved: boolean) => void;
}

/** After a recovery code: a new master password, or on with the one the account has. */
export function NewPasswordStep({ disabled, opened, onDone }: NewPasswordStepProps) {
  const layout = useAuthLayout();
  const { width, bodyHeight } = layout;
  const [shown, setShown] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { account, privateKey } = opened;

  const run = async (work: () => Promise<boolean>) => {
    setError(null);
    setIsSaving(true);
    try {
      onDone(await work());
    } catch (err) {
      logger.error("Could not set a new master password:", err);
      setError(extractErrorMessage(err));
      setIsSaving(false);
    }
  };

  const save = (newPassword: string) =>
    run(async () => {
      const updated = await resetMasterPassword(getProtectedApi(), {
        account,
        privateKey,
        newPassword,
        resetWith: "recovery_code",
      });
      trackEvent("password_changed", { success: true, reset: true });
      if ((await rememberNewPassword(updated, newPassword)) === "saved") return true;
      // The keychain can take one of the two and refuse the other.
      return rememberPrivateKey(updated, privateKey);
    });

  const keepOld = () => run(() => rememberPrivateKey(account, privateKey));

  const compact = bodyHeight < stepHeadRows(ABOUT, width) + passwordInputRows("setup");
  const [submit, ...fieldKeys] = passwordHints("setup", "save", shown);
  return (
    <AuthStep
      layout={layout}
      title={TITLE}
      about={ABOUT}
      rows={passwordInputRows("setup", compact)}
      busy={isSaving}
      hints={[submit!, { key: "esc", label: "keep the old one" }, ...fieldKeys]}
    >
      <PasswordInput
        mode="setup"
        width={width}
        compact={compact}
        disabled={disabled || isSaving}
        error={error}
        onRevealChange={setShown}
        onSubmit={(password) => void save(password)}
        onCancel={() => void keepOld()}
      />
    </AuthStep>
  );
}
