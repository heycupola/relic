import {
  type AccountWithKeys,
  extractErrorMessage,
  getStoredPrivateKey,
  openWithThisDevice,
  rememberNewPassword,
  requireKeys,
  resetMasterPassword,
} from "@repo/auth";
import {
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  generateSalt,
} from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import { useCallback, useState } from "react";
import { getProtectedApi } from "../api";
import { usePresence } from "./usePresence";
import { useTaskQueue } from "./useTaskQueue";

const logger = createLogger("tui");

interface UseChangePasswordOptions {
  onChanged: () => void;
  onLocalSaveFailed: (message: string) => void;
}

class IncorrectPasswordError extends Error {
  constructor() {
    super("Incorrect password");
  }
}

/** The private key encrypted with the new password, once the current one has opened it. */
async function changeWithPassword(
  account: AccountWithKeys,
  currentPassword: string,
  newPassword: string,
): Promise<AccountWithKeys> {
  const { publicKey, encryptedPrivateKey, salt } = account;
  const privateKey = await decryptPrivateKeyWithPassword(
    encryptedPrivateKey,
    currentPassword,
    salt,
  ).catch(() => {
    throw new IncorrectPasswordError();
  });
  const newSalt = generateSalt();
  const newEncryptedPrivateKey = await encryptPrivateKeyWithPassword(
    privateKey,
    newPassword,
    newSalt,
  );
  await getProtectedApi().updatePassword({ newEncryptedPrivateKey, newSalt, publicKey });
  return { ...account, encryptedPrivateKey: newEncryptedPrivateKey, salt: newSalt };
}

/** Without the current password: with the key that this device has. */
async function resetWithDevice(
  account: AccountWithKeys,
  newPassword: string,
  requirePresence: () => void,
): Promise<AccountWithKeys> {
  const privateKey = await openWithThisDevice(account);
  if (!privateKey) throw new Error("This device can no longer open your secrets.");
  requirePresence();
  return resetMasterPassword(getProtectedApi(), {
    account,
    privateKey,
    newPassword,
    resetWith: "device",
  });
}

export function useChangePassword({ onChanged, onLocalSaveFailed }: UseChangePasswordOptions) {
  const { showProgress, cancelTask } = useTaskQueue();
  const requirePresence = usePresence();
  const [isChanging, setIsChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** `currentPassword` is null when the person does not know it. */
  const changePassword = async (currentPassword: string | null, newPassword: string) => {
    if (currentPassword === newPassword) {
      setError("The new password is the same as the current one.");
      return;
    }

    setError(null);
    setIsChanging(true);
    showProgress("Changing password...");
    try {
      const account = requireKeys(await getProtectedApi().getAccount());
      const updated =
        currentPassword === null
          ? await resetWithDevice(account, newPassword, requirePresence)
          : await changeWithPassword(account, currentPassword, newPassword);
      trackEvent("password_changed", { success: true, reset: currentPassword === null });

      const kept = await rememberNewPassword(updated, newPassword);
      cancelTask();
      // The keychain can refuse the password of a device that still has the key itself.
      if (kept === "refused" && !(await getStoredPrivateKey(updated.publicKey))) {
        onLocalSaveFailed(
          "Password changed, but it could not be saved on this device. Unlock with your new password.",
        );
      } else {
        onChanged();
      }
    } catch (err) {
      logger.error("Failed to change password:", err);
      // The form says why a try failed, so the progress goes without a result of its own.
      cancelTask();
      setError(
        err instanceof IncorrectPasswordError
          ? err.message
          : `Could not change the password. ${extractErrorMessage(err)}`,
      );
    } finally {
      setIsChanging(false);
    }
  };

  const reset = useCallback(() => {
    setIsChanging(false);
    setError(null);
  }, []);

  return { changePassword, isChanging, error, reset };
}
