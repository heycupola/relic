"use client";

import { Fingerprint, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/dialog";
import { authClient } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import {
  PASSKEY_NAME_LIMIT,
  passkeyMessage,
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
import { DashboardCard, tone } from "./primitives";

type Edit = { action: "rename" | "remove"; id: string; label: string };

export function PasskeysCard({ userId }: { userId: string }) {
  const supported = usePasskeySupport();
  const { data, isPending, error, refetch } = authClient.useListPasskeys();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");

  // Never render another account's cached metadata during a session transition.
  const passkeys = data?.filter((key) => key.userId === userId) ?? [];
  const renaming = edit?.action === "rename";
  const invalidName = renaming && (!validPasskeyName(name) || name.trim() === edit.label);

  function openEdit(next: Edit | null) {
    setFailure("");
    setNotice("");
    setEdit(next);
    setName(next?.label ?? "");
  }

  async function save() {
    if (busy || invalidName || (!edit && !supported)) return;
    const action = edit?.action ?? "add";
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      // Better Auth refreshes useListPasskeys after each successful operation.
      // Register with the account identity, not a user-supplied WebAuthn username.
      const result = !edit
        ? await authClient.passkey.addPasskey()
        : edit.action === "rename"
          ? await authClient.passkey.updatePasskey({ id: edit.id, name: name.trim() })
          : await authClient.passkey.deletePasskey({ id: edit.id });
      if (result.error || !result.data) {
        setFailure(passkeyMessage(result.error, action));
        return;
      }
      openEdit(null);
      setNotice(
        action === "add"
          ? "Passkey added."
          : action === "remove"
            ? "Passkey removed."
            : "Passkey renamed.",
      );
    } catch (err) {
      setFailure(passkeyMessage(err, action));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DashboardCard
        title="Passkeys"
        className="ph-no-capture"
        action={
          <button
            type="button"
            className={rowActionButton}
            disabled={!supported || busy || isPending || !!error}
            aria-busy={busy && !edit}
            onClick={() => void save()}
          >
            {busy && !edit ? (
              <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-3.5" aria-hidden="true" />
            )}
            {busy && !edit ? "Waiting for device…" : "Add passkey"}
          </button>
        }
        footer="Passkeys sign you in to Relic. Your master password still protects your vault."
      >
        {isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading passkeys…
          </p>
        ) : error ? (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className={`text-sm ${tone.danger}`}>
              {passkeyMessage(error, "list")}
            </p>
            <button type="button" className={rowActionButton} onClick={() => void refetch()}>
              Retry
            </button>
          </div>
        ) : passkeys.length ? (
          <ul className="divide-y divide-border">
            {passkeys.map((key) => {
              const label = key.name?.trim() || "Passkey";
              const added = key.createdAt ? new Date(key.createdAt).getTime() : Number.NaN;
              return (
                <li
                  key={key.id}
                  className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <Fingerprint
                    className="size-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 basis-32 space-y-1">
                    <p className="break-words text-sm font-medium text-foreground">{label}</p>
                    {Number.isFinite(added) && (
                      <p className="text-xs text-muted-foreground">Added {formatDate(added)}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className={rowActionButton}
                      aria-label={`Rename ${label}`}
                      onClick={() => openEdit({ action: "rename", id: key.id, label })}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" /> Rename
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className={rowDangerButton}
                      aria-label={`Remove ${label}`}
                      onClick={() => openEdit({ action: "remove", id: key.id, label })}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" /> Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : supported !== false ? (
          <p className="text-sm text-muted-foreground">
            Add a passkey to sign in with your fingerprint, face, device PIN or security key.
          </p>
        ) : null}
        {supported === false && !error && !isPending && (
          <p className={`text-sm text-muted-foreground ${passkeys.length ? "mt-3" : ""}`}>
            To add a passkey, open Relic over HTTPS in a browser that supports passkeys.
          </p>
        )}
        {failure && !edit && (
          <p role="alert" className={`mt-3 text-sm ${tone.danger}`}>
            {failure}
          </p>
        )}
        {notice && (
          <p role="status" className={`mt-3 text-sm ${tone.success}`}>
            {notice}
          </p>
        )}
      </DashboardCard>

      <Dialog open={!!edit} onClose={() => openEdit(null)} closeOnBackdrop={!busy}>
        {edit && (
          <form
            className="ph-no-capture space-y-4 p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h2 className="text-base font-semibold">
              {renaming ? "Rename passkey" : "Remove passkey?"}
            </h2>
            {renaming ? (
              <label className="block space-y-2 text-sm">
                <span>Passkey name</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="w-full border border-border bg-background p-2.5 text-foreground focus-visible:border-foreground focus-visible:outline-none"
                  autoComplete="off"
                  maxLength={PASSKEY_NAME_LIMIT}
                  disabled={busy}
                  required
                />
              </label>
            ) : (
              <p className="break-words text-sm leading-relaxed text-muted-foreground">
                “{edit.label}” will no longer sign you in to Relic. Your linked sign-in methods
                still work. You may also need to remove it from your device or password manager.
              </p>
            )}
            {failure && (
              <p role="alert" className={`text-sm ${tone.danger}`}>
                {failure}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => openEdit(null)}
                className={`flex-1 p-2.5 text-sm ${secondaryButton}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                aria-busy={busy}
                disabled={busy || invalidName}
                className={`flex-1 p-2.5 text-sm ${renaming ? primaryButton : dangerButton}`}
              >
                {renaming
                  ? busy
                    ? "Saving…"
                    : "Save name"
                  : busy
                    ? "Removing…"
                    : "Remove passkey"}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
