"use client";

import { Fingerprint, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/dialog";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import {
  PASSKEY_NAME_LIMIT,
  passkeyMessageKey,
  usePasskeySupport,
  validPasskeyName,
} from "@/lib/passkeys";
import {
  dangerButton,
  primaryButton,
  rowActionButton,
  rowDangerButton,
  secondaryButton,
} from "@/lib/styles";
import { SettingsSection, dashboardInput, tone } from "./primitives";

type Edit = { action: "rename" | "remove"; id: string; label: string };

export function PasskeysCard({ userId }: { userId: string }) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const supported = usePasskeySupport();
  const { data, isPending, error, refetch } = authClient.useListPasskeys();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);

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

  async function save() {
    if (busy || invalidName || (!edit && !supported)) return;
    const action = edit?.action ?? "add";
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      // Better Auth refreshes useListPasskeys after each successful operation.
      // Register with the account identity, not a user-supplied WebAuthn username.
      const result = !edit
        ? await authClient.passkey.addPasskey()
        : edit.action === "rename"
          ? await authClient.passkey.updatePasskey({ id: edit.id, name: name.trim() })
          : await authClient.passkey.deletePasskey({ id: edit.id });
      if (result.error || !result.data) {
        setFailure(passkeyMessageKey(result.error, action));
        return;
      }
      openEdit(null);
      setNotice(
        action === "add"
          ? "settings.passkeys.added"
          : action === "remove"
            ? "settings.passkeys.removed"
            : "settings.passkeys.renamed",
      );
    } catch (err) {
      setFailure(passkeyMessageKey(err, action));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsSection title={t("settings.passkeys.title")} className="ph-no-capture">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <p className="text-pretty">{t("settings.passkeys.description")}</p>
          <button
            type="button"
            className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 min-h-11 px-4 text-sm ${secondaryButton}`}
            disabled={!supported || busy || isPending || !!error}
            aria-busy={busy && !edit}
            onClick={() => void save()}
          >
            {busy && !edit ? (
              <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-3.5" aria-hidden="true" />
            )}
            {busy && !edit ? t("settings.passkeys.waiting") : t("settings.passkeys.add")}
          </button>
        </div>
        {isPending ? (
          <p role="status" className="flex items-center gap-2 text-muted-foreground">
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            {t("settings.passkeys.loading")}
          </p>
        ) : error ? (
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
              const label = key.name?.trim() || t("settings.passkeys.defaultName");
              const added = key.createdAt ? new Date(key.createdAt).getTime() : Number.NaN;
              return (
                <li
                  key={key.id}
                  className="flex flex-col gap-3 pt-3 pb-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Fingerprint className="size-4 shrink-0 text-ink" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-medium wrap-anywhere text-foreground">
                        <bdi>{label}</bdi>
                      </p>
                      {Number.isFinite(added) && (
                        <p className="text-xs leading-5 text-muted-foreground">
                          {t("settings.passkeys.addedOn", { date: formatDate(added) })}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className={rowActionButton}
                      aria-label={t("settings.passkeys.renameNamed", { name: label })}
                      onClick={() => openEdit({ action: "rename", id: key.id, label })}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />{" "}
                      {t("settings.passkeys.rename")}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className={rowDangerButton}
                      aria-label={t("settings.passkeys.removeNamed", { name: label })}
                      onClick={() => openEdit({ action: "remove", id: key.id, label })}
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
                className={`flex-1 p-2.5 text-sm ${renaming ? primaryButton : dangerButton}`}
              >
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
    </>
  );
}
