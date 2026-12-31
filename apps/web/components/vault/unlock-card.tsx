"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowLeft, Fingerprint, LockKeyhole } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { CommandLine, dashboardInput } from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { DotField } from "@/components/dots";
import { ContentArt } from "@/components/hero-art/content-art";
import { StatusBox } from "@/components/status-box";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import type { VaultLockReason, VaultUnlockResult } from "@/hooks/useVaultSession";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { canUsePasskeys, getPasskeyPrf } from "@/lib/passkey-unlock";
import {
  type OpenedKey,
  openWithPasskey,
  openWithPassword,
  openWithRecoveryCode,
} from "@/lib/recovery";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";
import { NewPasswordForm } from "./new-password-form";
import { PasswordInput } from "./password-input";

const bigButton =
  "inline-flex w-full items-center justify-center gap-2 min-h-12 px-6 text-[0.9375rem]";
const textButton = `-ms-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-foreground/70 underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50 ${focusRing}`;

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
          <div className="h-12 w-full bg-muted/70" />
        </div>
        <div className="h-[5.5rem] border-t border-border" />
      </div>
      <div className="min-h-[32rem] border-s border-border max-lg:hidden" />
    </div>
  );
}

function UnlockFrame({
  title,
  titleId,
  children,
}: {
  title: string;
  titleId: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={titleId}
      data-fill
      className="ph-no-capture grid flex-1 bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
    >
      <div className="w-full max-w-[33rem] space-y-6 self-center px-5 py-10 sm:px-6 lg:py-14 lg:pe-12">
        <h2
          id={titleId}
          className="text-2xl leading-tight font-medium tracking-tight text-balance sm:text-3xl"
        >
          {title}
        </h2>
        {children}
      </div>
      <div className="relative grid min-h-[32rem] place-items-center overflow-hidden border-s border-border max-lg:hidden">
        <DotField className="opacity-60" />
        <ContentArt artwork="safe" className="w-[min(26rem,80%)]" />
      </div>
    </section>
  );
}

function ErrorText({ id, error }: { id?: string; error: MessageKey | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <p id={id} role="alert" className="text-sm text-red-700 dark:text-red-400">
      {t(error)}
    </p>
  );
}

type Way = "passkey" | "password" | "code";

interface UnlockCardProps {
  userKeys: VaultUserKeys;
  methods: UnlockMethods;
  unlocking: boolean;
  lockReason: VaultLockReason | null;
  idleTimeoutMs: number;
  /** `forgot` is set when the person came here without their password. */
  onUnlock: (
    open: () => Promise<OpenedKey>,
    options: { forgot: boolean },
  ) => Promise<VaultUnlockResult>;
}

