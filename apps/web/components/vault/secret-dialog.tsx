"use client";

import { cn } from "@repo/ui/lib/utils";
import { dashboardInput } from "@/components/dashboard/primitives";
import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Select } from "@/components/select";
import { useI18n } from "@/lib/i18n";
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
  { value: "string", label: "vault.typeString" },
  { value: "number", label: "vault.typeNumber" },
  { value: "boolean", label: "vault.typeBoolean" },
] as const;

const SCOPE_OPTIONS = [
  { value: "shared", label: "vault.scopeShared" },
  { value: "server", label: "vault.scopeServer" },
  { value: "client", label: "vault.scopeClient" },
] as const;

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
  const { t } = useI18n();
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
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const secretId = secret?.id;
  const encryptedValue = secret?.encryptedValue;
  const secretKey = secret?.key;
  const secretEnvironmentId = secret?.environmentId;
  const secretFolderId = secret?.folderId;

  useEffect(() => {
    if (!editing || !secretId || !encryptedValue || !secretKey) return;

    let cancelled = false;
    decryptSecret(projectKey, encryptedValue, {
      key: secretKey,
      environmentId: secretEnvironmentId,
      folderId: secretFolderId,
    })
      .then((plaintext) => {
        if (cancelled) return;
        setValue(plaintext);
        setOriginalValue(plaintext);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    editing,
    secretId,
    encryptedValue,
    secretKey,
    secretEnvironmentId,
    secretFolderId,
    projectKey,
  ]);

  const canSave =
    !loading && !loadError && !saving && keyName.trim().length > 0 && value.length > 0;
  const currentFolder = folders.find((entry) => entry.id === secret?.folderId);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;

    const trimmedKey = keyName.trim();
    if (!trimmedKey) {
      setError(t("vault.keyRequired"));
      return;
    }
    if (!value) {
      setError(t("vault.valueRequired"));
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
      setError(vaultErrorMessage(err, t("vault.errorSave")));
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
            <h2 id={titleId} className="text-lg font-medium tracking-tight break-words">
              {editing ? t("vault.editNamed", { name: secret?.key }) : t("vault.addSecret")}
            </h2>
            <p className="text-sm leading-relaxed text-foreground/70">
              {t(editing ? "vault.editText" : "vault.addText")}
            </p>
          </div>

          {loading ? (
            <div
              className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
              role="status"
            >
              <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
              {t("vault.decrypting")}
            </div>
          ) : loadError ? (
            <div className="space-y-4">
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {t("vault.errorDecrypt")}
              </p>
              <button
                type="button"
                onClick={onClose}
                className={`min-h-11 px-4 text-sm ${secondaryButton}`}
              >
                {t("common.close")}
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label htmlFor={keyId} className="block text-sm text-foreground/70">
                  {t("vault.key")}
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
                  className={cn(dashboardInput, "min-h-11 font-mono")}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor={valueId} className="block text-sm text-foreground/70">
                  {t("vault.value")}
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
                  className="w-full resize-y border border-foreground/20 bg-card p-2.5 font-mono text-sm text-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor={typeId} className="block text-sm text-foreground/70">
                    {t("vault.type")}
                  </label>
                  <Select
                    id={typeId}
                    value={valueType}
                    onChange={(next) => setValueType(next as VaultSecretValueType)}
                    options={VALUE_TYPE_OPTIONS.map(({ value, label }) => ({
                      value,
                      label: t(label),
                    }))}
                    disabled={saving}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor={scopeId} className="block text-sm text-foreground/70">
                    {t("vault.scope")}
                  </label>
                  <Select
                    id={scopeId}
                    value={scope}
                    onChange={(next) => setScope(next as VaultSecretScope)}
                    options={SCOPE_OPTIONS.map(({ value, label }) => ({ value, label: t(label) }))}
                    disabled={saving}
                  />
                </div>
              </div>

              {!editing && folders.length > 0 ? (
                <div className="space-y-1.5">
                  <label htmlFor={folderId} className="block text-sm text-foreground/70">
                    {t("vault.folder")}
                  </label>
                  <Select
                    id={folderId}
                    value={folder}
                    onChange={setFolder}
                    options={[
                      { value: "", label: t("vault.noFolder") },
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
                  {t("vault.folderNote", {
                    folder: currentFolder?.path || currentFolder?.name || t("vault.noFolder"),
                  })}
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
                  className={`flex-1 min-h-11 px-4 text-sm ${secondaryButton}`}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={!canSave}
                  aria-busy={saving}
                  className={`inline-flex flex-1 items-center justify-center gap-2 min-h-11 px-4 text-sm ${primaryButton}`}
                >
                  {saving && (
                    <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                  )}
                  {t(
                    saving ? "settings.saving" : editing ? "vault.saveChanges" : "vault.addSecret",
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
