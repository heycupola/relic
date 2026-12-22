"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Circle, Eye, EyeOff, LoaderCircle, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { dashboardInput, DashboardCard } from "@/components/dashboard/primitives";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { vaultErrorMessage } from "@/lib/vault-errors";
import { focusRing, primaryButton } from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";

const REQUIREMENTS = [
  { label: "vault.ruleLength", test: (value: string) => value.length >= 8 },
  { label: "vault.ruleUpper", test: (value: string) => /[A-Z]/.test(value) },
  { label: "vault.ruleLower", test: (value: string) => /[a-z]/.test(value) },
  { label: "vault.ruleNumber", test: (value: string) => /[0-9]/.test(value) },
  {
    label: "vault.ruleSpecial",
    test: (value: string) => /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(value),
  },
] as const satisfies { label: MessageKey; test: (value: string) => boolean }[];

interface MasterPasswordSetupProps {
  onCreate: (password: string) => Promise<VaultUserKeys>;
  onCreated?: (password: string, keys: VaultUserKeys) => Promise<void> | void;
}

/**
 * First-time key setup for accounts that have not used the CLI.
 * Generates RSA keys in the browser, protects the private key with Argon2id + AES-GCM,
 * and sends only the encrypted payload to the server.
 */
export function MasterPasswordSetup({ onCreate, onCreated }: MasterPasswordSetupProps) {
  const { t } = useI18n();
  const passwordId = useId();
  const confirmId = useId();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const valid = REQUIREMENTS.every((requirement) => requirement.test(password));
  const matches = confirm.length > 0 && confirm === password;
  const canSubmit = valid && matches && !busy;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;

    setBusy(true);
    setError("");

    let keys: VaultUserKeys;
    try {
      keys = await onCreate(password);
    } catch (err) {
      setError(vaultErrorMessage(err, t("vault.errorKeys")));
      setBusy(false);
      return;
    }

    setPassword("");
    setConfirm("");
    setBusy(false);

    if (onCreated) {
      try {
        await onCreated(password, keys);
      } catch {
        // The keys exist now; the unlock screen lets the user retry with the same password.
      }
    }
  };

  return (
    <DashboardCard
      title={t("vault.keysTitle")}
      description={t("vault.keysDescription")}
      className="ph-no-capture"
      footer={
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
          {t("vault.keysNote")}
        </span>
      }
    >
      <form onSubmit={(event) => void handleSubmit(event)} className="max-w-xl space-y-5">
        <div className="space-y-1.5">
          <label htmlFor={passwordId} className="block text-sm text-foreground/70">
            {t("vault.masterPassword")}
          </label>
          <div className="relative">
            <input
              id={passwordId}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy}
              className={cn(dashboardInput, "min-h-11 pe-11")}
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

        <div className="space-y-1.5">
          <label htmlFor={confirmId} className="block text-sm text-foreground/70">
            {t("vault.confirmPassword")}
          </label>
          <input
            id={confirmId}
            type={showPassword ? "text" : "password"}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="new-password"
            autoCapitalize="off"
            spellCheck={false}
            disabled={busy}
            aria-invalid={confirm.length > 0 && !matches}
            aria-describedby={confirm.length > 0 && !matches ? `${confirmId}-hint` : undefined}
            className={cn(dashboardInput, "min-h-11")}
          />
          {confirm.length > 0 && !matches && (
            <p id={`${confirmId}-hint`} className="text-xs text-red-700 dark:text-red-400">
              {t("vault.passwordMismatch")}
            </p>
          )}
        </div>

        <ul className="grid grid-cols-1 gap-1.5 bg-muted/40 p-4 sm:grid-cols-2">
          {REQUIREMENTS.map((requirement) => {
            const met = requirement.test(password);
            return (
              <li
                key={requirement.label}
                className={`flex items-center gap-1.5 text-xs ${
                  met ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {met ? (
                  <Check
                    className="size-3.5 text-green-700 dark:text-green-400"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle className="size-3.5 text-foreground/25" aria-hidden="true" />
                )}
                {t(requirement.label)}
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          aria-busy={busy}
          className={`inline-flex w-full items-center justify-center gap-2 min-h-11 px-5 text-sm sm:w-auto ${primaryButton}`}
        >
          {busy && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
          {t(busy ? "vault.creatingKeys" : "vault.createPassword")}
        </button>
      </form>
    </DashboardCard>
  );
}
