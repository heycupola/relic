"use client";

import { Check, Copy, Eye, EyeOff, LoaderCircle, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { tone } from "@/components/dashboard/primitives";
import { focusRing, rowActionButton, rowDangerButton } from "@/lib/styles";
import { decryptSecret } from "@/lib/vault-crypto";
import type { VaultFolder, VaultSecret } from "@/lib/vault-types";

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center border border-border px-1.5 py-0.5 font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
      {children}
    </span>
  );
}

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
    <li className="px-4 py-3 sm:px-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <code className="font-mono text-sm font-medium break-all text-foreground">
              {secret.key}
            </code>
            <Badge>{secret.scope}</Badge>
            <Badge>{secret.valueType}</Badge>
            {folder && <Badge>{folder.path || folder.name}</Badge>}
          </div>

          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1 border border-border bg-muted/20 px-2.5 py-1.5">
              {revealed && value !== null ? (
                <code className="block max-h-40 overflow-auto font-mono text-xs break-all whitespace-pre-wrap text-foreground">
                  {value}
                </code>
              ) : (
                <span
                  className="font-mono text-xs tracking-widest text-muted-foreground select-none"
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
              className={`p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 ${focusRing}`}
            >
              {busy ? (
                <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
              ) : revealed ? (
                <EyeOff className="size-3.5" aria-hidden="true" />
              ) : (
                <Eye className="size-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label={`Copy value for ${secret.key}`}
              title={copyState === "failed" ? "Couldn't copy" : "Copy value"}
              className={`p-1.5 text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
            >
              <CopyIcon
                className={`size-3.5 ${copyState === "copied" ? tone.success : copyState === "failed" ? tone.danger : ""}`}
                aria-hidden="true"
              />
              <span className="sr-only" aria-live="polite">
                {copyState === "copied" && "Copied"}
                {copyState === "failed" && "Couldn't copy"}
              </span>
            </button>
          </div>

          {error && (
            <p role="alert" className={`text-xs ${tone.danger}`}>
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className="text-[11px] text-muted-foreground tabular-nums"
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
                className={rowActionButton}
              >
                <Pencil className="size-3" aria-hidden="true" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => onDelete(secret)}
                aria-label={`Delete ${secret.key}`}
                title="Delete secret"
                className={`${rowDangerButton} px-2`}
              >
                <Trash2 className="size-3" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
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
