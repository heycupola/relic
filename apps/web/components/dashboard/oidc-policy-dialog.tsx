"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { useMutation } from "convex/react";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { Trans, useI18n } from "@/lib/i18n";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import { dashboardInput } from "./primitives";

interface OidcPolicyDialogProps {
  open: boolean;
  onClose: () => void;
  serviceAccountId: Id<"serviceAccount">;
  serviceAccountName: string;
  currentIssuer?: string;
  currentSubjectPattern?: string;
  currentAudience?: string;
}

type Provider = "github" | "gitlab";

const PROVIDERS: { id: Provider; label: string; issuer: string }[] = [
  { id: "github", label: "GitHub Actions", issuer: "https://token.actions.githubusercontent.com" },
  { id: "gitlab", label: "GitLab CI", issuer: "https://gitlab.com" },
];

function issuerToProvider(issuer?: string): Provider | null {
  if (!issuer) return null;
  return PROVIDERS.find((p) => p.issuer === issuer)?.id ?? null;
}

function parseExisting(
  issuer?: string,
  pattern?: string,
): { provider: Provider | null; org: string; repo: string; branch: string } {
  const provider = issuerToProvider(issuer);
  if (!pattern) return { provider, org: "", repo: "", branch: "" };

  if (provider === "github") {
    const match = pattern.match(/^repo:([^/]+)\/([^:]+):(.+)$/);
    if (match) {
      const ref = match[3];
      const branch =
        ref === "*" ? "*" : ref?.startsWith("ref:refs/heads/") ? ref.slice(15) : (ref ?? "");
      return { provider, org: match[1] ?? "", repo: match[2] ?? "", branch };
    }
  }

  if (provider === "gitlab") {
    const match = pattern.match(/^project_path:([^/]+)\/([^:]+):(.+)$/);
    if (match) {
      const ref = match[3];
      const branch =
        ref === "*" ? "*" : ref?.startsWith("ref_type:branch:ref:") ? ref.slice(20) : (ref ?? "");
      return { provider, org: match[1] ?? "", repo: match[2] ?? "", branch };
    }
  }

  return { provider, org: "", repo: "", branch: "" };
}

function buildPattern(provider: Provider, org: string, repo: string, branch: string): string {
  const branchPart = branch === "*" || branch === "" ? "*" : branch;

  if (provider === "github") {
    const ref = branchPart === "*" ? "*" : `ref:refs/heads/${branchPart}`;
    return `repo:${org}/${repo}:${ref}`;
  }

  const ref = branchPart === "*" ? "*" : `ref_type:branch:ref:${branchPart}`;
  return `project_path:${org}/${repo}:${ref}`;
}