export function UnlockCard({
  userKeys,
  methods,
  unlocking,
  lockReason,
  idleTimeoutMs,
  onUnlock,
}: UnlockCardProps) {
  const { t } = useI18n();
  const duration = useFormat().formatDuration(idleTimeoutMs);
  const titleId = useId();
  const inputId = useId();
  const [forgot, setForgot] = useState(false);
  const [input, setInput] = useState("");
  const [failure, setFailure] = useState<{ way: Way; error: MessageKey } | null>(null);
  const [pending, setPending] = useState<Way | null>(null);

  const hasPasskey = methods.passkeys.length > 0 && canUsePasskeys();
  const { passwordIsCode } = methods;
  // Without a master password, the code is what the first form asks for already.
  const asksForCode = forgot ? !!methods.recoveryCode && !passwordIsCode : passwordIsCode;
  const inputWay: Way = asksForCode ? "code" : "password";

  const open = async (way: Way, openKey: () => Promise<OpenedKey>) => {
    if (unlocking) return;
    setFailure(null);
    setPending(way);
    const result = await onUnlock(openKey, { forgot });
    setPending(null);
    if (!result.ok) {
      setFailure({ way, error: result.error });
      // A long code is worth correcting. A hidden password is quicker to type again.
      if (way === "password") setInput("");
    }
  };

  const openPasskey = () => {
    const hints = methods.passkeys.map(({ credentialId }) => ({
      credentialId,
      transports: methods.signInPasskeys?.find((key) => key.credentialId === credentialId)
        ?.transports,
    }));
    void open("passkey", async () =>
      openWithPasskey(userKeys, methods, await getPasskeyPrf(hints)),
    );
  };

  const show = (next: boolean) => {
    setForgot(next);
    setInput("");
    setFailure(null);
  };

  const inputError = failure && failure.way !== "passkey" ? failure.error : null;
  const inputProps = {
    id: inputId,
    value: input,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setInput(event.target.value),
    autoFocus: !hasPasskey || forgot,
    disabled: unlocking,
    "aria-invalid": inputError !== null,
    "aria-describedby": inputError ? `${inputId}-error` : undefined,
  };

  const passkeyButton = hasPasskey && (
    <div className="space-y-3">
      <button
        type="button"
        autoFocus={!forgot}
        onClick={openPasskey}
        disabled={unlocking}
        aria-busy={pending === "passkey"}
        className={cn(bigButton, forgot && asksForCode ? secondaryButton : primaryButton)}
      >
        {pending === "passkey" ? (
          <DotSpinner shape="lock" />
        ) : (
          <Fingerprint className="size-4" aria-hidden="true" />
        )}
        {t(pending === "passkey" ? "vault.unlocking" : "recovery.unlockPasskey")}
      </button>
      <ErrorText error={failure?.way === "passkey" ? failure.error : null} />
    </div>
  );

  const form = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!input.trim()) return;
        void open(inputWay, () =>
          asksForCode
            ? openWithRecoveryCode(userKeys, methods, input)
            : openWithPassword(userKeys, methods, input),
        );
      }}
      className="space-y-4"
    >
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-sm text-foreground/70">
          {t(asksForCode ? "recovery.code" : "vault.masterPassword")}
        </label>
        {asksForCode ? (
          <input
            {...inputProps}
            type="text"
            dir="ltr"
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className={cn(
              dashboardInput,
              "min-h-12 font-mono placeholder:text-foreground/25 sm:text-[13px]",
            )}
          />
        ) : (
          <PasswordInput {...inputProps} autoComplete="current-password" className="min-h-12" />
        )}
      </div>
      <ErrorText id={`${inputId}-error`} error={inputError} />
      <button
        type="submit"
        disabled={!input.trim() || unlocking}
        aria-busy={unlocking && pending !== "passkey"}
        className={cn(bigButton, hasPasskey && !forgot ? secondaryButton : primaryButton)}
      >
        {unlocking && pending !== "passkey" ? (
          <DotSpinner shape="lock" />
        ) : (
          <LockKeyhole className="size-4" aria-hidden="true" />
        )}
        {t(unlocking && pending !== "passkey" ? "vault.unlocking" : "vault.unlock")}
      </button>
    </form>
  );

  const divider = (
    <div className="flex items-center gap-4 text-sm text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {t("recovery.or")}
      <span className="h-px flex-1 bg-border" />
    </div>
  );

  if (forgot) {
    return (
      <UnlockFrame
        titleId={titleId}
        title={t(passwordIsCode ? "recovery.lostTitle" : "recovery.recoverTitle")}
      >
        <p className="text-sm leading-relaxed text-foreground/70">
          {asksForCode || hasPasskey ? t("recovery.recoverText") : t("recovery.noCode")}
        </p>
        {asksForCode && form}
        {asksForCode && hasPasskey && divider}
        {passkeyButton}
        <div className="space-y-3 border-t border-border pt-6 text-sm leading-relaxed text-foreground/70">
          <p>{t("recovery.otherDevice")}</p>
          <CommandLine command="relic password reset" />
          <p>{t("recovery.nothingLeft")}</p>
        </div>
        <button
          type="button"
          onClick={() => show(false)}
          disabled={unlocking}
          className={textButton}
        >
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
          {t("common.back")}
        </button>
      </UnlockFrame>
    );
  }

  return (
    <UnlockFrame titleId={titleId} title={t("vault.unlockTitle")}>
      {lockReason === "idle" && (
        <StatusBox variant="info">{t("vault.lockedIdle", { duration })}</StatusBox>
      )}
      {lockReason === "key_changed" && (
        <StatusBox variant="warning">{t("vault.lockedKey")}</StatusBox>
      )}
      {passkeyButton}
      {hasPasskey && divider}
      <div className="space-y-2">
        {form}
        <button
          type="button"
          onClick={() => show(true)}
          disabled={unlocking}
          className={textButton}
        >
          {t(passwordIsCode ? "recovery.lost" : "recovery.forgot")}
        </button>
      </div>
      <ul className="space-y-2 border-t border-border pt-6 text-[13px] leading-5 text-foreground/65">
        <li>{t(passwordIsCode ? "recovery.noteCode" : "vault.notePassword")}</li>
        <li>{t("vault.noteLock", { duration })}</li>
      </ul>
    </UnlockFrame>
  );
}

interface ResetPasswordCardProps {
  /** Rejects when the new password was not saved. */
  onReset: (password: string) => Promise<void>;
  onSkip: () => void;
}

/** Follows an unlock without the master password. */
export function ResetPasswordCard({ onReset, onSkip }: ResetPasswordCardProps) {
  const { t } = useI18n();
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <UnlockFrame titleId={titleId} title={t("recovery.resetTitle")}>
      <p className="text-sm leading-relaxed text-foreground/70">{t("recovery.resetText")}</p>
      <NewPasswordForm
        label={t("recovery.newPassword")}
        submitLabel={t("recovery.savePassword")}
        busyLabel={t("settings.saving")}
        busy={busy}
        error={failed ? t("recovery.errorReset") : ""}
        onSubmit={async (password) => {
          setBusy(true);
          setFailed(false);
          try {
            await onReset(password);
          } catch {
            setFailed(true);
            setBusy(false);
          }
        }}
      >
        <button
          type="button"
          onClick={onSkip}
          disabled={busy}
          className={`min-h-11 px-5 text-sm ${secondaryButton}`}
        >
          {t("recovery.notNow")}
        </button>
      </NewPasswordForm>
    </UnlockFrame>
  );
}
