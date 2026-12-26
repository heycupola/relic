/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { verifyPasswordWithExistingKeys } from "@repo/auth";
import { createUserKeys } from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import { useEffect, useRef, useState } from "react";
import { getProtectedApi } from "../api";
import { AuthFrame, useAuthLayout } from "../components/auth/AuthFrame";
import { LogoutConfirm } from "../components/auth/LogoutConfirm";
import { PasswordInput, passwordHints, passwordInputRows } from "../components/PasswordInput";
import { wrapText } from "../components/ui/DialogConfirm";
import { useUserKeys } from "../convex/hooks/useUserKeys";
import { useTaskQueue } from "../hooks/useTaskQueue";
import { useTheme } from "../theme/context";

const logger = createLogger("tui");

interface PasswordSetupPageProps {
  hasExistingKeys: boolean;
  onComplete: (password: string) => Promise<void>;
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
    about:
      "It encrypts your private key on this device. It is never sent to Relic and cannot be recovered.",
    action: "create",
  },
  verify: {
    title: "Enter your master password",
    about: "It decrypts your private key on this device.",
    action: "unlock",
  },
} as const;

export function PasswordSetupPage({
  hasExistingKeys,
  onComplete,
  onLogout,
}: PasswordSetupPageProps) {
  const theme = useTheme();
  const layout = useAuthLayout();
  const { width, bodyHeight } = layout;
  const { encryptedPrivateKey, salt, checkHasKeys, storeUserKeys } = useUserKeys();
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [taskStatus, setTaskStatus] = useState<TaskStatus>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const { showProgress, cancelTask } = useTaskQueue();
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

  const complete = async (password: string) => {
    setTaskStatus("saving_password");
    try {
      await onComplete(password);
    } catch (err) {
      logger.error("Failed to save password locally:", err);
      setError("Could not save your password on this device. Try again.");
    } finally {
      setTaskStatus(null);
    }
  };

  const loadStoredKeys = async (): Promise<{
    encryptedPrivateKey: string;
    salt: string;
  } | null> => {
    if (encryptedPrivateKey && salt) return { encryptedPrivateKey, salt };
    const api = getProtectedApi();
    await api.ensureAuth();
    const user = await api.getCurrentUser();
    return user.encryptedPrivateKey && user.salt
      ? { encryptedPrivateKey: user.encryptedPrivateKey, salt: user.salt }
      : null;
  };

  const unlock = async (password: string) => {
    const keys = await loadStoredKeys();
    if (!keys) {
      setError("Could not load your encryption keys. Try again.");
      return;
    }
    if (!(await verifyPasswordWithExistingKeys(password, keys.encryptedPrivateKey, keys.salt))) {
      trackEvent("password_unlock_failed");
      setError("Incorrect password");
      return;
    }
    await complete(password);
  };

  const handlePasswordSubmit = async (password: string) => {
    if (taskStatus) return;
    setError(null);
    setTaskStatus("checking_password");

    try {
      if (hasExistingKeys || (await checkHasKeys())) {
        await unlock(password);
        return;
      }

      trackEvent("password_setup_started");
      setTaskStatus("creating_keys");
      const keys = await createUserKeys(password);
      await storeUserKeys(keys);
      await complete(password);
    } catch (err) {
      logger.error("Error preparing account:", err);
      setError("Could not prepare your account. Try again.");
    } finally {
      setTaskStatus(null);
    }
  };

  useKeyboard((key) => {
    // The dialog takes its own keys.
    if (taskStatus || confirmingLogout) return;
    if ((key.name === "l" && key.ctrl) || key.sequence === "\x0C") setConfirmingLogout(true);
  });

  const mode = hasExistingKeys ? "verify" : "setup";
  const copy = COPY[mode];
  const about = wrapText(copy.about, width);
  // Title, gap, the sentence, gap.
  const head = 3 + about.length;
  const compact = bodyHeight < head + passwordInputRows(mode);
  // The way out comes second, so a narrow terminal drops the keys of the fields first.
  const [submit, ...fieldKeys] = passwordHints(mode, copy.action, shown);
  const hints = [submit, { key: "ctrl+l", label: "log out" }, ...fieldKeys].flatMap((hint) =>
    hint ? [{ ...hint, disabled: !!taskStatus }] : [],
  );

  return (
    <>
      <AuthFrame layout={layout} rows={head + passwordInputRows(mode, compact)} hints={hints}>
        <box height={1}>
          <text fg={theme.text} wrapMode="none">
            <b>{copy.title}</b>
          </text>
        </box>
        <box height={1} />
        {about.map((line) => (
          <box key={line} height={1}>
            <text fg={theme.muted} wrapMode="none">
              {line}
            </text>
          </box>
        ))}
        <box height={1} />
        <PasswordInput
          mode={mode}
          onSubmit={(password) => void handlePasswordSubmit(password)}
          width={width}
          compact={compact}
          disabled={confirmingLogout || !!taskStatus}
          error={error}
          onRevealChange={setShown}
        />
      </AuthFrame>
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
