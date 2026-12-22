"use client";

import { cn } from "@repo/ui/lib/utils";
import { Eye, EyeOff, LoaderCircle, LockKeyhole } from "lucide-react";
import { useId, useState } from "react";
import { dashboardInput } from "@/components/dashboard/primitives";
import { Seal } from "@/components/seal";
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
    <section
      aria-labelledby={`${inputId}-title`}
      className="ph-no-capture dark stage stage-glow flex flex-1 flex-col justify-center lg:min-h-[34rem]"
    >
      <Seal
        parted={unlocking}
        className="pointer-events-none absolute -end-24 -top-28 -z-10 w-[24rem] max-lg:opacity-55 lg:top-1/2 lg:-end-10 lg:w-[36rem] lg:-translate-y-1/2 xl:end-0"
      />
      <div className="max-w-[31rem] space-y-6 px-5 py-10 sm:px-10 lg:py-14">
        <div className="space-y-3">
          <h2
            id={`${inputId}-title`}
            className="font-display text-3xl leading-[1.1] tracking-[-0.035em] text-balance wrap-anywhere [font-stretch:112%] [font-weight:480] sm:text-4xl"
          >
            Unlock {projectName}
          </h2>
          <p className="leading-relaxed text-pretty text-foreground/75">
            Enter your master password to decrypt this project in your browser.
          </p>
        </div>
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
                className={cn(
                  dashboardInput,
                  "min-h-12 border-white/15 bg-black/35 pe-11 backdrop-blur-md",
                )}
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
            className={`inline-flex w-full items-center justify-center gap-2 min-h-12 px-6 text-[0.9375rem] sm:w-auto ${primaryButton}`}
          >
            {unlocking ? (
              <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <LockKeyhole className="size-4" aria-hidden="true" />
            )}
            {unlocking ? "Unlocking…" : "Unlock vault"}
          </button>
        </form>

        <ul className="space-y-2 border-t border-white/10 pt-6 text-[13px] leading-5 text-foreground/65">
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
    </section>
  );
}
