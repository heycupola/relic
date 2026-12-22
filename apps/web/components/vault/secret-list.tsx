"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy, Eye, EyeOff, LoaderCircle, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { tone } from "@/components/dashboard/primitives";
import { focusRing } from "@/lib/styles";
import { decryptSecret } from "@/lib/vault-crypto";
import type { VaultFolder, VaultSecret } from "@/lib/vault-types";
import styles from "./secret-list.module.css";

const iconAction = `inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50 lg:size-9 ${focusRing}`;

interface SecretRowProps {
  secret: VaultSecret;
  folder?: VaultFolder;
  projectKey: CryptoKey;
  canEdit: boolean;
  onEdit: (secret: VaultSecret) => void;
  onDelete: (secret: VaultSecret) => void;
}

function SecretRow({ secret, folder, projectKey, canEdit, onEdit, onDelete }: SecretRowProps) {
  const [revealed, setRevealed] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { state: copyState, copy } = useCopyToClipboard();

  // An edit replaces the ciphertext; drop any plaintext held for the old value.
  useEffect(() => {
    setRevealed(false);
    setValue(null);
    setError("");
  }, [secret.encryptedValue, secret.key]);

  const handleToggleReveal = async () => {
    if (revealed) {
      setRevealed(false);
      setValue(null);
      return;
    }

    setError("");
    setBusy(true);
    try {
      const plaintext = value ?? (await decryptSecret(projectKey, secret.encryptedValue));
      setValue(plaintext);
      setRevealed(true);
    } catch {
      setError("Couldn't decrypt this secret. Reload the project and try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    setError("");
    try {
      const plaintext =
        revealed && value !== null ? value : await decryptSecret(projectKey, secret.encryptedValue);
      await copy(plaintext);
    } catch {
      setError("Couldn't decrypt this secret. Reload the project and try again.");
    }
  };

  const CopyIcon = copyState === "copied" ? Check : copyState === "failed" ? X : Copy;

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3.5 transition-colors focus-within:bg-muted/40 hover:bg-muted/40 sm:px-6 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <code className="block font-mono text-sm font-medium break-all text-foreground">
          {secret.key}
        </code>
        <p className="mt-0.5 truncate font-mono text-xs leading-5 text-muted-foreground">
          {[secret.scope, secret.valueType, folder && (folder.path || folder.name)]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <div className="flex min-w-0 items-center gap-1 max-lg:col-span-2 max-lg:row-start-2">
        <div className="min-w-0 flex-1">
          {revealed && value !== null ? (
            <code
              className={cn(
                styles.revealed,
                "block bg-muted text-foreground max-h-40 w-fit max-w-full overflow-auto rounded-lg px-2.5 py-1.5 font-mono text-[13px] leading-5 break-all whitespace-pre-wrap",
              )}
            >
              {value}
            </code>
          ) : (
            <span
              className="px-2.5 font-mono text-[13px] tracking-widest text-[var(--violet-400)]/70 select-none"
              aria-label="Value hidden"
            >
              ••••••••••••
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleToggleReveal()}
          disabled={busy}
          aria-label={`${revealed ? "Hide" : "Reveal"} value for ${secret.key}`}
          aria-pressed={revealed}
          title={revealed ? "Hide value" : "Reveal value"}
          className={iconAction}
        >
          {busy ? (
            <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          ) : revealed ? (
            <EyeOff className="size-4" aria-hidden="true" />
          ) : (
            <Eye className="size-4" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={`Copy value for ${secret.key}`}
          title={copyState === "failed" ? "Couldn't copy" : "Copy value"}
          className={`${iconAction} max-lg:-me-3.5`}
        >
          <CopyIcon
            className={`size-4 ${copyState === "copied" ? tone.success : copyState === "failed" ? tone.danger : ""}`}
            aria-hidden="true"
          />
          <span className="sr-only" aria-live="polite">
            {copyState === "copied" && "Copied"}
            {copyState === "failed" && "Couldn't copy"}
          </span>
        </button>
      </div>

      <div className="flex items-center justify-end gap-1 max-lg:col-start-2 max-lg:row-start-1">
        <span
          className="text-end text-xs text-muted-foreground tabular-nums lg:w-20 lg:pe-2"
          title={formatDateTime(secret.updatedAt)}
        >
          {formatTimeAgo(secret.updatedAt)}
        </span>
        {canEdit && (
          <>
            <button
              type="button"
              onClick={() => onEdit(secret)}
              aria-label={`Edit ${secret.key}`}
              title="Edit secret"
              className={iconAction}
            >
              <Pencil className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(secret)}
              aria-label={`Delete ${secret.key}`}
              title="Delete secret"
              className={`${iconAction} -me-3.5 hover:text-red-700 lg:-me-2.5 dark:hover:text-red-400`}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className={`col-span-full text-[13px] ${tone.danger}`}>
          {error}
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
    <ul className="divide-y divide-border">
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