export function OidcPolicyDialog({
  open,
  onClose,
  serviceAccountId,
  serviceAccountName,
  currentIssuer,
  currentSubjectPattern,
  currentAudience,
}: OidcPolicyDialogProps) {
  const { t } = useI18n();
  const updateOidcPolicy = useMutation(api.serviceAccount.updateOidcPolicy);
  const parsed = parseExisting(currentIssuer, currentSubjectPattern);

  const [provider, setProvider] = useState<Provider | null>(parsed.provider);
  const [org, setOrg] = useState(parsed.org);
  const [repo, setRepo] = useState(parsed.repo);
  const [branch, setBranch] = useState(parsed.branch || "*");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const hasExisting = !!currentIssuer;
  const isValid = !!provider && org.length > 0 && repo.length > 0;

  useEffect(() => {
    if (open) {
      const p = parseExisting(currentIssuer, currentSubjectPattern);
      setProvider(p.provider);
      setOrg(p.org);
      setRepo(p.repo);
      setBranch(p.branch || "*");
      setError("");
    }
  }, [open, currentIssuer, currentSubjectPattern]);

  const handleClose = () => {
    if (!isSaving) onClose();
  };

  const handleSave = async () => {
    if (!provider || !isValid) return;
    setIsSaving(true);
    setError("");

    const issuer = PROVIDERS.find((p) => p.id === provider)?.issuer;
    const pattern = buildPattern(provider, org, repo, branch);

    try {
      await updateOidcPolicy({
        serviceAccountId,
        oidcIssuer: issuer,
        oidcSubjectPattern: pattern,
        // New policies require an audience; default matches CLI/GitHub token requests.
        oidcAudience: currentAudience || "relic",
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.oidc.updateError"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async () => {
    setIsSaving(true);
    setError("");

    try {
      await updateOidcPolicy({
        serviceAccountId,
        oidcIssuer: null,
        oidcSubjectPattern: null,
        oidcAudience: null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.oidc.removeError"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} closeOnBackdrop={!isSaving}>
      <div className="space-y-5 p-5">
        <div className="space-y-2">
          <h2 className="text-lg font-medium tracking-tight">
            {hasExisting ? t("settings.oidc.editTitle") : t("settings.oidc.addTitle")}
          </h2>
          <p className="text-sm leading-relaxed wrap-anywhere text-foreground/70">
            <Trans
              id="settings.oidc.description"
              values={{
                name: <bdi className="font-medium text-foreground">{serviceAccountName}</bdi>,
              }}
            />
          </p>
        </div>

        <div className="space-y-3">
          <fieldset>
            <legend className="mb-1.5 text-sm text-foreground/70">
              {t("settings.oidc.provider")}
            </legend>
            <div className="flex gap-2">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  dir="ltr"
                  onClick={() => setProvider(p.id)}
                  aria-pressed={provider === p.id}
                  className={`min-h-11 flex-1 border px-3 py-2 text-sm font-medium transition-colors ${focusRing} ${
                    provider === p.id
                      ? "border-electric-ink/40 bg-electric-ink/10 text-ink"
                      : "border-border text-foreground/70 hover:border-foreground/35 hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="oidc-org" className="block text-sm text-foreground/70">
                {provider === "gitlab" ? t("settings.oidc.group") : t("settings.oidc.organization")}
              </label>
              <input
                id="oidc-org"
                type="text"
                dir="ltr"
                value={org}
                onChange={(e) => setOrg(e.target.value)}
                placeholder={provider === "gitlab" ? "my-group" : "my-org"}
                className={dashboardInput}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="oidc-repo" className="block text-sm text-foreground/70">
                {provider === "gitlab" ? t("settings.project") : t("settings.oidc.repository")}
              </label>
              <input
                id="oidc-repo"
                type="text"
                dir="ltr"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder={provider === "gitlab" ? "my-project" : "my-repo"}
                className={dashboardInput}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="oidc-branch" className="block text-sm text-foreground/70">
              {t("settings.oidc.branch")}{" "}
              <span className="text-muted-foreground">
                {t("settings.oidc.branchHint", { wildcard: "*" })}
              </span>
            </label>
            <input
              id="oidc-branch"
              type="text"
              dir="ltr"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              className={dashboardInput}
            />
          </div>

          {provider && org && repo && (
            <div className="border border-border bg-muted/20 p-3">
              <p className="mb-1 text-xs text-muted-foreground">{t("settings.oidc.policy")}</p>
              <p dir="ltr" className="font-mono text-xs leading-5 wrap-anywhere text-foreground/80">
                {buildPattern(provider, org, repo, branch || "*")}
              </p>
            </div>
          )}
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          {hasExisting && (
            <button
              type="button"
              onClick={handleRemove}
              disabled={isSaving}
              className={` border border-red-600/40 p-2.5 text-sm text-red-700 transition-colors enabled:hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-400 ${focusRing}`}
            >
              {t("settings.remove")}
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            disabled={isSaving}
            className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || !isValid}
            aria-busy={isSaving}
            className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
          >
            {isSaving && <DotSpinner inline />}
            {isSaving ? t("settings.saving") : t("settings.save")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
