"use client";

import { X } from "lucide-react";
import { useId, useState } from "react";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { RecoveryCodePanel } from "@/components/recovery/recovery-code-panel";
import { useDismissed } from "@/hooks/useDismissed";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { getPasskeyPrf } from "@/lib/passkey-unlock";
import {
  type OpenedKey,
  passkeyErrorKey,
  type PreparedRecoveryCode,
  prepareRecoveryCode,
} from "@/lib/recovery";
import { focusRing, rowActionButton } from "@/lib/styles";

export type OfferKind = "passkey" | "code";

const offerKey = (kind: OfferKind, userId: string) => `relic:unlock-offer-${kind}:${userId}`;

/** What to offer after an unlock, if anything. Decided once, so nothing appears later. */
export function useUnlockOffer(
  userId: string,
  methods: UnlockMethods,
): (openedWith: OpenedKey["openedWith"]) => OfferKind | null {
  const [passkeyDismissed] = useDismissed(offerKey("passkey", userId));
  const [codeDismissed] = useDismissed(offerKey("code", userId));

  return (openedWith) => {
    if (
      openedWith === "password" &&
      methods.passkeys.length === 0 &&
      !!methods.signInPasskeys?.length &&
      !passkeyDismissed
    ) {
      return "passkey";
    }
    return !methods.recoveryCode && !codeDismissed ? "code" : null;
  };
}

const row =
  "flex min-h-[4.25rem] flex-col gap-3 px-5 py-3 text-sm sm:flex-row sm:items-center sm:gap-4 sm:px-6";

interface UnlockNoticeProps {
  message: string;
  onClose: () => void;
}

export function UnlockNotice({ message, onClose }: UnlockNoticeProps) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-[4.25rem] items-center gap-4 bg-background px-5 py-3 text-sm sm:px-6">
      <p role="status" className="min-w-0 flex-1 text-foreground/75">
        {message}
      </p>
      <CloseButton label={t("common.close")} onClick={onClose} />
    </div>
  );
}

function CloseButton({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`-me-3 grid size-11 shrink-0 place-items-center text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 ${focusRing}`}
    >
      <X className="size-4" aria-hidden="true" />
    </button>
  );
}

interface UnlockOfferProps {
  kind: OfferKind;
  user: { id: string; email: string };
  publicKey: string;
  methods: UnlockMethods;
  accountKey: () => OpenedKey | null;
  onClose: () => void;
}

/** One quiet line over the open vault. Its result takes its place, so the secrets don't move. */
export function UnlockOffer({
  kind,
  user,
  publicKey,
  methods,
  accountKey,
  onClose,
}: UnlockOfferProps) {
  const { t } = useI18n();
  const titleId = useId();
  const [, dismiss] = useDismissed(offerKey(kind, user.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [done, setDone] = useState<MessageKey | null>(null);
  const [prepared, setPrepared] = useState<PreparedRecoveryCode | null>(null);

  const savePasskey = async () => {
    const opened = accountKey();
    if (!opened) return onClose();
    const result = await getPasskeyPrf(methods.signInPasskeys ?? []);
    if (result.status !== "ok") {
      setError(passkeyErrorKey(result));
      if (result.status === "unsupported") dismiss();
      return;
    }
    try {
      await methods.savePasskey(opened.privateKey, result);
      setDone("recovery.passkeySaved");
    } catch {
      setError("recovery.errorSavePasskey");
    }
  };

  const createCode = async () => {
    const opened = accountKey();
    if (!opened) return onClose();
    try {
      setPrepared(await prepareRecoveryCode(opened.privateKey, publicKey));
    } catch {
      setError("recovery.errorSaveCode");
    }
  };

  const saveCode = async () => {
    const opened = accountKey();
    if (!opened || !prepared) return onClose();
    setBusy(true);
    setError(null);
    try {
      await methods.saveRecoveryCode(opened, prepared);
      setPrepared(null);
      setDone("recovery.codeSaved");
    } catch {
      setError("recovery.errorSaveCode");
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    await (kind === "passkey" ? savePasskey() : createCode());
    setBusy(false);
  };

  return (
    <div className="relative bg-background">
      <div className={done ? `${row} invisible` : row} aria-hidden={done ? true : undefined}>
        <p
          role={error && !prepared ? "alert" : undefined}
          className={
            error && !prepared
              ? "min-w-0 flex-1 text-pretty text-red-700 dark:text-red-400"
              : "min-w-0 flex-1 text-pretty text-foreground/75"
          }
        >
          {t(
            error && !prepared
              ? error
              : kind === "passkey"
                ? "recovery.offerPasskey"
                : "recovery.offerCode",
          )}
        </p>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void start()}
            disabled={busy || !!done}
            aria-busy={busy}
            className={rowActionButton}
          >
            {busy && !prepared && <DotSpinner shape="lock" />}
            {t(kind === "passkey" ? "recovery.usePasskey" : "recovery.createCode")}
          </button>
          <CloseButton
            label={t("recovery.notNow")}
            disabled={busy || !!done}
            onClick={() => {
              dismiss();
              onClose();
            }}
          />
        </div>
      </div>
      {done && (
        <div className="absolute inset-0 flex items-center gap-4 px-5 text-sm sm:px-6">
          <p role="status" className="min-w-0 flex-1 text-foreground/75">
            {t(done)}
          </p>
          <CloseButton label={t("common.close")} onClick={onClose} />
        </div>
      )}

      <Dialog
        open={prepared !== null}
        onClose={() => setPrepared(null)}
        closeOnBackdrop={false}
        labelledBy={titleId}
      >
        {prepared && (
          <div className="space-y-5 p-5">
            <div className="space-y-1.5">
              <h2 id={titleId} className="text-lg font-medium tracking-tight">
                {t("recovery.codeTitle")}
              </h2>
              <p className="text-sm leading-relaxed text-foreground/70">{t("recovery.codeText")}</p>
            </div>
            <RecoveryCodePanel
              code={prepared.code}
              email={user.email}
              onConfirm={saveCode}
              confirmLabel={t("recovery.finish")}
              busyLabel={t("settings.saving")}
              busy={busy}
              error={error && t(error)}
              onCancel={() => {
                setPrepared(null);
                setError(null);
              }}
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}
