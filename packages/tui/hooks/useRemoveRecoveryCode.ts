import {
  type AccountCopy,
  assertRemovableCode,
  extractErrorMessage,
  loadRecoveryCopies,
  removeRecoveryCode,
  requireKeys,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { useState } from "react";
import { getProtectedApi } from "../api";

const logger = createLogger("tui");

/** Removes the recovery code that was on the screen. A newer one from another device stays. */
export function useRemoveRecoveryCode(onRemoved: () => void) {
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async (shown: Pick<AccountCopy, "id">) => {
    if (isRemoving) return;
    setError(null);
    setIsRemoving(true);
    try {
      const api = getProtectedApi();
      const account = requireKeys(await api.getAccount());
      assertRemovableCode(account, await loadRecoveryCopies(api, account.publicKey));
      await removeRecoveryCode(api, shown);
      trackEvent("recovery_code_removed");
      onRemoved();
    } catch (err) {
      logger.error("Could not remove the recovery code:", err);
      setError(extractErrorMessage(err));
      setIsRemoving(false);
    }
  };

  return { remove, isRemoving, error };
}
