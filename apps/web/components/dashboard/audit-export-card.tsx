"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useConvex, useMutation, useQuery } from "convex/react";
import { Eye, EyeOff, FileJson, RefreshCw, Trash2, Webhook } from "lucide-react";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth";
import { formatTimeAgo, pluralize } from "@/lib/format";
import { primaryButton, rowActionButton, rowDangerButton } from "@/lib/styles";
import { CopyButton, DashboardCard, StatusLabel, tone } from "./primitives";

interface AuditExportButtonProps {
  projectId?: Id<"project">;
  projectSlug?: string;
  label?: string;
  className?: string;
}

export function AuditExportButton({
  projectId,
  projectSlug,
  label = "Download JSON Lines",
  className,
}: AuditExportButtonProps) {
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
          ? "No events to export yet."
          : `Exported ${pluralize(result.count, "event")}${result.truncated ? " (most recent)" : ""}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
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
        {isExporting ? "Exporting…" : label}
      </button>
      {message && (
        <span className="text-[11px] text-muted-foreground" aria-live="polite">
          {message}
        </span>
      )}
      {error && (
        <span role="alert" className={cn("text-[11px]", tone.danger)}>
          {error}
        </span>
      )}
    </span>
  );
}

export function AuditExportCard() {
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
      setNotice(webhook ? "Webhook saved." : "Webhook created.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save webhook");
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
      setNotice(webhook.enabled ? "Deliveries paused." : "Deliveries resumed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update webhook");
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
      setNotice("Signing secret rotated. Update your receiver.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate signing secret");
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
      setNotice("Webhook removed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove webhook");
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardCard
      title="Audit export"
      description="Send workspace audit events to your SIEM with Svix-compatible signatures, or download JSON Lines for Datadog and Splunk HTTP intake."
      action={
        webhook === undefined ? undefined : (
          <StatusLabel
            status={webhook ? (webhook.enabled ? "enabled" : "paused") : "not configured"}
            toneName={webhook ? (webhook.enabled ? "success" : "warning") : "muted"}
          />
        )
      }
      bodyClassName="space-y-5"
    >
      {webhook === undefined ? (
        <div className="space-y-3 animate-pulse motion-reduce:animate-none" aria-busy="true">
          <span className="sr-only">Loading audit export settings…</span>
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
              Webhook URL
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
                className="w-full border border-border bg-background p-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground focus:border-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
              />
              <button
                type="button"
                onClick={() => void save()}
                disabled={
                  saving || !url.trim() || (!!webhook && !dirty && url.trim() === webhook.url)
                }
                aria-busy={saving}
                className={`self-start px-3 py-2 text-xs ${primaryButton}`}
              >
                {saving ? "Saving…" : webhook ? "Save webhook" : "Create webhook"}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground text-pretty">
              HTTPS only. Deliveries include <code>svix-id</code>, <code>svix-timestamp</code>, and{" "}
              <code>svix-signature</code> headers. Only metadata is sent — secret values never leave
              your device.
            </p>
          </div>

          {webhook && (
            <>
              <div className="space-y-2 border-t border-border pt-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-xs font-medium text-foreground">Signing secret</p>
                    <p className="text-[11px] text-muted-foreground">
                      Verify each delivery with HMAC-SHA256 over <code>id.timestamp.body</code>.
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
                      {showSecret ? "Hide" : "Reveal"}
                    </button>
                    <CopyButton
                      value={webhook.secret}
                      label="Copy signing secret"
                      className="border border-border px-2 py-1.5 text-xs hover:border-foreground"
                    >
                      Copy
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
                  {webhook.enabled ? "Pause deliveries" : "Resume deliveries"}
                </button>
                <button
                  type="button"
                  onClick={() => void rotateSecret()}
                  disabled={saving}
                  className={rowActionButton}
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  Rotate secret
                </button>
                {confirmRemove ? (
                  <>
                    <span className="text-xs text-muted-foreground">Remove this webhook?</span>
                    <button
                      type="button"
                      onClick={() => void remove()}
                      disabled={saving}
                      className={rowDangerButton}
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      disabled={saving}
                      className={rowActionButton}
                    >
                      Cancel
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
                    Remove
                  </button>
                )}
              </div>

              {webhook.lastDeliveryAt !== null && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
                  <Webhook className="size-3.5" aria-hidden="true" />
                  <span>Last delivery</span>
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
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-medium text-foreground">JSON Lines export</p>
                <p className="text-[11px] leading-relaxed text-muted-foreground text-pretty">
                  One JSON object per line with Datadog (<code>message</code>, <code>ddsource</code>
                  , <code>service</code>, <code>ddtags</code>, <code>date</code>) and Splunk HEC (
                  <code>event</code>, <code>time</code>, <code>host</code>, <code>source</code>,{" "}
                  <code>sourcetype</code>) fields.
                </p>
              </div>
              <AuditExportButton label="Download JSON Lines" />
            </div>
          </div>
        </>
      )}
    </DashboardCard>
  );
}
