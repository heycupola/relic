"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useQuery } from "convex/react";
import { Bot, ExternalLink, FolderKanban, Lock, Plus, Shield, X } from "lucide-react";
import { useId, useState } from "react";
import { Select } from "@/components/select";
import { useFormat } from "@/lib/format";
import { Trans, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing, rowActionButton, rowDangerButton, secondaryButton } from "@/lib/styles";
import { OidcPolicyDialog } from "./oidc-policy-dialog";
import {
  CommandLine,
  DashboardCard,
  EmptyState,
  ListSkeleton,
  StatusLabel,
  credentialRow,
} from "./primitives";
import { RevokeServiceAccountDialog } from "./revoke-service-account-dialog";
import { UpgradeToProDialog } from "./upgrade-pro-dialog";

export interface ServiceAccountItem {
  id: Id<"serviceAccount">;
  name: string;
  tokenPrefix: string;
  oidcIssuer?: string;
  oidcSubjectPattern?: string;
  oidcAudience?: string;
  expiresAt?: number;
  revokedAt?: number;
  lastUsedAt?: number;
  createdAt: number;
}

interface ServiceAccountsCardProps {
  /** Active projects the user owns; service accounts belong to exactly one of them. */
  projects: { id: string; name: string }[];
  hasPro: boolean;
}

function issuerLabel(issuer: string) {
  if (issuer.includes("token.actions.githubusercontent.com")) return "GitHub Actions";
  if (issuer.includes("gitlab")) return "GitLab CI";
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
}

