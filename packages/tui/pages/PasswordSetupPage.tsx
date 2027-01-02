/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import {
  parseRecoveryCode,
  requireKeys,
  savePassword,
  verifyPasswordWithExistingKeys,
} from "@repo/auth";
import { createUserKeys } from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import { useEffect, useRef, useState } from "react";
import { getProtectedApi } from "../api";
import { useAuthLayout } from "../components/auth/AuthFrame";
import { AuthStep, stepHeadRows } from "../components/auth/AuthStep";
import { DeviceRequestStep } from "../components/auth/DeviceRequestStep";
import { LogoutConfirm } from "../components/auth/LogoutConfirm";
import { NewPasswordStep } from "../components/auth/NewPasswordStep";
import { RecoveryCodeStep } from "../components/auth/RecoveryCodeStep";
import { SaveRecoveryCodeStep } from "../components/auth/SaveRecoveryCodeStep";
import { PasswordInput, passwordHints, passwordInputRows } from "../components/PasswordInput";
import { Row } from "../components/ui/List";
import { useUserKeys } from "../convex/hooks/useUserKeys";
import type { OpenedAccount } from "../hooks/useRecoveryCodeEntry";
import { useTaskQueue } from "../hooks/useTaskQueue";
import { NO_KEYCHAIN_MESSAGE } from "../utils/unlock";

const logger = createLogger("tui");

interface PasswordSetupPageProps {
  hasExistingKeys: boolean;
  /** Whose password it is. */
  account: { userId: string; email?: string };
  /** This device can open the account, and the person has nothing left to do here. */
  onDone: () => void;
  onLogout: () => Promise<void>;
}

type TaskStatus = null | "checking_password" | "creating_keys" | "saving_password";

const TASK_MESSAGES: Record<Exclude<TaskStatus, null>, string> = {
  checking_password: "Checking password...",
  creating_keys: "Creating encryption keys...",
  saving_password: "Saving password on this device...",
};

// Said once, here: what the master password encrypts and where.
const COPY = {
  setup: {
    title: "Create your master password",
    about: "It encrypts your private key on this device. It is never sent to Relic.",
    action: "create",
  },
  verify: {
    title: "Enter your master password",
    about: "It decrypts your private key on this device.",
    action: "unlock",
  },
} as const;

/** The ways in besides the password, under its field. */
const OTHER_WAYS = [
  { step: "device", title: "Use another device or browser", key: "ctrl+o" },
  { step: "recovery-code", title: "Forgot your password?", key: "ctrl+r" },
] as const;

type Step =
  | { name: "password" }
  | { name: "device" | "recovery-code" }
  | { name: "new-password"; opened: OpenedAccount }
  | { name: "save-code" };

/** The code in its one spelling, or null for text that can't be a recovery code. */
async function asRecoveryCode(text: string): Promise<string | null> {
  return parseRecoveryCode(text).catch(() => null);
}

/**
 * Everything between logging in and the projects: the first setup with its recovery code, or
 * one of the ways to unlock this device. It stays until it calls `onDone`, whatever arrives from
 * the server meanwhile.
 */
