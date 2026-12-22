"use client";

import { Eye, EyeOff, LoaderCircle, LockKeyhole, ShieldCheck, Timer } from "lucide-react";
import { useId, useState } from "react";
import { DashboardCard } from "@/components/dashboard/primitives";
import { StatusBox } from "@/components/status-box";
import {
  type VaultLockReason,
  type VaultUnlockResult,
  vaultIdleLabel,
} from "@/hooks/useVaultSession";
import { focusRing, primaryButton } from "@/lib/styles";

interface UnlockCardProps {
  projectName: string;
  unlocking: boolean;
  lockReason: VaultLockReason | null;
  idleTimeoutMs: number;
  onUnlock: (password: string) => Promise<VaultUnlockResult>;
}

export function UnlockCard({
  projectName,
  unlocking,
  lockReason,
  idleTimeoutMs,
  onUnlock,
}: UnlockCardProps) {
  const inputId = useId();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || unlocking) return;

    setError("");
    const result = await onUnlock(password);
    setPassword("");
    if (!result.ok) {
      setError(
        result.message ?? "Couldn't unlock the vault. Check your master password and try again.",
      );
    }
  };

  return (
    <DashboardCard
      title={`Unlock ${projectName}`}
      description="Enter your master password to decrypt this project in your browser."
      className="ph-no-capture"
      footer={
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          Secrets are decrypted locally with WebCrypto. The server only stores ciphertext.
        </span>
      }
    >
      <div className="space-y-4">
        {lockReason === "idle" && (
          <StatusBox variant="info">
            Vault locked after {vaultIdleLabel(idleTimeoutMs)} of inactivity. Unlock to continue.
          </StatusBox>
        )}
        {lockReason === "key_changed" && (
          <StatusBox variant="warning">
            The project key changed while this page was open. Unlock again to load the new key.
          </StatusBox>
        )}

        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="block text-sm text-foreground/70">
              Master password
            </label>
            <div className="relative">
              <input
                id={inputId}
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                autoCapitalize="off"
                spellCheck={false}
                autoFocus
                disabled={unlocking}
                aria-invalid={error.length > 0}
                aria-describedby={error ? `${inputId}-error` : undefined}
                className="w-full border border-border bg-background p-2.5 pr-11 text-sm text-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Hide master password" : "Show master password"}
                aria-pressed={showPassword}
                className={`absolute top-1/2 right-1.5 -translate-y-1/2 p-1.5 text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
              >
                {showPassword ? (
                  <EyeOff className="size-4" aria-hidden="true" />
                ) : (
                  <Eye className="size-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {error && (
            <p
              id={`${inputId}-error`}
              role="alert"
              className="text-sm text-red-700 dark:text-red-400"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!password || unlocking}
            aria-busy={unlocking}
            className={`inline-flex w-full items-center justify-center gap-2 p-2.5 text-sm sm:w-auto ${primaryButton}`}
          >
            {unlocking ? (
              <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <LockKeyhole className="size-4" aria-hidden="true" />
            )}
            {unlocking ? "Unlocking…" : "Unlock vault"}
          </button>
        </form>

        <ul className="space-y-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
          <li className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            Your master password never leaves this browser. The unlocked key lives in memory only.
          </li>
          <li className="flex items-start gap-2">
            <Timer className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            Locks automatically after {vaultIdleLabel(idleTimeoutMs)} without activity, or when you
            close the tab.
          </li>
        </ul>
      </div>
    </DashboardCard>
  );
}
