"use client";

import { cn } from "@repo/ui/lib/utils";
import { Eye, EyeOff, LoaderCircle, LockKeyhole } from "lucide-react";
import { useId, useState } from "react";
import { dashboardInput } from "@/components/dashboard/primitives";
import { DotField } from "@/components/dots";
import { ContentArt } from "@/components/hero-art/content-art";
import { StatusBox } from "@/components/status-box";
import type { VaultLockReason, VaultUnlockResult } from "@/hooks/useVaultSession";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";

interface UnlockCardProps {
  unlocking: boolean;
  lockReason: VaultLockReason | null;
  idleTimeoutMs: number;
  onUnlock: (password: string) => Promise<VaultUnlockResult>;
}

/** Holds the place of the unlock form, which a project always opens with. */
export function UnlockSkeleton() {
  return (
    <div
      data-fill
      aria-hidden="true"
      className="grid flex-1 bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
    >
      <div className="max-w-[33rem] space-y-6 self-center px-5 py-10 motion-safe:animate-pulse sm:px-6 lg:py-14 lg:pe-12">
        <div className="h-9 w-64 max-w-full bg-muted" />
        <div className="space-y-4">
          <div className="h-[4.625rem] w-full bg-muted/70" />
          <div className="h-12 w-full bg-muted/70 sm:w-40" />
        </div>
        <div className="h-[5.5rem] border-t border-border" />
      </div>
      <div className="min-h-[32rem] border-s border-border max-lg:hidden" />
    </div>
  );
}

export function UnlockCard({ unlocking, lockReason, idleTimeoutMs, onUnlock }: UnlockCardProps) {
  const { t } = useI18n();
  const duration = useFormat().formatDuration(idleTimeoutMs);
  const inputId = useId();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || unlocking) return;

    setError(null);
    const result = await onUnlock(password);
    setPassword("");
    if (!result.ok) {
      setError(result.error ?? "vault.errorUnlock");
    }
  };

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      data-fill
      className="ph-no-capture grid flex-1 bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
    >
      <div className="max-w-[33rem] space-y-6 self-center px-5 py-10 sm:px-6 lg:py-14 lg:pe-12">
        <h2
          id={`${inputId}-title`}
          className="text-2xl leading-tight font-medium tracking-tight text-balance sm:text-3xl"
        >
          {t("vault.unlockTitle")}
        </h2>
        {lockReason === "idle" && (
          <StatusBox variant="info">{t("vault.lockedIdle", { duration })}</StatusBox>
        )}
        {lockReason === "key_changed" && (
          <StatusBox variant="warning">{t("vault.lockedKey")}</StatusBox>
        )}

        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="block text-sm text-foreground/70">
              {t("vault.masterPassword")}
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
                aria-invalid={error !== null}
                aria-describedby={error ? `${inputId}-error` : undefined}
                className={cn(dashboardInput, "min-h-12 pe-11")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={t(showPassword ? "vault.hidePassword" : "vault.showPassword")}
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
              {t(error)}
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
            {t(unlocking ? "vault.unlocking" : "vault.unlock")}
          </button>
        </form>

        <ul className="space-y-2 border-t border-border pt-6 text-[13px] leading-5 text-foreground/65">
          <li>{t("vault.notePassword")}</li>
          <li>{t("vault.noteLock", { duration })}</li>
        </ul>
      </div>
      <div className="relative grid min-h-[32rem] place-items-center overflow-hidden border-s border-border max-lg:hidden">
        <DotField className="opacity-60" />
        <ContentArt artwork="safe" className="w-[min(26rem,80%)]" />
      </div>
    </section>
  );
}
