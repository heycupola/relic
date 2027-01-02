"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  History,
  Building2,
  Archive,
  Ban,
  Bot,
  Check,
  FileDown,
  Fingerprint,
  FolderPlus,
  Key,
  KeyRound,
  Layers,
  LifeBuoy,
  type LucideIcon,
  MonitorSmartphone,
  Pencil,
  Plus,
  RotateCcw,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
  UserMinus,
  UserPlus,
  Upload,
  Users,
  UserX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFormat } from "@/lib/format";
import { type Translate, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
import {
  DashboardCard,
  EmptyState,
  SegmentedTabs,
  tabStrip,
  thinScrollbar,
  tone,
} from "./primitives";

export interface ActionLog {
  _id: string;
  action: string;
  userId?: string;
  actorLabel?: string;
  projectName?: string;
  environmentName?: string;
  timestamp: number;
  metadata?: {
    key?: string;
    newKey?: string;
    folderName?: string;
    environmentName?: string;
    sharedUserEmail?: string;
    deleteCount?: number;
    exportCount?: number;
    affectedValueCount?: number;
    keyRotated?: boolean;
    exportFormat?: string;
    reason?: string;
    apiKeyPrefix?: string;
    pushTarget?: string;
    pushDestination?: string;
    pushDryRun?: boolean;
    restoredVersion?: number;
    wasDeleted?: boolean;
    rotateEveryDays?: number;
    agentKeys?: string[];
    agentApproval?: string;
    agentDenial?: string;
    exitCode?: number;
    timedOut?: boolean;
    resetWith?: string;
    deviceName?: string;
    passkeyName?: string;
    appName?: string;
    usageRecording?: boolean;
  };
}

interface ActivityLogsCardProps {
  logs: ActionLog[];
  isLoading?: boolean;
  canLoadMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  className?: string;
  title?: string;
  description?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}

type Category = "all" | "secrets" | "projects" | "team" | "access" | "agents";

export interface Described {
  text: string;
  /** Rendered in mono after the text, e.g. a secret key or an email. */
  subject?: string;
  /** Rendered as normal text after the text, e.g. a count or the name of a device. */
  detail?: string;
  icon: LucideIcon;
  /** Something was deleted, removed or revoked. */
  isRemoval?: boolean;
  category: Exclude<Category, "all">;
}

function prefix(p: string | undefined) {
  return p ? `${p}…` : undefined;
}

const PUSH_TARGET_LABELS: Record<string, string> = {
  vercel: "Vercel",
  cloudflare: "Cloudflare",
  github: "GitHub Actions",
  fly: "Fly.io",
};

export function describe(
  log: ActionLog,
  t: Translate,
  formatDays: (days: number) => string,
): Described {
  const m = log.metadata ?? {};
  const agentKeys = m.agentKeys?.join(", ") || undefined;
  switch (log.action) {
    case "secret.created":
      return {
        text: t("dashboard.activity.secretCreated"),
        subject: m.key,
        icon: Plus,
        category: "secrets",
      };
    case "secret.updated":
      return {
        text: t("dashboard.activity.secretUpdated"),
        subject: m.newKey ?? m.key,
        icon: Pencil,
        category: "secrets",
      };
    case "secret.deleted":
      return {
        text: t("dashboard.activity.secretDeleted"),
        subject: m.key,
        icon: Trash2,
        isRemoval: true,
        category: "secrets",
      };
    case "secret.restored":
      return {
        text: m.restoredVersion
          ? t(
              m.wasDeleted
                ? "dashboard.activity.deletedSecretRestoredVersion"
                : "dashboard.activity.secretRestoredVersion",
              { version: m.restoredVersion },
            )
          : t(
              m.wasDeleted
                ? "dashboard.activity.deletedSecretRestored"
                : "dashboard.activity.secretRestored",
            ),
        subject: m.key,
        icon: RotateCcw,
        category: "secrets",
      };
    case "rotation.policy_updated":
      return {
        text: m.rotateEveryDays
          ? t("dashboard.activity.rotationSet", { duration: formatDays(m.rotateEveryDays) })
          : t("dashboard.activity.rotationCleared"),
        subject: m.key,
        icon: RefreshCw,
        category: "secrets",
      };
    case "secret.exported":
    case "secrets.bulk_exported":
      return {
        text: t("dashboard.activity.secretsExported"),
        detail: m.exportCount
          ? t("dashboard.activity.itemCount", { count: m.exportCount })
          : undefined,
        icon: FileDown,
        category: "secrets",
      };
    case "secrets.pushed": {
      const target = m.pushTarget && (PUSH_TARGET_LABELS[m.pushTarget] ?? m.pushTarget);
      return {
        text: target
          ? t(
              m.pushDryRun
                ? "dashboard.activity.pushPlannedTarget"
                : "dashboard.activity.pushedTarget",
              { target },
            )
          : t(m.pushDryRun ? "dashboard.activity.pushPlanned" : "dashboard.activity.pushed"),
        subject: m.pushDestination,
        detail: m.exportCount
          ? t("dashboard.activity.itemCount", { count: m.exportCount })
          : undefined,
        icon: Upload,
        category: "secrets",
      };
    }
    case "secrets.bulk.updated":
      return {
        text: t("dashboard.activity.bulkUpdated"),
        detail: m.affectedValueCount
          ? t("dashboard.activity.secretCount", { count: m.affectedValueCount })
          : undefined,
        icon: Layers,
        category: "secrets",
      };
    case "secrets.bulk_deleted":
      return {
        text: t("dashboard.activity.bulkDeleted"),
        detail: m.deleteCount
          ? t("dashboard.activity.secretCount", { count: m.deleteCount })
          : undefined,
        icon: Trash2,
        isRemoval: true,
        category: "secrets",
      };
    case "share.added":
      return {
        text: t("dashboard.activity.collaboratorAdded"),
        subject: m.sharedUserEmail,
        icon: UserPlus,
        category: "team",
      };
    case "share.revoked":
      return {
        text: t("dashboard.activity.collaboratorRemoved"),
        subject: m.sharedUserEmail,
        icon: UserMinus,
        isRemoval: true,
        category: "team",
      };
    case "share.role_updated":
      return {
        text: t("dashboard.activity.roleUpdated"),
        subject: m.sharedUserEmail,
        icon: Pencil,
        category: "team",
      };
    case "share.key_updated":
      return {
        text: t("dashboard.activity.collaboratorKeyUpdated"),
        icon: Key,
        category: "team",
      };
    case "project.created":
      return {
        text: t("dashboard.activity.projectCreated"),
        icon: Plus,
        category: "projects",
      };
    case "project.updated":
      return {
        text: t("dashboard.activity.projectUpdated"),
        icon: Pencil,
        category: "projects",
      };
    case "project.moved_to_organization":
      return {
        text: t("dashboard.activity.projectMoved"),
        icon: Building2,
        category: "projects",
      };
    case "project.transferred":
      return {
        text: t("dashboard.activity.projectTransferred"),
        icon: Users,
        category: "projects",
      };
    case "project.archived":
      return {
        text: t("dashboard.activity.projectArchived"),
        icon: Archive,
        category: "projects",
      };
    case "project.unarchived":
      return {
        text: t("dashboard.activity.projectRestored"),
        icon: Archive,
        category: "projects",
      };
    case "project.key_rotated":
    case "keys.rotated":
      return {
        text: t("dashboard.activity.keysRotated"),
        icon: Key,
        category: "projects",
      };
    case "environment.created":
      return {
        text: t("dashboard.activity.environmentCreated"),
        icon: Plus,
        category: "projects",
      };
    case "environment.updated":
      return {
        text: t("dashboard.activity.environmentUpdated"),
        icon: Pencil,
        category: "projects",
      };
    case "environment.deleted":
      return {
        text: t("dashboard.activity.environmentDeleted"),
        subject: m.environmentName,
        icon: Trash2,
        isRemoval: true,
        category: "projects",
      };
    case "folder.created":
      return {
        text: t("dashboard.activity.folderCreated"),
        subject: m.folderName && `${m.folderName}/`,
        icon: FolderPlus,
        category: "projects",
      };
    case "folder.updated":
      return {
        text: t("dashboard.activity.folderUpdated"),
        subject: m.folderName && `${m.folderName}/`,
        icon: Pencil,
        category: "projects",
      };
    case "folder.deleted":
      return {
        text: t("dashboard.activity.folderDeleted"),
        subject: m.folderName && `${m.folderName}/`,
        icon: Trash2,
        isRemoval: true,
        category: "projects",
      };
    case "apikey.created":
      return {
        text: t("dashboard.activity.apiKeyCreated"),
        subject: prefix(m.apiKeyPrefix),
        icon: KeyRound,
        category: "access",
      };
    case "apikey.revoked":
      return {
        text: t("dashboard.activity.apiKeyRevoked"),
        subject: prefix(m.apiKeyPrefix),
        icon: KeyRound,
        isRemoval: true,
        category: "access",
      };
    case "serviceaccount.created":
      return {
        text: t("dashboard.activity.serviceAccountCreated"),
        subject: prefix(m.apiKeyPrefix),
        icon: Bot,
        category: "access",
      };
    case "serviceaccount.revoked":
      return {
        text: t("dashboard.activity.serviceAccountRevoked"),
        subject: prefix(m.apiKeyPrefix),
        icon: Bot,
        isRemoval: true,
        category: "access",
      };
    case "serviceaccount.oidc_updated":
      return {
        text: t("dashboard.activity.oidcUpdated"),
        subject: prefix(m.apiKeyPrefix),
        icon: Shield,
        category: "access",
      };
    case "agent.requested":
      return {
        text: t("dashboard.activity.agentRequested"),
        subject: agentKeys,
        icon: Terminal,
        category: "agents",
      };
    case "agent.approved":
      return {
        text: t(
          m.agentApproval === "off"
            ? "dashboard.activity.agentAllowed"
            : m.agentApproval === "pass"
              ? "dashboard.activity.agentPass"
              : "dashboard.activity.agentApproved",
        ),
        subject: agentKeys,
        icon: Check,
        category: "agents",
      };
    case "agent.denied":
      return {
        text: t(
          m.agentDenial === "declined"
            ? "dashboard.activity.agentDeclined"
            : m.agentDenial === "policy"
              ? "dashboard.activity.agentRefused"
              : "dashboard.activity.agentNotApproved",
        ),
        subject: agentKeys,
        icon: Ban,
        category: "agents",
      };
    case "agent.finished":
      return {
        text:
          m.exitCode === undefined || m.timedOut
            ? t("dashboard.activity.agentStopped")
            : t("dashboard.activity.agentFinished", { code: m.exitCode }),
        subject: agentKeys,
        icon: Terminal,
        category: "agents",
      };
    case "user.keys_created":
      return {
        text: t("dashboard.activity.keysCreated"),
        icon: Key,
        category: "access",
      };
    case "user.password_changed":
      return {
        text: t(
          m.resetWith === "recovery_code"
            ? "dashboard.activity.passwordResetRecoveryCode"
            : m.resetWith === "passkey"
              ? "dashboard.activity.passwordResetPasskey"
              : m.resetWith === "device"
                ? "dashboard.activity.passwordResetDevice"
                : "dashboard.activity.passwordChanged",
        ),
        icon: Key,
        category: "access",
      };
    case "user.keys_rotated":
      return {
        text: t("dashboard.activity.accountKeysRotated"),
        icon: Key,
        category: "access",
      };
    case "user.recovery_code_created":
      return {
        text: t("dashboard.activity.recoveryCodeCreated"),
        icon: LifeBuoy,
        category: "access",
      };
    case "user.recovery_code_replaced":
      return {
        text: t("dashboard.activity.recoveryCodeReplaced"),
        icon: LifeBuoy,
        category: "access",
      };
    case "user.recovery_code_removed":
      return {
        text: t("dashboard.activity.recoveryCodeRemoved"),
        icon: LifeBuoy,
        isRemoval: true,
        category: "access",
      };
    case "user.passkey_unlock_added":
      return {
        text: t("dashboard.activity.passkeyUnlockAdded"),
        detail: m.passkeyName,
        icon: Fingerprint,
        category: "access",
      };
    case "user.passkey_unlock_removed":
      return {
        text: t("dashboard.activity.passkeyUnlockRemoved"),
        detail: m.passkeyName,
        icon: Fingerprint,
        isRemoval: true,
        category: "access",
      };
    case "user.device_unlocked":
      return {
        text: t("dashboard.activity.deviceUnlocked"),
        detail: m.deviceName,
        icon: MonitorSmartphone,
        category: "access",
      };
    case "app.retired":
      return {
        text: t("dashboard.activity.appRetired"),
        detail: m.appName,
        icon: Archive,
        isRemoval: true,
        category: "access",
      };
    case "app.state_confirmed":
      return {
        text: t("dashboard.activity.appStateConfirmed"),
        detail: m.appName,
        icon: Check,
        category: "access",
      };
    case "usage.recording_changed":
      return {
        text: t(
          m.usageRecording
            ? "dashboard.activity.usageRecordingOn"
            : "dashboard.activity.usageRecordingOff",
        ),
        icon: History,
        category: "access",
      };
    case "account.deleted":
      return {
        text: t("dashboard.activity.accountDeleted"),
        icon: UserX,
        isRemoval: true,
        category: "access",
      };
    case "onboarding.completed":
      return {
        text: t("dashboard.activity.onboardingCompleted"),
        icon: Check,
        category: "access",
      };
    default: {
      const text = log.action.replace(/[._]/g, " ");
      return {
        text: text.charAt(0).toUpperCase() + text.slice(1),
        icon: History,
        category: "projects",
      };
    }
  }
}

function contextOf(log: ActionLog) {
  const parts = [log.projectName, log.environmentName ?? log.metadata?.environmentName];
  const location = parts.filter(Boolean).join(" / ");
  const folder = log.metadata?.folderName;
  if (folder && !log.action.startsWith("folder.")) {
    return location ? `${location} · ${folder}/` : `${folder}/`;
  }
  return location || null;
}

const DAY_MS = 86_400_000;

export function ActivityLogsCard({
  logs,
  isLoading,
  canLoadMore,
  isLoadingMore,
  onLoadMore,
  className,
  title,
  description,
  emptyTitle,
  emptyDescription,
}: ActivityLogsCardProps) {
  const { t } = useI18n();
  const format = useFormat();
  const [category, setCategory] = useState<Category>("all");
  const observerTarget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = observerTarget.current;
    if (!canLoadMore || !onLoadMore || !target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isLoadingMore) onLoadMore();
      },
      { threshold: 0.1 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [canLoadMore, isLoadingMore, onLoadMore]);

  const groups = useMemo(() => {
    const now = Date.now();
    const result: { label: string; items: { log: ActionLog; d: Described }[] }[] = [];
    for (const log of logs) {
      const d = describe(log, t, format.formatDays);
      if (category !== "all" && d.category !== category) continue;
      const label = format.formatDayLabel(log.timestamp, now);
      const last = result[result.length - 1];
      if (last?.label === label) last.items.push({ log, d });
      else result.push({ label, items: [{ log, d }] });
    }
    return result;
  }, [logs, category, format, t]);

  if (isLoading) return null;

  return (
    <DashboardCard
      title={title ?? t("dashboard.activity.title")}
      description={description}
      className={className}
      bodyClassName="flex min-h-0 flex-col p-0 sm:p-0"
    >
      {logs.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-5 sm:p-6">
          <EmptyState icon={History} title={emptyTitle ?? t("dashboard.activity.empty")}>
            {emptyDescription ?? t("dashboard.activity.emptyDescription")}
          </EmptyState>
        </div>
      ) : (
        <>
          <div className={tabStrip}>
            <SegmentedTabs
              label={t("dashboard.activity.filter")}
              value={category}
              onChange={setCategory}
              options={[
                { value: "all", label: t("dashboard.filter.all") },
                { value: "secrets", label: t("dashboard.activity.secrets") },
                { value: "projects", label: t("dashboard.projects.title") },
                { value: "team", label: t("dashboard.activity.team") },
                { value: "access", label: t("dashboard.activity.access") },
                { value: "agents", label: t("dashboard.activity.agents") },
              ]}
            />
          </div>
          <div
            className={cn(
              // The last row fades out, so a cut row reads as "scroll for more".
              "max-h-[34rem] overflow-y-auto pb-8 [mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]",
              thinScrollbar,
            )}
          >
            {groups.length === 0 ? (
              <p
                role="status"
                className="px-5 py-8 text-center text-sm text-muted-foreground sm:px-6"
              >
                {t("dashboard.activity.noMatches")}
              </p>
            ) : (
              groups.map((group) => (
                <section
                  key={group.label}
                  aria-label={group.label}
                  className="not-first:border-t not-first:border-border"
                >
                  <h3 className="sticky top-0 z-10 border-b border-border bg-card px-5 py-2 text-xs text-muted-foreground sm:px-6">
                    {group.label}
                  </h3>
                  <ul className="divide-y divide-border">
                    {group.items.map(({ log, d }) => (
                      <ActivityRow key={log._id} log={log} d={d} format={format} />
                    ))}
                  </ul>
                </section>
              ))
            )}
            {canLoadMore && (
              <div ref={observerTarget} className="border-t border-border py-2 text-center text-sm">
                {isLoadingMore ? (
                  <span role="status" className="inline-block py-1.5 text-muted-foreground">
                    {t("dashboard.activity.loadingMore")}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={onLoadMore}
                    className={`px-3 py-1.5 text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
                  >
                    {t("dashboard.activity.loadOlder")}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </DashboardCard>
  );
}

function ActivityRow({
  log,
  d,
  format,
}: {
  log: ActionLog;
  d: Described;
  format: ReturnType<typeof useFormat>;
}) {
  const Icon = d.icon;
  const context = contextOf(log);
  const isRecent = Date.now() - log.timestamp < DAY_MS;

  return (
    <li className="flex items-start gap-3 px-5 py-3 transition-colors hover:bg-muted/30 sm:px-6">
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", d.isRemoval ? tone.danger : tone.muted)}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm wrap-anywhere text-foreground">
          {d.text}
          {d.subject ? (
            <>
              {" "}
              <code dir="ltr" className="font-mono text-xs text-foreground/70">
                {d.subject}
              </code>
            </>
          ) : (
            d.detail && <span className="text-muted-foreground"> · {d.detail}</span>
          )}
        </p>
        {(context || log.actorLabel) && (
          <p className="truncate text-xs leading-5 text-muted-foreground">
            {context && <bdi dir="ltr">{context}</bdi>}
            {context && log.actorLabel && " · "}
            {log.actorLabel && <bdi dir="auto">{log.actorLabel}</bdi>}
          </p>
        )}
      </div>
      <time
        dateTime={new Date(log.timestamp).toISOString()}
        title={format.formatDateTime(log.timestamp)}
        className="shrink-0 text-xs leading-5 tabular-nums text-muted-foreground"
      >
        {isRecent ? format.formatTimeAgo(log.timestamp) : format.formatClockTime(log.timestamp)}
      </time>
    </li>
  );
}
