import {
  activateRecoveryCode,
  extractErrorMessage,
  matchesRecoveryCodeGroup,
  openWithThisDevice,
  pickGroupsToConfirm,
  type PreparedRecoveryCode,
  prepareRecoveryCode,
  RecoveryCodeUnconfirmedError,
  recoveryCodeGroups,
  requireKeys,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { useCallback, useEffect, useRef, useState } from "react";
import { getProtectedApi } from "../api";
import { usePresence } from "./usePresence";

const logger = createLogger("tui");

const UNCONFIRMED =
  "Relic can't be reached. Keep this code and any older one: either can be valid. Enter tries again.";

export type NewRecoveryCodeStep = "making" | "failed" | "show" | "confirm" | "saving";

/**
 * A new recovery code, from making it to the person having typed two of its groups back. Only
 * then is it saved, so leaving at any step before keeps an older code valid.
 */
export function useNewRecoveryCode({
  onSaved,
  justUnlocked = false,
}: {
  onSaved: () => void;
  /** The person has typed the master password a moment ago, so the system need not ask. */
  justUnlocked?: boolean;
}) {
  const requirePresence = usePresence();
  const [step, setStep] = useState<NewRecoveryCodeStep>("making");
  const [error, setError] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<PreparedRecoveryCode | null>(null);
  const [asked, setAsked] = useState<[number, number]>([0, 1]);
  const mounted = useRef(true);

  const make = useCallback(async () => {
    setStep("making");
    setError(null);
    try {
      const account = requireKeys(await getProtectedApi().getAccount());
      const privateKey = await openWithThisDevice(account);
      if (!privateKey) throw new Error("This device can no longer open your secrets.");
      if (!justUnlocked) requirePresence();
      const next = await prepareRecoveryCode(privateKey, account.publicKey);
      if (!mounted.current) return;
      setPrepared(next);
      setAsked(pickGroupsToConfirm(next.code));
      setStep("show");
    } catch (err) {
      if (!mounted.current) return;
      logger.error("Could not make a recovery code:", err);
      setError(extractErrorMessage(err));
      setStep("failed");
    }
  }, [justUnlocked, requirePresence]);

  useEffect(() => {
    mounted.current = true;
    void make();
    return () => {
      mounted.current = false;
    };
  }, [make]);

  const proceed = () => {
    setError(null);
    setStep("confirm");
  };
  const back = () => {
    setError(null);
    setStep("show");
  };

  const confirm = async (typed: [string, string]) => {
    if (!prepared || step !== "confirm") return;
    const wrong = asked.find(
      (group, index) => !matchesRecoveryCodeGroup(typed[index] ?? "", prepared.code, group),
    );
    if (wrong !== undefined) {
      setError(`That is not group ${wrong + 1}. Press esc to see the code again.`);
      return;
    }
    setError(null);
    setStep("saving");
    try {
      const { replaced } = await activateRecoveryCode(getProtectedApi(), prepared);
      trackEvent("recovery_code_created", { replaced: replaced === true });
      onSaved();
    } catch (err) {
      // Enter tries again with the same code.
      logger.error("Could not save a recovery code:", err);
      if (!mounted.current) return;
      setError(
        err instanceof RecoveryCodeUnconfirmedError ? UNCONFIRMED : extractErrorMessage(err),
      );
      setStep("confirm");
    }
  };

  return {
    step,
    error,
    code: prepared?.code ?? null,
    groups: prepared ? recoveryCodeGroups(prepared.code) : [],
    asked,
    make,
    proceed,
    back,
    confirm,
  };
}

export type NewRecoveryCode = ReturnType<typeof useNewRecoveryCode>;
