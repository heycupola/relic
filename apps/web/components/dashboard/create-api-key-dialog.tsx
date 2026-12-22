"use client";

import { ApiKeyScope, api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useMutation, useQuery } from "convex/react";
import { Check, Copy } from "lucide-react";
import { useId, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Select } from "@/components/select";
import { useI18n } from "@/lib/i18n";
import { MAX_API_KEYS } from "@/lib/plans";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import { dashboardInput } from "./primitives";

interface CreateApiKeyDialogProps {
  open: boolean;
  onClose: () => void;
  activeKeyCount: number;
}

const EXPIRATION_DAYS = ["30", "60", "90", "365"];

const AVAILABLE_SCOPES = [
  {
    id: ApiKeyScope.SecretsRead,
    label: "secrets.read",
    description: "settings.apiKeys.secretsRead",
  },
  {
    id: ApiKeyScope.UserKeysRead,
    label: "user.keys.read",
    description: "settings.apiKeys.userKeysRead",
  },
] as const;

export function CreateApiKeyDialog({ open, onClose, activeKeyCount }: CreateApiKeyDialogProps) {
  const { t, locale } = useI18n();
  const titleId = useId();
  const createApiKey = useMutation(api.apiKey.createApiKey);
  const projectsData = useQuery(api.project.listUserProjects, open ? {} : "skip");

  const [step, setStep] = useState<"form" | "reveal">("form");
  const [name, setName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<Set<string>>(
    new Set(AVAILABLE_SCOPES.map((s) => s.id)),
  );
  const [expiration, setExpiration] = useState("30");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const [createdKey, setCreatedKey] = useState("");
  const [copied, setCopied] = useState(false);

  const canCreate =
    name.trim().length > 0 && selectedScopes.size > 0 && activeKeyCount < MAX_API_KEYS;

  const projectOptions = [
    { value: "", label: t("settings.apiKeys.allProjectsOption") },
    ...(projectsData?.projects ?? [])
      .filter((p) => p.status === "owned" && !p.isArchived)
      .map((p) => ({ value: String(p.id), label: p.name })),
  ];
  const expirationOptions = EXPIRATION_DAYS.map((value) => ({
    value,
    label:
      value === "365"
        ? t("settings.apiKeys.oneYear")
        : t("settings.apiKeys.days", { count: Number(value).toLocaleString(locale) }),
  }));

  const toggleScope = (scopeId: string) => {
    setSelectedScopes((prev) => {
      const next = new Set(prev);
      if (next.has(scopeId)) {
        next.delete(scopeId);
      } else {
        next.add(scopeId);
      }
      return next;
    });
  };

  const reset = () => {
    setStep("form");
    setName("");
    setSelectedScopes(new Set(AVAILABLE_SCOPES.map((s) => s.id)));
    setExpiration("30");
    setSelectedProjectId("");
    setIsCreating(false);
    setError("");
    setCreatedKey("");
    setCopied(false);
  };

  const handleCreate = async () => {
    if (!canCreate || isCreating) return;

    setIsCreating(true);
    setError("");

    try {
      const scopes = Array.from(selectedScopes);
      const expiresAt = Date.now() + Number.parseInt(expiration, 10) * 24 * 60 * 60 * 1000;
      const projectId = selectedProjectId || undefined;

      const result = await createApiKey({
        name: name.trim(),
        scopes,
        expiresAt,
        projectId: projectId as Parameters<typeof createApiKey>[0]["projectId"],
      });
      setCreatedKey(result.apiKey);
      setStep("reveal");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.apiKeys.createError"));
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(createdKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard API unavailable
    }
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={
        step === "reveal"
          ? () => {
              /* noop during key reveal */
            }
          : handleClose
      }
      closeOnBackdrop={step !== "reveal" && !isCreating}
      labelledBy={titleId}
    >
      {step === "form" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreate();
          }}
        >
          <div className="p-5 space-y-4">
            <div className="space-y-2">
              <h2 id={titleId} className="text-lg font-medium tracking-tight">
                {t("settings.apiKeys.createTitle")}
              </h2>
              <p className="text-sm text-foreground/70 leading-relaxed">
                {t("settings.apiKeys.createDescription")}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="api-key-name" className="block text-sm text-foreground/70">
                {t("settings.name")}
              </label>
              <input
                id="api-key-name"
                type="text"
                dir="auto"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("settings.apiKeys.namePlaceholder")}
                autoFocus
                autoComplete="off"
                className={dashboardInput}
              />
            </div>

            <fieldset className="space-y-1.5">
              <legend className="text-sm text-foreground/70 mb-1.5">
                {t("settings.apiKeys.permissions")}
              </legend>
              <div className="overflow-hidden rounded-xl border border-border divide-y divide-border">
                {AVAILABLE_SCOPES.map((scope) => {
                  const checked = selectedScopes.has(scope.id);
                  const descriptionId = `api-key-scope-${scope.id}-description`;
                  return (
                    <label
                      key={scope.id}
                      className="flex items-center gap-3 w-full p-3 text-start hover:bg-muted/50 has-[:focus-visible]:bg-muted/50 transition-colors cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScope(scope.id)}
                        aria-describedby={descriptionId}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded border transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-foreground",
                          checked
                            ? "border-electric-ink bg-electric-ink"
                            : "bg-transparent border-foreground/40",
                        )}
                      >
                        {checked && <Check className="size-3 text-white" />}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span dir="ltr" className="font-mono text-sm wrap-anywhere text-foreground">
                          {scope.label}
                        </span>
                        <span
                          id={descriptionId}
                          className="mt-0.5 block text-xs leading-5 text-muted-foreground"
                        >
                          {t(scope.description)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="space-y-1.5">
              <label htmlFor="api-key-project" className="block text-sm text-foreground/70">
                {t("settings.apiKeys.projectScope")}
              </label>
              <Select
                id="api-key-project"
                value={selectedProjectId}
                onChange={setSelectedProjectId}
                options={projectOptions}
                aria-describedby="api-key-project-hint"
              />
              <p id="api-key-project-hint" className="text-xs text-muted-foreground">
                {selectedProjectId
                  ? t("settings.apiKeys.selectedProjectHint")
                  : t("settings.apiKeys.allProjectsHint")}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="api-key-expiration" className="block text-sm text-foreground/70">
                {t("settings.apiKeys.expiration")}
              </label>
              <Select
                id="api-key-expiration"
                value={expiration}
                onChange={setExpiration}
                options={expirationOptions}
              />
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {error}
              </p>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={handleClose}
                disabled={isCreating}
                className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={!canCreate || isCreating}
                aria-busy={isCreating}
                className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
              >
                {isCreating ? t("settings.apiKeys.creating") : t("settings.apiKeys.create")}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="space-y-5 p-5">
          <div className="space-y-2">
            <h2 id={titleId} className="text-lg font-medium tracking-tight">
              {t("settings.apiKeys.created")}
            </h2>
            <p className="text-sm text-foreground/70 leading-relaxed">
              {t("settings.apiKeys.copyWarning")}
            </p>
          </div>

          <div className="relative">
            <div className="rounded-[0.625rem] p-3 border border-border bg-muted/30 font-mono text-xs text-foreground break-all pe-10 leading-relaxed select-all">
              <span dir="ltr" className="block">
                {createdKey}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              autoFocus
              className={`absolute top-1.5 end-1.5 p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focusRing}`}
              aria-label={copied ? t("common.copied") : t("settings.apiKeys.copy")}
            >
              {copied ? (
                <Check className="h-4 w-4 text-green-700 dark:text-green-400" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <span className="sr-only" aria-live="polite">
              {copied && t("settings.apiKeys.copied")}
            </span>
          </div>

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={handleClose}
              className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
            >
              {t("settings.apiKeys.done")}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
