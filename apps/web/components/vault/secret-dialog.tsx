"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Select } from "@/components/select";
import { vaultErrorMessage } from "@/lib/vault-errors";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { decryptSecret, encryptSecret } from "@/lib/vault-crypto";
import type {
  VaultFolder,
  VaultSecret,
  VaultSecretScope,
  VaultSecretValueType,
} from "@/lib/vault-types";

const VALUE_TYPE_OPTIONS = [
  { value: "string", label: "String" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Boolean" },
];

const SCOPE_OPTIONS = [
  { value: "shared", label: "Shared (default)" },
  { value: "server", label: "Server" },
  { value: "client", label: "Client" },
];

interface SecretDialogProps {
  mode: "create" | "edit";
  projectKey: CryptoKey;
  secret?: VaultSecret;
  folders: VaultFolder[];
  defaultFolderId?: string;
  onClose: () => void;
  onCreate?: (input: {
    key: string;
    encryptedValue: string;
    valueType: VaultSecretValueType;
    scope: VaultSecretScope;
    folderId?: string;
  }) => Promise<void>;
  onUpdate?: (input: {
    secretId: string;
    updates: {
      key?: string;
      encryptedValue?: string;
      valueType: VaultSecretValueType;
      scope?: VaultSecretScope;
    };
  }) => Promise<void>;
}

export function SecretDialog({
  mode,
  projectKey,
  secret,
  folders,
  defaultFolderId,
  onClose,
  onCreate,
  onUpdate,
}: SecretDialogProps) {
  const titleId = useId();
  const keyId = useId();
  const valueId = useId();
  const typeId = useId();
  const scopeId = useId();
  const folderId = useId();

  const editing = mode === "edit";
  const [keyName, setKeyName] = useState(secret?.key ?? "");
  const [value, setValue] = useState("");
  const [originalValue, setOriginalValue] = useState("");
  const [valueType, setValueType] = useState<VaultSecretValueType>(secret?.valueType ?? "string");
  const [scope, setScope] = useState<VaultSecretScope>(secret?.scope ?? "shared");
  const [folder, setFolder] = useState(secret?.folderId ?? defaultFolderId ?? "");
  const [loading, setLoading] = useState(editing);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const secretId = secret?.id;
  const encryptedValue = secret?.encryptedValue;

  useEffect(() => {
    if (!editing || !secretId || !encryptedValue) return;

    let cancelled = false;
    decryptSecret(projectKey, encryptedValue)
      .then((plaintext) => {
        if (cancelled) return;
        setValue(plaintext);
        setOriginalValue(plaintext);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError("Couldn't decrypt this secret. Reload the project and try again.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editing, secretId, encryptedValue, projectKey]);

  const canSave =
    !loading && !loadError && !saving && keyName.trim().length > 0 && value.length > 0;
  const currentFolder = folders.find((entry) => entry.id === secret?.folderId);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;

    const trimmedKey = keyName.trim();
    if (!trimmedKey) {
      setError("Key is required.");
      return;
    }
    if (!value) {
      setError("Value is required.");
      return;
    }

    setSaving(true);
    setError("");

    try {
      if (!editing) {
        if (!onCreate) return;
        const ciphertext = await encryptSecret(projectKey, value);
        await onCreate({
          key: trimmedKey,
          encryptedValue: ciphertext,
          valueType,
          scope,
          folderId: folder || undefined,
        });
      } else {
        if (!secret || !onUpdate) return;
        const updates: {
          key?: string;
          encryptedValue?: string;
          valueType: VaultSecretValueType;
          scope?: VaultSecretScope;
        } = { valueType };
        if (trimmedKey !== secret.key) updates.key = trimmedKey;
        if (value !== originalValue) {
          updates.encryptedValue = await encryptSecret(projectKey, value);
        }
        if (scope !== secret.scope) updates.scope = scope;

        const hasChanges =
          updates.key !== undefined ||
          updates.encryptedValue !== undefined ||
          updates.scope !== undefined ||
          valueType !== secret.valueType;
        if (!hasChanges) {
          onClose();
          return;
        }
        await onUpdate({ secretId: secret.id, updates });
      }
      onClose();
    } catch (err) {
      setError(vaultErrorMessage(err, "Couldn't save this secret. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      closeOnBackdrop={!saving}
      labelledBy={titleId}
    >
      <form onSubmit={(event) => void handleSubmit(event)} className="ph-no-capture">
        <div className="space-y-4 p-5">
          <div className="space-y-2">
            <h2 id={titleId} className="text-base font-semibold text-foreground">
              {editing ? `Edit ${secret?.key ?? "secret"}` : "Add secret"}
            </h2>
            <p className="text-sm leading-relaxed text-foreground/70">
              {editing
                ? "Update the value, type, or scope. The new value is encrypted in your browser before it is saved."
                : "The value is encrypted in your browser with this project's key before it leaves this device."}
            </p>
          </div>

          {loading ? (
            <div
              className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
              role="status"
            >
              <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
              Decrypting value…
            </div>
          ) : loadError ? (
            <div className="space-y-4">
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {loadError}
              </p>
              <button
                type="button"
                onClick={onClose}
                className={`px-4 py-2 text-sm ${secondaryButton}`}
              >
                Close
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label htmlFor={keyId} className="block text-sm text-foreground/70">
                  Key
                </label>
                <input
                  id={keyId}
                  type="text"
                  value={keyName}
                  onChange={(event) => setKeyName(event.target.value)}
                  placeholder="DATABASE_URL"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  autoFocus
                  disabled={saving}
                  className="w-full border border-border bg-background p-2.5 font-mono text-sm text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor={valueId} className="block text-sm text-foreground/70">
                  Value
                </label>
                <textarea
                  id={valueId}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  rows={4}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  disabled={saving}
                  className="w-full resize-y border border-border bg-background p-2.5 font-mono text-sm text-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor={typeId} className="block text-sm text-foreground/70">
                    Type
                  </label>
                  <Select
                    id={typeId}
                    value={valueType}
                    onChange={(next) => setValueType(next as VaultSecretValueType)}
                    options={VALUE_TYPE_OPTIONS}
                    disabled={saving}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor={scopeId} className="block text-sm text-foreground/70">
                    Scope
                  </label>
                  <Select
                    id={scopeId}
                    value={scope}
                    onChange={(next) => setScope(next as VaultSecretScope)}
                    options={SCOPE_OPTIONS}
                    disabled={saving}
                  />
                </div>
              </div>

              {!editing && folders.length > 0 ? (
                <div className="space-y-1.5">
                  <label htmlFor={folderId} className="block text-sm text-foreground/70">
                    Folder
                  </label>
                  <Select
                    id={folderId}
                    value={folder}
                    onChange={setFolder}
                    options={[
                      { value: "", label: "No folder" },
                      ...folders.map((entry) => ({
                        value: entry.id,
                        label: entry.path || entry.name,
                      })),
                    ]}
                    disabled={saving}
                  />
                </div>
              ) : editing && (secret?.folderId || folders.length > 0) ? (
                <p className="text-xs text-muted-foreground">
                  Folder: {currentFolder?.path || currentFolder?.name || "No folder"} · folders can
                  be changed from the CLI.
                </p>
              ) : null}

              {error && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                  {error}
                </p>
              )}

              <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  className={`flex-1 px-4 py-2 text-sm ${secondaryButton}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSave}
                  aria-busy={saving}
                  className={`inline-flex flex-1 items-center justify-center gap-2 px-4 py-2 text-sm ${primaryButton}`}
                >
                  {saving && (
                    <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                  )}
                  {saving ? "Saving…" : editing ? "Save changes" : "Add secret"}
                </button>
              </div>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