export function ServiceAccountsCard({ projects, hasPro }: ServiceAccountsCardProps) {
  const { t } = useI18n();
  const { formatDate, formatTimeAgo } = useFormat();
  const selectId = useId();
  const [selectedId, setSelectedId] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showUpgradeDialog, setShowUpgradeDialog] = useState(false);
  const [saToRevoke, setSaToRevoke] = useState<ServiceAccountItem | null>(null);
  const [saToConfigOidc, setSaToConfigOidc] = useState<ServiceAccountItem | null>(null);

  const project = projects.find((p) => p.id === selectedId) ?? projects[0];
  const accounts = useQuery(
    api.serviceAccount.listServiceAccounts,
    hasPro && project ? { projectId: project.id as Id<"project"> } : "skip",
  );

  const visibleAccounts = ((accounts ?? []) as ServiceAccountItem[])
    .filter((sa) => !sa.revokedAt)
    .sort((a, b) => b.createdAt - a.createdAt);

  const canCreate = hasPro && !!project;

  return (
    <>
      <DashboardCard
        heading="h3"
        title={t("settings.serviceAccounts.title")}
        description={hasPro && t("settings.serviceAccounts.description")}
        action={
          <button
            type="button"
            onClick={() => (canCreate ? setShowCreate((v) => !v) : setShowUpgradeDialog(true))}
            disabled={hasPro && !project}
            aria-label={
              showCreate
                ? t("settings.serviceAccounts.closeInstructions")
                : t("settings.serviceAccounts.newLabel")
            }
            aria-expanded={canCreate ? showCreate : undefined}
            className={rowActionButton}
          >
            {!hasPro ? (
              <Lock className="size-3" aria-hidden="true" />
            ) : showCreate ? (
              <X className="size-3" aria-hidden="true" />
            ) : (
              <Plus className="size-3" aria-hidden="true" />
            )}
            {showCreate ? t("common.close") : t("settings.serviceAccounts.new")}
          </button>
        }
        bodyClassName={canCreate ? "p-0 sm:p-0" : undefined}
      >
        {!hasPro ? (
          <EmptyState
            icon={Bot}
            title={t("settings.serviceAccounts.proTitle")}
            action={
              <button
                type="button"
                onClick={() => setShowUpgradeDialog(true)}
                className={`min-h-11 px-3 py-2 text-sm ${secondaryButton}`}
              >
                {t("settings.plan.viewPro")}
              </button>
            }
          >
            {t("settings.serviceAccounts.proDescription")}
          </EmptyState>
        ) : !project ? (
          <EmptyState icon={FolderKanban} title={t("settings.serviceAccounts.createProject")}>
            <Trans
              id="settings.serviceAccounts.projectRequired"
              values={{
                command: (
                  <code dir="ltr" className="font-mono text-foreground">
                    relic
                  </code>
                ),
              }}
            />
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-5">
              <label htmlFor={selectId} className="shrink-0 text-sm text-foreground/65">
                {t("settings.project")}
              </label>
              {projects.length > 1 ? (
                <Select
                  id={selectId}
                  value={project.id}
                  onChange={(value) => {
                    setSelectedId(value);
                    setShowCreate(false);
                  }}
                  options={projects.map((p) => ({ value: p.id, label: p.name }))}
                  className="sm:w-64"
                />
              ) : (
                <bdi id={selectId} className="text-sm font-medium wrap-anywhere text-foreground">
                  {project.name}
                </bdi>
              )}
            </div>

            {showCreate && (
              <div className="space-y-4 border-b border-border bg-muted/20 p-4 sm:p-5">
                <div className="space-y-1">
                  <h4 className="text-sm font-medium text-foreground">
                    {t("settings.serviceAccounts.createTitle")}
                  </h4>
                  <p className="text-sm leading-relaxed text-pretty text-foreground/65">
                    {t("settings.serviceAccounts.createDescription")}
                  </p>
                </div>
                <div className="space-y-2">
                  <p className="text-[13px] text-foreground/70">
                    {t("settings.serviceAccounts.basicToken")}
                  </p>
                  <CommandLine
                    command={`relic service-account create --name "ci" --project ${project.id}`}
                  />
                  <p className="pt-1 text-[13px] text-foreground/70">
                    {t("settings.serviceAccounts.githubToken")}
                  </p>
                  <CommandLine
                    command={`relic service-account create --name "github-ci" --project ${project.id} --github my-org/my-repo`}
                  />
                </div>
                <a
                  href={`${SITE_DOCS_URL}/guides/service-accounts`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
                >
                  {t("settings.serviceAccounts.guide")}
                  <ExternalLink className="size-3" aria-hidden="true" />
                  <span className="sr-only"> {t("settings.newTab")}</span>
                </a>
              </div>
            )}

            {accounts === undefined ? (
              <ListSkeleton label={t("settings.serviceAccounts.loadingLabel")} rows={2} />
            ) : visibleAccounts.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState
                  icon={Bot}
                  title={t("settings.serviceAccounts.empty", { project: project.name })}
                >
                  <Trans
                    id="settings.serviceAccounts.emptyDescription"
                    values={{
                      action: (
                        <span className="font-medium text-foreground">
                          {t("settings.serviceAccounts.new")}
                        </span>
                      ),
                    }}
                  />
                </EmptyState>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {visibleAccounts.map((sa) => {
                  const expired = !!sa.expiresAt && sa.expiresAt < Date.now();
                  const meta = [
                    t("settings.credentials.created", { date: formatDate(sa.createdAt) }),
                    sa.lastUsedAt
                      ? t("settings.credentials.used", { time: formatTimeAgo(sa.lastUsedAt) })
                      : t("settings.credentials.neverUsed"),
                  ];
                  if (sa.expiresAt && !expired) {
                    meta.push(
                      t("settings.credentials.expires", { date: formatDate(sa.expiresAt) }),
                    );
                  }

                  return (
                    <li key={sa.id} className={credentialRow}>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <bdi className="text-sm font-medium wrap-anywhere text-foreground">
                            {sa.name}
                          </bdi>
                          <code dir="ltr" className="font-mono text-xs text-muted-foreground">
                            {sa.tokenPrefix}…
                          </code>
                          <StatusLabel
                            status={
                              expired
                                ? t("settings.credentials.expired")
                                : t("settings.credentials.active")
                            }
                            toneName={expired ? "warning" : "success"}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-muted-foreground">
                          <span
                            dir={sa.oidcIssuer ? "ltr" : undefined}
                            className={cn(
                              "inline-flex items-center gap-1.5 px-1.5 font-mono wrap-anywhere",
                              sa.oidcIssuer
                                ? "bg-electric-ink/10 text-ink"
                                : "bg-muted text-foreground/65",
                            )}
                            title={sa.oidcSubjectPattern}
                          >
                            <Shield className="size-3 shrink-0" aria-hidden="true" />
                            {sa.oidcIssuer
                              ? `OIDC · ${issuerLabel(sa.oidcIssuer)}`
                              : t("settings.serviceAccounts.tokenOnly")}
                          </span>
                          <span>{meta.join(" · ")}</span>
                        </div>
                      </div>
                      {!expired && (
                        <div className="flex shrink-0 flex-wrap gap-2 self-start sm:self-auto">
                          <button
                            type="button"
                            onClick={() => setSaToConfigOidc(sa)}
                            aria-label={t(
                              sa.oidcIssuer ? "settings.oidc.editLabel" : "settings.oidc.addLabel",
                              { name: sa.name },
                            )}
                            className={rowActionButton}
                          >
                            {sa.oidcIssuer ? t("settings.oidc.edit") : t("settings.oidc.add")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSaToRevoke(sa)}
                            aria-label={t("settings.credentials.revokeNamed", { name: sa.name })}
                            className={rowDangerButton}
                          >
                            {t("settings.credentials.revoke")}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </DashboardCard>

      {saToRevoke && (
        <RevokeServiceAccountDialog
          open={!!saToRevoke}
          onClose={() => setSaToRevoke(null)}
          serviceAccountId={saToRevoke.id}
          serviceAccountName={saToRevoke.name}
        />
      )}

      {saToConfigOidc && (
        <OidcPolicyDialog
          open={!!saToConfigOidc}
          onClose={() => setSaToConfigOidc(null)}
          serviceAccountId={saToConfigOidc.id}
          serviceAccountName={saToConfigOidc.name}
          currentIssuer={saToConfigOidc.oidcIssuer}
          currentSubjectPattern={saToConfigOidc.oidcSubjectPattern}
          currentAudience={saToConfigOidc.oidcAudience}
        />
      )}

      <UpgradeToProDialog open={showUpgradeDialog} onClose={() => setShowUpgradeDialog(false)} />
    </>
  );
}
