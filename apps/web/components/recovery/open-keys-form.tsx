"use client";

import { Fingerprint } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { dashboardInput, SegmentedTabs } from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { PasswordInput } from "@/components/vault/password-input";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { usePasskeySupport } from "@/lib/passkeys";
import { getPasskeyPrf } from "@/lib/passkey-unlock";
import {
  type OpenedKey,
  openErrorKey,
  openWithPasskey,
  openWithPassword,
  openWithRecoveryCode,
} from "@/lib/recovery";
import { primaryButton, secondaryButton } from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";

type Way = OpenedKey["openedWith"];

interface OpenKeysFormProps {
  keys: VaultUserKeys;
  methods: Pick<UnlockMethods, "recoveryCode" | "passkeys" | "passwordIsCode">;
  submitLabel: string;
  /** Gets the open private key. Hold it in memory only. When it throws, the form says so. */
  onOpen: (opened: OpenedKey) => Promise<void> | void;
  onBusyChange?: (busy: boolean) => void;
  onCancel?: () => void;
  cancelLabel?: string;
  /** A button of the page beside the form's own, instead of `onCancel`. */
  otherAction?: ReactNode;
}

/**
 * Opens the private key of the account in this page, with whatever the account has: a passkey,
 * the master password or the recovery code. It has no heading and is not a dialog.
 */
export function OpenKeysForm({
  keys,
  methods,
  submitLabel,
  onOpen,
  onBusyChange,
  onCancel,
  cancelLabel,
  otherAction,
}: OpenKeysFormProps) {
  const { t } = useI18n();
  const inputId = useId();
  const passkeysSupported = usePasskeySupport();
  const [picked, setPicked] = useState<Way | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const prompt = useRef<AbortController | null>(null);

  // A passkey prompt must not outlive the form that asked for it.
  useEffect(() => () => prompt.current?.abort(), []);

  const ways: { value: Way; label: string }[] = [
    ...(methods.passkeys.length > 0 && passkeysSupported !== false
      ? [{ value: "passkey" as const, label: t("recovery.passkey") }]
      : []),
    ...(methods.passwordIsCode
      ? []
      : [{ value: "password" as const, label: t("vault.masterPassword") }]),
    ...(methods.recoveryCode
      ? [{ value: "recovery_code" as const, label: t("recovery.code") }]
      : []),
  ];
  const way = ways.find((option) => option.value === picked)?.value ?? ways[0]!.value;

  const pick = (next: Way) => {
    setPicked(next);
    setValue("");
    setError(null);
  };

  const open = async (): Promise<OpenedKey> => {
    if (way === "passkey") {
      prompt.current = new AbortController();
      const result = await getPasskeyPrf(methods.passkeys, prompt.current.signal);
      return openWithPasskey(keys, methods, result);
    }
    return way === "password"
      ? openWithPassword(keys, methods, value)
      : openWithRecoveryCode(keys, methods, value);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (way !== "passkey" && !value)) return;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      await onOpen(await open());
    } catch (failure) {
      setError(openErrorKey(failure));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  };

  return (
    <form className="ph-no-capture space-y-5" onSubmit={(event) => void handleSubmit(event)}>
      {ways.length > 1 && (
        <fieldset disabled={busy} className="-mx-3">
          <SegmentedTabs
            label={t("settings.recovery.openWith")}
            value={way}
            onChange={pick}
            options={ways}
          />
        </fieldset>
      )}
      {way === "password" && (
        <div className="space-y-1.5">
          <label
            htmlFor={inputId}
            className={ways.length > 1 ? "sr-only" : "block text-sm text-foreground/70"}
          >
            {t("vault.masterPassword")}
          </label>
          <PasswordInput
            id={inputId}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoComplete="current-password"
            disabled={busy}
            aria-invalid={!!error}
            aria-describedby={error ? `${inputId}-error` : undefined}
          />
          {error && (
            <p
              id={`${inputId}-error`}
              role="alert"
              className="text-sm text-red-700 dark:text-red-400"
            >
              {t(error)}
            </p>
          )}
        </div>
      )}
      {way === "recovery_code" && (
        <div className="space-y-1.5">
          <label
            htmlFor={inputId}
            className={ways.length > 1 ? "sr-only" : "block text-sm text-foreground/70"}
          >
            {t("recovery.code")}
          </label>
          <textarea
            id={inputId}
            dir="ltr"
            rows={2}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            disabled={busy}
            aria-invalid={!!error}
            aria-describedby={error ? `${inputId}-error` : undefined}
            className={`${dashboardInput} resize-none font-mono`}
          />
          {error && (
            <p
              id={`${inputId}-error`}
              role="alert"
              className="text-sm text-red-700 dark:text-red-400"
            >
              {t(error)}
            </p>
          )}
        </div>
      )}
      {error && way === "passkey" && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {t(error)}
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row-reverse sm:justify-end">
        <button
          type="submit"
          disabled={busy || (way !== "passkey" && !value)}
          aria-busy={busy}
          className={`inline-flex min-h-11 items-center justify-center gap-2 px-5 text-sm ${primaryButton}`}
        >
          {busy ? (
            <DotSpinner shape="lock" />
          ) : (
            way === "passkey" && <Fingerprint className="size-4" aria-hidden="true" />
          )}
          {busy
            ? t(way === "passkey" ? "settings.passkeys.waiting" : "vault.unlocking")
            : way === "passkey"
              ? t("recovery.usePasskey")
              : submitLabel}
        </button>
        {otherAction}
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy && way !== "passkey"}
            className={`min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {cancelLabel ?? t("common.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