export function PasswordSetupPage({
  hasExistingKeys,
  account,
  onDone,
  onLogout,
}: PasswordSetupPageProps) {
  const layout = useAuthLayout();
  const { width, bodyHeight } = layout;
  const { checkHasKeys, storeUserKeys } = useUserKeys();
  const [step, setStep] = useState<Step>({ name: "password" });
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [taskStatus, setTaskStatus] = useState<TaskStatus>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  // The highlighted other way, or null while the keys go to the password.
  const [way, setWay] = useState<number | null>(null);
  // The keys arrive while they are being created. The screen stays the one of the setup then.
  const [isCreating, setIsCreating] = useState(false);
  const { showProgress, cancelTask, showSuccess } = useTaskQueue();
  const showedTaskRef = useRef(false);

  useEffect(() => {
    if (taskStatus) {
      showProgress(TASK_MESSAGES[taskStatus]);
      showedTaskRef.current = true;
    } else if (showedTaskRef.current) {
      cancelTask();
      showedTaskRef.current = false;
    }
  }, [taskStatus, showProgress, cancelTask]);

  useEffect(
    () => () => {
      if (showedTaskRef.current) cancelTask();
    },
    [cancelTask],
  );

  /** `saved` is false when the device has no keychain, so the next start asks again. */
  const finishUnlock = (saved: boolean) => {
    if (!saved) showSuccess(NO_KEYCHAIN_MESSAGE);
    onDone();
  };

  /** Keeps the password on this device. False, with the reason on the screen, when it can't. */
  const keepPassword = async (password: string): Promise<boolean> => {
    setTaskStatus("saving_password");
    try {
      await savePassword(password, account);
      return true;
    } catch (err) {
      logger.error("Failed to save password locally:", err);
      setError("Could not save your password on this device. Try again.");
      return false;
    }
  };

  const unlock = async (password: string) => {
    // The password can have changed on another device since this screen came up.
    const keys = requireKeys(await getProtectedApi().getAccount());
    // An account that was set up without a password has its recovery code in that place. It is
    // taken in any spelling.
    const code = await asRecoveryCode(password);
    for (const candidate of code && code !== password ? [password, code] : [password]) {
      if (await verifyPasswordWithExistingKeys(candidate, keys.encryptedPrivateKey, keys.salt)) {
        if (await keepPassword(candidate)) onDone();
        return;
      }
    }
    trackEvent("password_unlock_failed");
    setError(
      code ? "This is a recovery code. Press ctrl+r and enter it there." : "Incorrect password",
    );
  };

  const setUp = async (password: string) => {
    trackEvent("password_setup_started");
    setIsCreating(true);
    setTaskStatus("creating_keys");
    try {
      await storeUserKeys(await createUserKeys(password));
    } catch (err) {
      setIsCreating(false);
      throw err;
    }
    // From here on the password unlocks the account, so a failed save is not a failed setup.
    if (!(await keepPassword(password))) {
      setIsCreating(false);
      return;
    }
    trackEvent("password_setup_completed", { success: true });
    setStep({ name: "save-code" });
  };

  const handlePasswordSubmit = async (password: string) => {
    if (taskStatus) return;
    setError(null);
    setTaskStatus("checking_password");

    try {
      if (hasExistingKeys || (await checkHasKeys())) await unlock(password);
      else await setUp(password);
    } catch (err) {
      logger.error("Error preparing account:", err);
      setError("Could not prepare your account. Try again.");
    } finally {
      setTaskStatus(null);
    }
  };

  const verifying = hasExistingKeys && !isCreating;
  const openWay = (index: number) => {
    const next = OTHER_WAYS[index];
    if (!next) return;
    setError(null);
    setWay(null);
    setStep({ name: next.step });
  };
  const backToPassword = () => setStep({ name: "password" });

  useKeyboard((key) => {
    // The dialog takes its own keys.
    if (taskStatus || confirmingLogout) return;
    if ((key.name === "l" && key.ctrl) || key.sequence === "\x0C") {
      setConfirmingLogout(true);
      return;
    }
    if (step.name !== "password" || !verifying) return;
    if (key.ctrl && key.name === "o") openWay(0);
    else if (key.ctrl && key.name === "r") openWay(1);
    else if (key.name === "down" || (key.name === "tab" && !key.shift)) {
      setWay((index) => (index === null ? 0 : (index + 1) % OTHER_WAYS.length));
    } else if (key.name === "up" || key.name === "tab") {
      setWay((index) => (index ? index - 1 : null));
    } else if (key.name === "return" && way !== null) openWay(way);
  });

  const renderPassword = () => {
    const mode = verifying ? "verify" : "setup";
    const copy = COPY[mode];
    const waysRows = verifying ? OTHER_WAYS.length + 1 : 0;
    const head = stepHeadRows(copy.about, width);
    const compact = bodyHeight < head + passwordInputRows(mode) + waysRows;
    const [submit, ...fieldKeys] = passwordHints(mode, way === null ? copy.action : "open", shown);
    return (
      <AuthStep
        layout={layout}
        title={copy.title}
        about={copy.about}
        rows={passwordInputRows(mode, compact) + waysRows}
        hints={[submit!, ...(verifying ? [{ key: "↑↓", label: "move" }] : []), ...fieldKeys]}
        busy={!!taskStatus}
      >
        <PasswordInput
          mode={mode}
          onSubmit={(password) => void handlePasswordSubmit(password)}
          width={width}
          compact={compact}
          disabled={confirmingLogout || !!taskStatus || way !== null}
          error={error}
          onRevealChange={setShown}
        />
        {verifying && (
          <>
            <box height={1} />
            {OTHER_WAYS.map((other, index) => (
              <Row
                key={other.step}
                width={width}
                left={[{ text: other.title }]}
                right={[{ text: other.key, tone: "muted" }]}
                selected={way === index}
              />
            ))}
          </>
        )}
      </AuthStep>
    );
  };

  const renderStep = () => {
    switch (step.name) {
      case "device":
        return (
          <DeviceRequestStep
            disabled={confirmingLogout}
            onUnlocked={finishUnlock}
            onBack={backToPassword}
          />
        );
      case "recovery-code":
        return (
          <RecoveryCodeStep
            disabled={confirmingLogout}
            onOpened={(opened) => setStep({ name: "new-password", opened })}
            onBack={backToPassword}
          />
        );
      case "new-password":
        return (
          <NewPasswordStep disabled={confirmingLogout} opened={step.opened} onDone={finishUnlock} />
        );
      case "save-code":
        return (
          <SaveRecoveryCodeStep disabled={confirmingLogout} onSaved={onDone} onSkip={onDone} />
        );
      default:
        return renderPassword();
    }
  };

  return (
    <>
      {renderStep()}
      {confirmingLogout && (
        <LogoutConfirm
          onConfirm={() => {
            setConfirmingLogout(false);
            void onLogout().catch((err: unknown) => logger.error("Logout failed:", err));
          }}
          onClose={() => setConfirmingLogout(false)}
        />
      )}
    </>
  );
}
