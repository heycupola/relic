import {
  type AccountKeys,
  hasPassword,
  verifyPassword,
  verifyPasswordWithExistingKeys,
} from "@repo/auth";
import { createLogger } from "@repo/logger";
import { useCallback, useRef, useState } from "react";

const logger = createLogger("tui");

/**
 * Asks for the master password once before values are shown. A device that got the private key
 * from another one has no password, and the person may not know it, so nothing is asked there.
 */
export function useSessionUnlock(accountKeys: AccountKeys | null) {
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isPromptVisible, setIsPromptVisible] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);

  const askPassword = async (action: () => void) => {
    if (!(await hasPassword())) {
      action();
      return;
    }
    pendingActionRef.current = action;
    setError(null);
    setIsPromptVisible(true);
  };

  const requireUnlock = (action: () => void) => {
    if (isUnlocked) action();
    else void askPassword(action);
  };

  const cancel = useCallback(() => {
    pendingActionRef.current = null;
    setError(null);
    setIsPromptVisible(false);
  }, []);

  /** The saved password can be older than the one of the account, so either one is right. */
  const isCorrect = async (password: string) =>
    (await verifyPassword(password)) ||
    (accountKeys !== null &&
      (await verifyPasswordWithExistingKeys(
        password,
        accountKeys.encryptedPrivateKey,
        accountKeys.salt,
      )));

  const verify = async (password: string) => {
    if (isVerifying) return;
    setIsVerifying(true);
    setError(null);

    try {
      if (await isCorrect(password)) {
        setIsUnlocked(true);
        setIsPromptVisible(false);
        const action = pendingActionRef.current;
        pendingActionRef.current = null;
        action?.();
      } else {
        setError("Incorrect password");
      }
    } catch (err) {
      setError("Failed to verify password");
      logger.debug("Password verification failed:", err);
    } finally {
      setIsVerifying(false);
    }
  };

  return { isPromptVisible, isVerifying, error, requireUnlock, verify, cancel };
}
