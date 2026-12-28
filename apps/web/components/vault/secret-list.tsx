"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy, Eye, EyeOff, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { tone } from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { focusRing } from "@/lib/styles";
import { decryptSecret } from "@/lib/vault-crypto";
import { SCOPE_LABELS, VALUE_TYPE_LABELS } from "@/lib/vault-labels";
import type { VaultFolder, VaultSecret } from "@/lib/vault-types";
import styles from "./secret-list.module.css";

const iconAction = `inline-flex size-11 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50 @2xl:size-9 ${focusRing}`;

interface SecretRowProps {
  secret: VaultSecret;
  folder?: VaultFolder;
  projectKey: CryptoKey;
  canEdit: boolean;
  onEdit: (secret: VaultSecret) => void;
  onDelete: (secret: VaultSecret) => void;
}

function SecretRow({ secret, folder, projectKey, canEdit, onEdit, onDelete }: SecretRowProps) {
  const { t } = useI18n();
  const { formatDateTime, formatTimeAgo } = useFormat();
  const [revealed, setRevealed] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const { state: copyState, copy } = useCopyToClipboard();

  // An edit replaces the ciphertext; drop any plaintext held for the old value.
  useEffect(() => {
    setRevealed(false);
    setValue(null);
    setError(null);
  }, [secret.encryptedValue, secret.key]);

  const handleToggleReveal = async () => {
    if (revealed) {
      setRevealed(false);
      setValue(null);
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const plaintext = value ?? (await decryptSecret(projectKey, secret.encryptedValue, secret));
      setValue(plaintext);
      setRevealed(true);
    } catch {
      setError("vault.errorDecrypt");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    setError(null);
    try {
      const plaintext =
        revealed && value !== null
          ? value
          : await decryptSecret(projectKey, secret.encryptedValue, secret);
      await copy(plaintext);
    } catch {
      setError("vault.errorDecrypt");
    }
  };

  const CopyIcon = copyState === "copied" ? Check : copyState === "failed" ? X : Copy;

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3.5 transition-colors focus-within:bg-muted/40 hover:bg-muted/40 sm:px-6 @2xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto] @7xl:grid-cols-[minmax(0,1fr)_minmax(0,40rem)_auto]">
      <div className="min-w-0">
        <code className="block font-mono text-sm font-medium break-all text-foreground">
          {secret.key}
        </code>
        <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground">
          {[
            t(SCOPE_LABELS[secret.scope]),
            // Text is the normal type, so only the others are named.
            secret.valueType !== "string" && t(VALUE_TYPE_LABELS[secret.valueType]),
            folder && (folder.path || folder.name),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <div className="flex min-w-0 items-center gap-1 @max-2xl:col-span-2 @max-2xl:row-start-2">
        <div className="min-w-0 flex-1">
          {revealed && value !== null ? (
            <code
              className={cn(
                styles.revealed,
                "block bg-muted text-foreground max-h-40 w-fit max-w-full overflow-auto px-2.5 py-1.5 font-mono text-[13px] leading-5 break-all whitespace-pre-wrap",
              )}
            >
              {value}
            </code>
          ) : (
            <span
              className="font-mono text-[13px] tracking-widest @2xl:px-2.5 text-foreground/40 select-none"
              aria-label={t("vault.valueHidden")}
            >
              ••••••••••••
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleToggleReveal()}
          disabled={busy}
          aria-label={t(revealed ? "vault.hideNamed" : "vault.revealNamed", { name: secret.key })}
          aria-pressed={revealed}
          title={t(revealed ? "vault.hide" : "vault.reveal")}
          className={iconAction}
        >
          {busy ? (
            <DotSpinner shape="lock" />
          ) : revealed ? (
            <EyeOff className="size-4" aria-hidden="true" />
          ) : (
            <Eye className="size-4" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={t("vault.copyNamed", { name: secret.key })}
          title={t(copyState === "failed" ? "common.copyFailed" : "vault.copy")}
          className={`${iconAction} @max-2xl:-me-3.5`}
        >
          <CopyIcon
            className={`size-4 ${copyState === "copied" ? tone.success : copyState === "failed" ? tone.danger : ""}`}
            aria-hidden="true"
          />
          <span className="sr-only" aria-live="polite">
            {copyState === "copied" && t("common.copied")}
            {copyState === "failed" && t("common.copyFailed")}
          </span>
        </button>
      </div>

      <div className="flex items-center justify-end gap-1 @max-2xl:col-start-2 @max-2xl:row-start-1">
        <span
          className={cn(
            "text-end text-xs whitespace-nowrap text-muted-foreground tabular-nums @2xl:min-w-20",
            canEdit && "@2xl:pe-2",
          )}
          title={formatDateTime(secret.updatedAt)}
        >
          {formatTimeAgo(secret.updatedAt)}
        </span>
        {canEdit && (
          <>
            <button
              type="button"
              onClick={() => onEdit(secret)}
              aria-label={t("vault.editNamed", { name: secret.key })}
              title={t("vault.edit")}
              className={iconAction}
            >
              <Pencil className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(secret)}
              aria-label={t("vault.deleteNamed", { name: secret.key })}
              title={t("vault.deleteSecret")}
              className={`${iconAction} -me-3.5 hover:text-red-700 @2xl:-me-2.5 dark:hover:text-red-400`}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className={`col-span-full text-[13px] ${tone.danger}`}>
          {t(error)}
        </p>
      )}
    </li>
  );
}

interface SecretListProps {
  secrets: VaultSecret[];
  folders: VaultFolder[];
  projectKey: CryptoKey;
  canEdit: boolean;
  onEdit: (secret: VaultSecret) => void;
  onDelete: (secret: VaultSecret) => void;
}

export function SecretList({
  secrets,
  folders,
  projectKey,
  canEdit,
  onEdit,
  onDelete,
}: SecretListProps) {
  return (
    // The rows follow the width of the list, because the sidebars leave less of it on a laptop.
    <ul className="@container divide-y divide-border">
      {secrets.map((secret) => (
        <SecretRow
          key={secret.id}
          secret={secret}
          folder={folders.find((folder) => folder.id === secret.folderId)}
          projectKey={projectKey}
          canEdit={canEdit}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ))}
    </ul>
  );
}
