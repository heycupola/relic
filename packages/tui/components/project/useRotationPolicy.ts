import { extractErrorMessage } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import { useState } from "react";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { parsePolicyInput } from "../../utils/rotation";

/** The environment or secret whose rotation policy is being set. */
export interface PolicyTarget {
  type: "env" | "secret";
  id: string;
  name: string;
  rotateEveryDays?: number;
}

interface UseRotationPolicyOptions {
  setEnvRotationPolicy: (id: string, rotateEveryDays: number | null) => Promise<unknown>;
  setSecretRotationPolicy: (id: string, rotateEveryDays: number | null) => Promise<unknown>;
}

/** Why a typed policy cannot be saved, or null. */
export function policyProblem(input: string): string | null {
  const parsed = parsePolicyInput(input);
  return parsed.ok ? null : parsed.error;
}

/**
 * Setting how often an environment or a secret has to be rotated. The dialog stays open until the
 * policy is saved: a refused one leaves its reason in the dialog.
 */
export function useRotationPolicy({
  setEnvRotationPolicy,
  setSecretRotationPolicy,
}: UseRotationPolicyOptions) {
  const { showProgress, showSuccess, cancelTask } = useTaskQueue();
  const [target, setTarget] = useState<PolicyTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const open = (next: PolicyTarget) => {
    setError(null);
    setTarget(next);
  };

  const close = () => {
    if (!isSaving) setTarget(null);
  };

  const clearError = () => setError(null);

  const save = async (input: string) => {
    if (isSaving || !target) return;
    const parsed = parsePolicyInput(input);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const { rotateEveryDays } = parsed;
    if (rotateEveryDays === (target.rotateEveryDays ?? null)) {
      setTarget(null);
      return;
    }
    const { type, id, name } = target;
    const label = type === "env" ? `environment "${name}"` : name;
    setIsSaving(true);
    showProgress(`Updating rotation policy for ${label}...`);
    try {
      await (type === "env"
        ? setEnvRotationPolicy(id, rotateEveryDays)
        : setSecretRotationPolicy(id, rotateEveryDays));
    } catch (failure) {
      // The dialog is still open, so the reason goes in it and not in the toast.
      cancelTask();
      setError(extractErrorMessage(failure));
      return;
    } finally {
      setIsSaving(false);
    }
    trackEvent("rotation_policy_updated", { target: type, cleared: rotateEveryDays === null });
    showSuccess(
      rotateEveryDays === null
        ? `Rotation policy cleared for ${label}`
        : `${label} rotates every ${rotateEveryDays}d`,
    );
    setTarget(null);
  };

  return { target, error, isSaving, open, close, clearError, save };
}
