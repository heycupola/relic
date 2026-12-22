"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useConvex, useMutation, useQuery } from "convex/react";
import { Eye, EyeOff, FileJson, RefreshCw, Trash2, Webhook } from "lucide-react";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { Trans, useI18n } from "@/lib/i18n";
import { primaryButton, rowActionButton, rowDangerButton } from "@/lib/styles";
import { dashboardInput, CopyButton, DashboardCard, StatusLabel, tone } from "./primitives";

interface AuditExportButtonProps {
  projectId?: Id<"project">;
  projectSlug?: string;
  label?: string;
  className?: string;
}

export function AuditExportButton({
  projectId,
  projectSlug,
  label,
  className,
}: AuditExportButtonProps) {
  const { t } = useI18n();
  const convex = useConvex();
  const [isExporting, setIsExporting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const handleExport = async () => {
    setIsExporting(true);
    setMessage("");
    setError("");
    try {
      const result = projectId
        ? await convex.query(api.audit.exportAuditLog, { projectId })
        : await convex.query(api.audit.exportAuditLog, {});
      const date = new Date().toISOString().slice(0, 10);
      const filename = `relic-audit-${projectSlug ?? "workspace"}-${date}.jsonl`;
      const blob = new Blob([result.content], { type: "application/x-ndjson;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage(
        result.count === 0
          ? t("team.exportNone")
          : t(result.truncated ? "team.exportDoneRecent" : "team.exportDone", {
              count: result.count,
            }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("team.exportError"));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <span className={cn("inline-flex flex-col items-start gap-1", className)}>
      <button
        type="button"
        onClick={() => void handleExport()}
        disabled={isExporting}
        aria-busy={isExporting}
        className={rowActionButton}
      >
        <FileJson className="size-3" aria-hidden="true" />
        {isExporting ? t("team.exporting") : (label ?? t("team.download"))}
      </button>
      {message && (
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {message}
        </span>
      )}
      {error && (
        <span role="alert" className={cn("text-xs", tone.danger)}>
          {error}
        </span>
      )}
    </span>
  );
}

export function AuditExportCard() {
  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
  const { data: session } = authClient.useSession();
  const enabled = !!session?.user;
  const webhook = useQuery(api.audit.getAuditWebhook, enabled ? {} : "skip");
  const setAuditWebhook = useMutation(api.audit.setAuditWebhook);
  const removeAuditWebhook = useMutation(api.audit.removeAuditWebhook);

  const [url, setUrl] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (dirty || webhook === undefined) return;
    setUrl(webhook?.url ?? "");
  }, [webhook, dirty]);

  const save = async () => {
    if (!url.trim()) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await setAuditWebhook({ url: url.trim(), enabled: webhook?.enabled ?? true });
      setDirty(false);
      setNotice(t(webhook ? "team.webhookSaved" : "team.webhookCreated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("team.webhookError"));
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async () => {
    if (!webhook) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await setAuditWebhook({ url: webhook.url, enabled: !webhook.enabled });
      setNotice(t(webhook.enabled ? "team.webhookPaused" : "team.webhookResumed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("team.webhookError"));
    } finally {
      setSaving(false);
    }
  };

  const rotateSecret = async () => {
    if (!webhook) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await setAuditWebhook({
        url: webhook.url,
        enabled: webhook.enabled,
        rotateSecret: true,
      });
      setShowSecret(true);
      setNotice(t("team.webhookRotated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("team.webhookError"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await removeAuditWebhook({});
      setConfirmRemove(false);
      setDirty(false);
      setShowSecret(false);
      setUrl("");
      setNotice(t("team.webhookRemoved"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("team.webhookError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardCard
      title={t("team.export")}
      description={t("team.exportText")}
      action={
        webhook === undefined ? undefined : (
          <StatusLabel
            status={t(
              webhook ? (webhook.enabled ? "team.enabled" : "team.paused") : "team.notConfigured",
            )}
            toneName={webhook ? (webhook.enabled ? "success" : "warning") : "muted"}
          />
        )
      }
      bodyClassName="space-y-5"
    >
      {webhook === undefined ? (
        <div className="space-y-3 animate-pulse motion-reduce:animate-none" aria-busy="true">
          <span className="sr-only">{t("common.loading")}</span>
          <div className="h-3 w-24 bg-muted" />
          <div className="h-10 w-full bg-muted/70" />
          <div className="h-3 w-48 bg-muted/70" />
        </div>
      ) : (
        <>
          <div className="space-y-2">
            <label
              htmlFor="audit-webhook-url"
              className="block text-xs font-medium text-foreground"
            >
              {t("team.webhookUrl")}
            </label>
            <div className="flex flex-col gap-2">
              <input
                id="audit-webhook-url"
                type="url"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setDirty(true);
                  setError("");
                  setNotice("");
                }}
                placeholder="https://siem.example.com/audit"
                spellCheck={false}
                autoComplete="off"
                className={cn(dashboardInput, "min-h-11")}
              />
              <button
                type="button"
                onClick={() => void save()}
                disabled={
                  saving || !url.trim() || (!!webhook && !dirty && url.trim() === webhook.url)
                }
                aria-busy={saving}
                className={`self-start min-h-11 px-3.5 text-sm ${primaryButton}`}
              >
                {t(
                  saving ? "settings.saving" : webhook ? "team.webhookSave" : "team.webhookCreate",
                )}
              </button>
            </div>
            <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
              <Trans
                id="team.webhookNote"
                values={{
                  id: <code>svix-id</code>,
                  timestamp: <code>svix-timestamp</code>,
                  signature: <code>svix-signature</code>,
                }}
              />
            </p>
          </div>

          {webhook && (
            <>
              <div className="space-y-2 border-t border-border pt-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">{t("team.signingSecret")}</p>
                    <p className="text-[13px] leading-5 text-muted-foreground">
                      <Trans
                        id="team.signingText"
                        values={{ format: <code dir="ltr">id.timestamp.body</code> }}
                      />
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowSecret((visible) => !visible)}
                      className={rowActionButton}
                    >
                      {showSecret ? (
                        <EyeOff className="size-3" aria-hidden="true" />
                      ) : (
                        <Eye className="size-3" aria-hidden="true" />
                      )}
                      {t(showSecret ? "team.hide" : "team.reveal")}
                    </button>
                    <CopyButton
                      value={webhook.secret}
                      label={t("team.copySigning")}
                      className="border border-border px-2.5 py-1.5 text-xs hover:border-foreground"
                    >
                      {t("common.copy")}
                    </CopyButton>
                  </div>
                </div>
                <code className="block overflow-x-auto border border-border bg-muted/20 px-3 py-2 font-mono text-xs text-foreground">
                  {showSecret ? webhook.secret : "whsec_••••••••••••••••••••••••"}
                </code>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => void toggleEnabled()}
                  disabled={saving}
                  className={rowActionButton}
                >
                  {t(webhook.enabled ? "team.pause" : "team.resume")}
                </button>
                <button
                  type="button"
                  onClick={() => void rotateSecret()}
                  disabled={saving}
                  className={rowActionButton}
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  {t("team.rotateSecret")}
                </button>
                {confirmRemove ? (
                  <>
                    <span className="text-xs text-muted-foreground">{t("team.removeWebhook")}</span>
                    <button
                      type="button"
                      onClick={() => void remove()}
                      disabled={saving}
                      className={rowDangerButton}
                    >
                      {t("settings.remove")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      disabled={saving}
                      className={rowActionButton}
                    >
                      {t("common.cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(true)}
                    disabled={saving}
                    className={rowDangerButton}
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                    {t("settings.remove")}
                  </button>
                )}
              </div>

              {webhook.lastDeliveryAt !== null && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
                  <Webhook className="size-3.5" aria-hidden="true" />
                  <span>{t("team.lastDelivery")}</span>
                  {webhook.lastDeliveryStatus && (
                    <StatusLabel
                      status={webhook.lastDeliveryStatus}
                      toneName={webhook.lastDeliveryStatus === "success" ? "success" : "danger"}
                    />
                  )}
                  <span>{formatTimeAgo(webhook.lastDeliveryAt)}</span>
                  {webhook.lastDeliveryError && (
                    <span className={tone.danger}>{webhook.lastDeliveryError}</span>
                  )}
                </div>
              )}
            </>
          )}

          {error && (
            <p role="alert" className={cn("text-xs", tone.danger)}>
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-xs text-muted-foreground">
              {notice}
            </p>
          )}

          <div className="space-y-2 border-t border-border pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-foreground">{t("team.jsonl")}</p>
                <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
                  {t("team.jsonlText")}
                </p>
              </div>
              <AuditExportButton />
            </div>
          </div>
        </>
      )}
    </DashboardCard>
  );
}
