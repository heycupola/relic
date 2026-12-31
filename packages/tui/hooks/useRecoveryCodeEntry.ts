import {
  type AccountWithKeys,
  extractErrorMessage,
  openWithRecoveryCode,
  RecoveryError,
} from "@repo/auth";
import { createLogger } from "@repo/logger";
import { useState } from "react";
import { getProtectedApi } from "../api";

const logger = createLogger("tui");

/** What the code opened. */
export interface OpenedAccount {
  account: AccountWithKeys;
  privateKey: CryptoKey;
}

const OLDER_CODE = "This is not your current recovery code. A newer one replaces the older ones.";

function messageOf(err: unknown): string {
  if (err instanceof RecoveryError) {
    return err.code === "recovery_code_wrong" ? OLDER_CODE : err.message;
  }
  return extractErrorMessage(err);
}

/** Tries a recovery code as the person typed it. A code is not used up by this. */
export function useRecoveryCodeEntry(onOpened: (opened: OpenedAccount) => void) {
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = async (code: string) => {
    if (isChecking) return;
    setError(null);
    setIsChecking(true);
    try {
      onOpened(await openWithRecoveryCode(getProtectedApi(), code));
    } catch (err) {
      if (!(err instanceof RecoveryError)) logger.error("Could not try a recovery code:", err);
      setError(messageOf(err));
    } finally {
      setIsChecking(false);
    }
  };

  return { check, isChecking, error, clearError: () => setError(null) };
}
