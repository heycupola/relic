"use client";

import { api, type Id } from "@repo/backend";
import { useMutation } from "convex/react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { OpenKeysForm } from "@/components/recovery/open-keys-form";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import { createPasskeyWithPrf, getPasskeyPrf, type PasskeyPrfResult } from "@/lib/passkey-unlock";
import {
  PASSKEY_NAME_LIMIT,
  passkeyMessageKey,
  usePasskeySupport,
  validPasskeyName,
} from "@/lib/passkeys";
import { OpenError, passkeyErrorKey } from "@/lib/recovery";
import {
  dangerButton,
  dialogForm,
  primaryButton,
  rowActionButton,
  rowDangerButton,
  secondaryButton,
} from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";
import { SettingsSection, dashboardInput, tone } from "./primitives";

type Edit = { action: "rename" | "remove"; id: string; label: string; opensSecrets?: boolean };

/** A passkey that is about to open the secrets. `prf` is null until the browser gives it. */
type Grant = {
  credentialId: string;
  prf: Extract<PasskeyPrfResult, { status: "ok" }> | null;
  isNew: boolean;
};

interface PasskeysCardProps {
  userId: string;
  keys: VaultUserKeys | null;
  methods: UnlockMethods;
}

export function PasskeysCard({ userId, keys, methods }: PasskeysCardProps) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const supported = usePasskeySupport();
  const { data, isPending, error, refetch } = authClient.useListPasskeys();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [grant, setGrant] = useState<Grant | null>(null);
  /** The passkey whose use for the secrets is changing. */
  const [switching, setSwitching] = useState<string | null>(null);
  const removeMethod = useMutation(api.unlockMethod.remove);

  // Never render another account's cached metadata during a session transition.
  const passkeys = data?.filter((key) => key.userId === userId) ?? [];
  const renaming = edit?.action === "rename";
  const invalidName = renaming && (!validPasskeyName(name) || name.trim() === edit.label);

  function openEdit(next: Edit | null) {
    setFailure(null);
    setNotice(null);
    setEdit(next);
    setName(next?.label ?? "");
  }

  async function add() {
    if (busy || !supported) return;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      const result = await createPasskeyWithPrf();
      if (result.status === "cancelled" || result.status === "failed") {
        setFailure(
          result.status === "failed" && result.error
            ? result.error
            : passkeyMessageKey(
                result.status === "cancelled" ? { name: "AbortError" } : null,
                "add",
              ),
        );
        return;
      }
      setNotice("settings.passkeys.added");
      if (keys && result.status !== "unsupported") {
        setGrant({
          credentialId: result.credentialId,
          prf: result.status === "ok" ? result : null,
          isNew: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy || invalidName || !edit) return;
    const { action } = edit;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      // Better Auth refreshes useListPasskeys after each successful operation. Removing a passkey
      // also takes away its access to the secrets.
      const result =
        action === "rename"
          ? await authClient.passkey.updatePasskey({ id: edit.id, name: name.trim() })
          : await authClient.passkey.deletePasskey({ id: edit.id });
      if (result.error || !result.data) {
        setFailure(passkeyMessageKey(result.error, action));
        return;
      }
      openEdit(null);
      setNotice(action === "remove" ? "settings.passkeys.removed" : "settings.passkeys.renamed");
    } catch (err) {
      setFailure(passkeyMessageKey(err, action));
    } finally {
      setBusy(false);
    }
  }

  /** Asks the passkey first: without its answer there is no reason to unlock anything. */
  async function allow(credentialId: string, transports?: string | null) {
    setSwitching(credentialId);
    setFailure(null);
    setNotice(null);
    const result = await getPasskeyPrf([{ credentialId, transports }]);
    setSwitching(null);
    if (result.status === "ok") setGrant({ credentialId, prf: result, isNew: false });
    else setFailure(passkeyErrorKey(result));
  }

  async function stop(credentialId: string, methodId: string) {
    setSwitching(credentialId);
    setFailure(null);
    setNotice(null);
    try {
      await removeMethod({ id: methodId as Id<"unlockMethod"> });
    } catch {
      setFailure("settings.recovery.failed");
    } finally {
      setSwitching(null);
    }
  }

  return (
    <>
      <SettingsSection title={t("settings.passkeys.title")} className="ph-no-capture">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <p className="text-pretty">{t("settings.passkeys.description")}</p>
          <button
            type="button"
            className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 px-4 text-sm ${secondaryButton}`}
            disabled={!supported || busy || isPending || !!error}
            aria-busy={busy && !edit}
            onClick={() => void add()}
          >
            {busy && !edit ? (
              <DotSpinner shape="atom" className="size-4" />
            ) : (
              <Plus className="size-3.5" aria-hidden="true" />
            )}
            {busy && !edit ? t("settings.passkeys.waiting") : t("settings.passkeys.add")}
          </button>
        </div>
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className={tone.danger}>
              {t(passkeyMessageKey(error, "list"))}
            </p>
            <button type="button" className={rowActionButton} onClick={() => void refetch()}>
              {t("settings.passkeys.retry")}
            </button>
          </div>
        ) : passkeys.length ? (
          <ul className="divide-y divide-border border-t border-border">
            {passkeys.map((key) => {
              const method = methods.passkeys.find((row) => row.credentialId === key.credentialID);
              const isSwitching = switching === key.credentialID;
              const label = key.name?.trim() || t("settings.passkeys.defaultName");
              const added = key.createdAt ? new Date(key.createdAt).getTime() : Number.NaN;
              return (
                <li
                  key={key.id}
                  className="flex flex-col gap-3 pt-3 pb-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-medium wrap-anywhere text-foreground">
                      <bdi>{label}</bdi>
                    </p>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {[
                        Number.isFinite(added) &&
                          t("settings.passkeys.addedOn", { date: formatDate(added) }),
                        method && t("settings.recovery.passkeyOn"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {keys && (method || supported) && (
                      <button
                        type="button"
                        disabled={busy || switching !== null}
                        aria-busy={isSwitching}
                        className={rowActionButton}
                        aria-label={t(
                          method
                            ? "settings.recovery.passkeyStopNamed"
                            : "settings.recovery.passkeyAllowNamed",
                          { name: label },
                        )}
                        onClick={() =>
                          void (method
                            ? stop(key.credentialID, method.id)
                            : allow(key.credentialID, key.transports))
                        }
                      >
                        {isSwitching && <DotSpinner shape="atom" className="size-3.5" />}
                        {t(
                          method
                            ? "settings.recovery.passkeyStop"
                            : "settings.recovery.passkeyAllow",
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || switching !== null}
                      className={rowActionButton}
                      aria-label={t("settings.passkeys.renameNamed", { name: label })}
                      onClick={() => openEdit({ action: "rename", id: key.id, label })}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />{" "}
                      {t("settings.passkeys.rename")}
                    </button>
                    <button
                      type="button"
                      disabled={busy || switching !== null}
                      className={rowDangerButton}
                      aria-label={t("settings.passkeys.removeNamed", { name: label })}
                      onClick={() =>
                        openEdit({ action: "remove", id: key.id, label, opensSecrets: !!method })
                      }
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" /> {t("settings.remove")}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        {supported === false && !error && !isPending && (
          <p className="text-muted-foreground">{t("settings.passkeys.unsupported")}</p>
        )}
        {failure && !edit && (
          <p role="alert" className={tone.danger}>
            {t(failure)}
          </p>
        )}
        {notice && (
          <p role="status" className={tone.success}>
            {t(notice)}
          </p>
        )}
      </SettingsSection>

      <Dialog open={!!edit} onClose={() => openEdit(null)} closeOnBackdrop={!busy}>
        {edit && (
          <form
            className="ph-no-capture space-y-5 p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h2 className="text-lg font-medium tracking-tight">
              {renaming ? t("settings.passkeys.renameTitle") : t("settings.passkeys.removeTitle")}
            </h2>
            {renaming ? (
              <label className="block space-y-2 text-sm">
                <span className="block text-foreground/70">{t("settings.passkeys.name")}</span>
                <input
                  dir="auto"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className={dashboardInput}
                  autoComplete="off"
                  maxLength={PASSKEY_NAME_LIMIT}
                  disabled={busy}
                  required
                />
              </label>
            ) : (
              <p className="text-sm leading-relaxed wrap-anywhere text-foreground/70">
                <Trans
                  id="settings.passkeys.removeDescription"
                  values={{ name: <bdi>{edit.label}</bdi> }}
                />
                {edit.opensSecrets && <> {t("settings.recovery.passkeyRemoveNote")}</>}
              </p>
            )}
            {failure && (
              <p role="alert" className={`text-sm ${tone.danger}`}>
                {t(failure)}
              </p>
            )}
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={busy}
                onClick={() => openEdit(null)}
                className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                aria-busy={busy}
                disabled={busy || invalidName}
                className={`flex-1 min-h-11 px-5 text-sm ${renaming ? primaryButton : dangerButton}`}
              >
                {busy && <DotSpinner shape="atom" inline />}
                {renaming
                  ? busy
                    ? t("settings.saving")
                    : t("settings.passkeys.saveName")
                  : busy
                    ? t("settings.passkeys.removing")
                    : t("settings.passkeys.remove")}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={!!grant} onClose={() => setGrant(null)} closeOnBackdrop={!busy}>
        {grant && keys && (
          <div className={`ph-no-capture space-y-5 p-5 ${dialogForm}`}>
            <div className="space-y-2">
              <h2 className="text-lg font-medium tracking-tight">
                {t("settings.recovery.passkeyTitle")}
              </h2>
              <p className="text-sm leading-relaxed text-pretty text-foreground/70">
                {t(grant.prf ? "settings.recovery.passkeyText" : "recovery.askAgain")}
              </p>
            </div>
            {grant.prf ? (
              <OpenKeysForm
                keys={keys}
                methods={methods}
                submitLabel={t("settings.recovery.passkeyAllow")}
                cancelLabel={grant.isNew ? t("recovery.notNow") : undefined}
                onCancel={() => setGrant(null)}
                onBusyChange={setBusy}
                onOpen={async ({ privateKey }) => {
                  try {
                    await methods.savePasskey(privateKey, grant.prf!);
                  } catch {
                    throw new OpenError("recovery.errorSavePasskey");
                  }
                  setGrant(null);
                  setNotice("recovery.passkeySaved");
                }}
              />
            ) : (
              <AskPasskeyAgain
                credentialId={grant.credentialId}
                onAnswer={(prf) => setGrant({ ...grant, prf })}
                onCancel={() => setGrant(null)}
              />
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

/** Some browsers give the output of a new passkey only on a second, separate prompt. */
function AskPasskeyAgain({
  credentialId,
  onAnswer,
  onCancel,
}: {
  credentialId: string;
  onAnswer: (prf: Extract<PasskeyPrfResult, { status: "ok" }>) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const ask = async () => {
    setBusy(true);
    setError(null);
    const result = await getPasskeyPrf([{ credentialId }]);
    setBusy(false);
    if (result.status === "ok") onAnswer(result);
    else setError(passkeyErrorKey(result));
  };

  return (
    <>
      {error && (
        <p role="alert" className={`text-sm ${tone.danger}`}>
          {t(error)}
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row-reverse">
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void ask()}
          className={`inline-flex flex-1 min-h-11 items-center justify-center gap-2 px-5 text-sm ${primaryButton}`}
        >
          {busy && <DotSpinner shape="atom" />}
          {t(busy ? "settings.passkeys.waiting" : "recovery.usePasskey")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
        >
          {t("recovery.notNow")}
        </button>
      </div>
    </>
  );
}
