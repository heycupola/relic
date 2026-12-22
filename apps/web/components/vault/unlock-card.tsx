"use client";

import { cn } from "@repo/ui/lib/utils";
import { Eye, EyeOff, LoaderCircle, LockKeyhole } from "lucide-react";
import { useId, useState } from "react";
import { DotIcon } from "@/components/dot-icon";
import { dashboardInput, DashboardCard } from "@/components/dashboard/primitives";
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
      bodyClassName="grid grid-cols-1 p-0 sm:p-0 md:grid-cols-[minmax(0,1fr)_19rem]"
    >
      <div className="space-y-5 p-5 sm:p-6 md:py-9">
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
                className={cn(dashboardInput, "min-h-11 pe-11")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Hide master password" : "Show master password"}
                aria-pressed={showPassword}
                className={`absolute inset-y-0 end-0 grid w-11 place-items-center text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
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
            className={`inline-flex w-full items-center justify-center gap-2 min-h-11 px-5 text-sm sm:w-auto ${primaryButton}`}
          >
            {unlocking ? (
              <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <LockKeyhole className="size-4" aria-hidden="true" />
            )}
            {unlocking ? "Unlocking…" : "Unlock vault"}
          </button>
        </form>
      </div>

      <div className="flex flex-col gap-6 border-border bg-muted/30 p-5 max-md:border-t sm:p-6 md:border-s md:py-9">
        <DotIcon name="vault" />
        <ul className="space-y-3 text-[13px] leading-5 text-foreground/65">
          <li>
            Your master password never leaves this browser. The unlocked key lives in memory only.
          </li>
          <li>
            Locks automatically after {vaultIdleLabel(idleTimeoutMs)} without activity, or when you
            close the tab.
          </li>
          <li>Secrets are decrypted locally with WebCrypto. The server only stores ciphertext.</li>
        </ul>
      </div>
    </DashboardCard>
  );
}
