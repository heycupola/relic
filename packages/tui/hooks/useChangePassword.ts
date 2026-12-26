import { clearPassword, savePassword } from "@repo/auth";
import {
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  generateSalt,
} from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import { useCallback, useState } from "react";
import { useUser } from "../context";
import { useTaskQueue } from "./useTaskQueue";

const logger = createLogger("tui");

interface UseChangePasswordOptions {
  encryptedPrivateKey: string | null;
  salt: string | null;
  updatePassword: (args: { encryptedPrivateKey: string; salt: string }) => Promise<void>;
  onChanged: () => void;
  onLocalSaveFailed: (message: string) => void;
}

export function useChangePassword({
  encryptedPrivateKey,
  salt,
  updatePassword,
  onChanged,
  onLocalSaveFailed,
}: UseChangePasswordOptions) {
  const { user } = useUser();
  const { showProgress, cancelTask } = useTaskQueue();
  const [isChanging, setIsChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The form says why a try failed, so the progress goes without a result of its own.
  const fail = (message: string) => {
    cancelTask();
    setIsChanging(false);
    setError(message);
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    if (!encryptedPrivateKey || !salt) {
      setError("Your encryption keys could not be found.");
      return;
    }

    if (currentPassword === newPassword) {
      setError("The new password is the same as the current one.");
      return;
    }

    setError(null);
    setIsChanging(true);
    showProgress("Changing password...");

    let privateKey: CryptoKey;
    try {
      privateKey = await decryptPrivateKeyWithPassword(encryptedPrivateKey, currentPassword, salt);
    } catch (err) {
      logger.error("Failed to verify current password:", err);
      fail("Incorrect password");
      return;
    }

    let newEncryptedPrivateKey: string;
    const newSalt = generateSalt();
    try {
      newEncryptedPrivateKey = await encryptPrivateKeyWithPassword(
        privateKey,
        newPassword,
        newSalt,
      );
    } catch (err) {
      logger.error("Failed to rewrap private key:", err);
      fail("Could not encrypt your key with the new password.");
      return;
    }

    try {
      await updatePassword({ encryptedPrivateKey: newEncryptedPrivateKey, salt: newSalt });
    } catch (err) {
      logger.error("Failed to update password on backend:", err);
      fail("Could not save the new password.");
      return;
    }

    trackEvent("password_changed", { success: true });

    try {
      await savePassword(newPassword, user ? { userId: user.id, email: user.email } : undefined);
    } catch (err) {
      logger.error("Failed to save password locally:", err);
      // NOTE: The stored password no longer matches the keys, so drop it and require an unlock.
      await clearPassword().catch((clearError: unknown) => {
        logger.error("Failed to clear stale local password:", clearError);
      });
      cancelTask();
      setIsChanging(false);
      onLocalSaveFailed(
        "Password changed, but it could not be saved on this device. Unlock with your new password.",
      );
      return;
    }

    setIsChanging(false);
    onChanged();
  };

  const reset = useCallback(() => {
    setIsChanging(false);
    setError(null);
  }, []);

  return { changePassword, isChanging, error, reset };
}
