"use client";

import type { Id } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { KeyRound, Lock, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { MAX_API_KEYS } from "@/lib/plans";
import { primaryButton, rowActionButton, rowDangerButton, secondaryButton } from "@/lib/styles";
import { CreateApiKeyDialog } from "./create-api-key-dialog";
import { CardSkeleton, DashboardCard, EmptyState, StatusLabel, credentialRow } from "./primitives";
import { RevokeApiKeyDialog } from "./revoke-api-key-dialog";
import { UpgradeToProDialog } from "./upgrade-pro-dialog";

export interface ApiKeyItem {
  id: Id<"apiKey">;
  name: string;
  prefix: string;
  scopes: string[];
  projectId?: Id<"project">;
  lastUsedAt?: number;
  expiresAt?: number;
  revokedAt?: number;
  createdAt: number;
}

interface ApiKeysCardProps {
  apiKeys: ApiKeyItem[];
  projectNames?: Record<string, string>;
  isLoading?: boolean;
  hasPro: boolean;
}

const EXPIRING_SOON_MS = 7 * 86_400_000;

function isExpired(key: ApiKeyItem) {
  return !!key.expiresAt && key.expiresAt < Date.now();
}

export function ApiKeysCard({ apiKeys, projectNames, isLoading, hasPro }: ApiKeysCardProps) {
  const { t, locale } = useI18n();
  const { formatDate, formatTimeAgo } = useFormat();
  const limitHintId = useId();
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showUpgradeDialog, setShowUpgradeDialog] = useState(false);
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKeyItem | null>(null);

  if (isLoading) return <CardSkeleton label={t("settings.apiKeys.title")} rows={2} />;

  const visibleKeys = apiKeys.filter((k) => !k.revokedAt).sort((a, b) => b.createdAt - a.createdAt);
  const activeKeyCount = visibleKeys.filter((k) => !isExpired(k)).length;
  const atLimit = hasPro && activeKeyCount >= MAX_API_KEYS;

  const openCreate = () => (hasPro ? setShowCreateDialog(true) : setShowUpgradeDialog(true));

  return (
    <>
      <DashboardCard
        heading="h3"
        title={t("settings.apiKeys.title")}
        description={hasPro && t("settings.apiKeys.description")}
        action={
          <button
            type="button"
            onClick={openCreate}
            disabled={atLimit}
            aria-describedby={atLimit ? limitHintId : undefined}
            className={rowActionButton}
          >
            {hasPro ? (
              <Plus className="size-3" aria-hidden="true" />
            ) : (
              <Lock className="size-3" aria-hidden="true" />
            )}
            {t("settings.apiKeys.new")}
          </button>
        }
        footer={
          hasPro ? (
            <span id={limitHintId} className="tabular-nums">
              {t(atLimit ? "settings.apiKeys.atLimit" : "settings.apiKeys.count", {
                count: activeKeyCount.toLocaleString(locale),
                limit: MAX_API_KEYS.toLocaleString(locale),
              })}
            </span>
          ) : undefined
        }
        bodyClassName={visibleKeys.length > 0 ? "p-0 sm:p-0" : undefined}
      >
        {visibleKeys.length === 0 ? (
          hasPro ? (
            <EmptyState
              icon={KeyRound}
              title={t("settings.apiKeys.empty")}
              action={
                <button
                  type="button"
                  onClick={openCreate}
                  className={`min-h-11 px-3 py-2 text-sm ${primaryButton}`}
                >
                  {t("settings.apiKeys.createFirst")}
                </button>
              }
            >
              {t("settings.apiKeys.emptyDescription")}
            </EmptyState>
          ) : (
            <EmptyState
              icon={KeyRound}
              title={t("settings.apiKeys.proTitle")}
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
              {t("settings.apiKeys.proDescription")}
            </EmptyState>
          )
        ) : (
          <ul className={cn("divide-y divide-border", !hasPro && "bg-muted/20")}>
            {visibleKeys.map((key) => {
              const expired = isExpired(key);
              const expiringSoon =
                !expired && !!key.expiresAt && key.expiresAt - Date.now() < EXPIRING_SOON_MS;
              const project = key.projectId
                ? (projectNames?.[key.projectId] ?? t("settings.apiKeys.oneProject"))
                : t("settings.apiKeys.allProjects");
              const meta = [
                t("settings.credentials.created", { date: formatDate(key.createdAt) }),
                key.lastUsedAt
                  ? t("settings.credentials.used", { time: formatTimeAgo(key.lastUsedAt) })
                  : t("settings.credentials.neverUsed"),
              ];

              return (
                <li key={key.id} className={credentialRow}>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <bdi className="text-sm font-medium wrap-anywhere text-foreground">
                        {key.name}
                      </bdi>
                      <code dir="ltr" className="font-mono text-xs text-muted-foreground">
                        {key.prefix}…
                      </code>
                      {expired ? (
                        <StatusLabel
                          status={t("settings.credentials.expired")}
                          toneName="warning"
                        />
                      ) : expiringSoon ? (
                        <StatusLabel
                          status={t("settings.credentials.expires", {
                            date: formatDate(key.expiresAt!),
                          })}
                          toneName="warning"
                        />
                      ) : (
                        <StatusLabel status={t("settings.credentials.active")} toneName="success" />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-muted-foreground">
                      {key.scopes.map((scope) => (
                        <span
                          key={scope}
                          dir="ltr"
                          className="bg-muted px-1.5 font-mono wrap-anywhere text-foreground/70"
                        >
                          {scope}
                        </span>
                      ))}
                      <span className="wrap-anywhere">
                        <bdi>{project}</bdi> · {meta.join(" · ")}
                      </span>
                    </div>
                  </div>
                  {!expired && (
                    <button
                      type="button"
                      onClick={() => setKeyToRevoke(key)}
                      aria-label={t("settings.credentials.revokeNamed", { name: key.name })}
                      className={`self-start sm:self-auto ${rowDangerButton}`}
                    >
                      {t("settings.credentials.revoke")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DashboardCard>

      <CreateApiKeyDialog
        open={showCreateDialog}
        onClose={() => setShowCreateDialog(false)}
        activeKeyCount={activeKeyCount}
      />

      {keyToRevoke && (
        <RevokeApiKeyDialog
          open={!!keyToRevoke}
          onClose={() => setKeyToRevoke(null)}
          apiKeyId={keyToRevoke.id}
          apiKeyName={keyToRevoke.name}
        />
      )}

      <UpgradeToProDialog open={showUpgradeDialog} onClose={() => setShowUpgradeDialog(false)} />
    </>
  );
}
