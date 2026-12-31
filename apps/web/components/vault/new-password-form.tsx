"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Circle } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { dashboardInput } from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { primaryButton } from "@/lib/styles";
import { PasswordInput } from "./password-input";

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

interface NewPasswordFormProps {
  label: string;
  submitLabel: string;
  busyLabel: string;
  busy: boolean;
  error: string;
  onSubmit: (password: string) => void;
  /** A second button. It stands before the submit button, or under it on a phone. */
  children?: ReactNode;
  className?: string;
}

/** Asks for a new master password, twice, and shows what it still needs. */
export function NewPasswordForm({
  label,
  submitLabel,
  busyLabel,
  busy,
  error,
  onSubmit,
  children,
  className,
}: NewPasswordFormProps) {
  const { t } = useI18n();
  const passwordId = useId();
  const confirmId = useId();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [shown, setShown] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit =
    REQUIREMENTS.every((requirement) => requirement.test(password)) && confirm === password;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit && !busy) onSubmit(password);
      }}
      className={cn("space-y-5", className)}
    >
      <div className="space-y-1.5">
        <label htmlFor={passwordId} className="block text-sm text-foreground/70">
          {label}
        </label>
        <PasswordInput
          id={passwordId}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          shown={shown}
          onShownChange={setShown}
          autoComplete="new-password"
          autoFocus
          disabled={busy}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <label htmlFor={confirmId} className="block text-sm text-foreground/70">
            {t("vault.confirmPassword")}
          </label>
          {mismatch && (
            <p id={`${confirmId}-hint`} className="text-xs text-red-700 dark:text-red-400">
              {t("vault.passwordMismatch")}
            </p>
          )}
        </div>
        <input
          id={confirmId}
          type={shown ? "text" : "password"}
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          autoComplete="new-password"
          autoCapitalize="off"
          spellCheck={false}
          disabled={busy}
          aria-invalid={mismatch}
          aria-describedby={mismatch ? `${confirmId}-hint` : undefined}
          className={cn(dashboardInput, "min-h-11")}
        />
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
                <Check className="size-3.5 text-green-700 dark:text-green-400" aria-hidden="true" />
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

      <div className="flex flex-col gap-3 sm:flex-row-reverse sm:justify-end">
        <button
          type="submit"
          disabled={!canSubmit || busy}
          aria-busy={busy}
          className={`inline-flex min-h-11 items-center justify-center gap-2 px-5 text-sm ${primaryButton}`}
        >
          {busy && <DotSpinner shape="lock" />}
          {busy ? busyLabel : submitLabel}
        </button>
        {children}
      </div>
    </form>
  );
}
