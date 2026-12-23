"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import {
  ActivityLogsCard,
  type ActionLog,
  describe,
} from "@/components/dashboard/activity-logs-card";
import { AuditExportButton } from "@/components/dashboard/audit-export-card";
import { PageHeader } from "@/components/dashboard/page-header";
import { CardSkeleton } from "@/components/dashboard/primitives";
import { ProjectChangeTimelineCard } from "@/components/dashboard/project-change-timeline-card";
import { ProjectMembersCard } from "@/components/dashboard/project-members-card";
import { type Stat, StatStrip } from "@/components/dashboard/stat-strip";
import { usePaginatedProjectActionLogs } from "@/hooks/usePaginatedProjectActionLogs";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

export default function ProjectActivityPage() {
  const params = useParams<{ projectId: string }>();
  const projectId = params?.projectId as Id<"project"> | undefined;
  const { t } = useI18n();
  const format = useFormat();
  const { data: session } = authClient.useSession();
  const enabled = !!session?.user && !!projectId;

  const activity = useQuery(
    api.audit.getProjectActivity,
    enabled && projectId ? { projectId } : "skip",
  );
  const {
    logs,
    isLoading: logsLoading,
    canLoadMore,
    isLoadingMore,
    loadMore,
  } = usePaginatedProjectActionLogs(projectId, enabled);

  const memberLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const member of activity?.members ?? []) {
      labels.set(
        member.userId,
        member.name?.trim() ||
          member.email ||
          t("team.user", { id: `${member.userId.slice(0, 8)}…` }),
      );
    }
    return labels;
  }, [activity?.members, t]);

  const logsWithActors = useMemo<ActionLog[]>(
    () =>
      logs.map((log) => ({
        ...log,
        actorLabel:
          memberLabels.get(log.userId) ??
          (log.userId ? t("team.user", { id: `${log.userId.slice(0, 8)}…` }) : undefined),
      })) as ActionLog[],
    [logs, memberLabels, t],
  );

  const collaborators = activity
    ? activity.members.filter((member) => member.role === "collaborator").length
    : 0;
  const lastActivityLabel = activity?.lastActivity
    ? describe(
        {
          _id: "",
          action: activity.lastActivity.action,
          timestamp: activity.lastActivity.timestamp,
          metadata: {},
        },
        t,
        format.formatDays,
      ).text
    : null;

  const stats: Stat[] = activity
    ? [
        {
          label: t("team.members"),
          value: activity.members.length,
          hint:
            collaborators > 0
              ? t("dashboard.projects.collaborators", { count: collaborators })
              : t("team.ownerOnly"),
        },
        {
          label: t("dashboard.stats.lastActivity"),
          value: activity.lastActivity
            ? format.formatTimeAgo(activity.lastActivity.timestamp)
            : "—",
          hint: lastActivityLabel ?? t("dashboard.stats.noChanges"),
        },
        {
          label: t("vault.environments"),
          value: activity.environments.length,
          hint:
            activity.environments.length > 0
              ? activity.environments
                  .slice(0, 2)
                  .map((environment) => environment.name)
                  .join(", ")
              : t("dashboard.stats.noneYet"),
        },
        {
          label: t("team.created"),
          value: format.formatDate(activity.project.createdAt),
          hint:
            activity.project.organizationName ??
            t(activity.project.canManage ? "vault.ownedByYou" : "dashboard.projects.sharedWithMe"),
        },
      ]
    : [];

  return (
    <div className="site-enter site-sheet">
      {activity === undefined ? (
        <>
          <PageHeader
            back={{ href: "/dashboard/activity", label: t("team.all") }}
            title={t("team.projectActivity")}
            description={t("team.projectLoading")}
          />
          <div className="grid grid-cols-1 gap-px xl:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="grid min-w-0">
              <CardSkeleton label={t("team.timeline")} rows={5} />
            </div>
            <div className="flex min-w-0 flex-col gap-px">
              <CardSkeleton label={t("team.members")} rows={2} />
              <CardSkeleton label={t("team.changes")} rows={3} />
            </div>
          </div>
        </>
      ) : (
        <>
          <PageHeader
            back={{ href: "/dashboard/activity", label: t("team.all") }}
            title={activity.project.name}
            description={
              activity.project.description ??
              activity.project.organizationName ??
              t(activity.project.canManage ? "team.youOwn" : "team.sharedWithYou")
            }
            actions={
              projectId ? (
                <AuditExportButton
                  projectId={projectId}
                  projectSlug={activity.project.slug}
                  label={t("team.exportJsonl")}
                />
              ) : undefined
            }
          />

          <StatStrip stats={stats} />

          <div className="grid grid-cols-1 gap-px xl:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="flex min-w-0 flex-col gap-px">
              {logsLoading ? (
                <CardSkeleton label={t("team.timeline")} rows={5} />
              ) : (
                <ActivityLogsCard
                  logs={logsWithActors}
                  title={t("team.timeline")}
                  description={t("team.timelineText")}
                  emptyTitle={t("team.timelineEmpty")}
                  emptyDescription={t("team.timelineEmptyText")}
                  canLoadMore={canLoadMore}
                  isLoadingMore={isLoadingMore}
                  onLoadMore={loadMore}
                  className="flex-1"
                />
              )}
            </div>
            <aside
              className="flex min-w-0 flex-col gap-px *:last:flex-1"
              aria-label={t("team.asideLabel")}
            >
              <ProjectMembersCard
                members={activity.members}
                canManage={activity.project.canManage}
                canEdit={activity.project.canEdit}
                hasRoles={activity.project.organizationName !== null}
              />
              {projectId && (
                <ProjectChangeTimelineCard
                  projectId={projectId}
                  environments={activity.environments}
                  serverTime={activity.serverTime}
                  enabled={enabled}
                />
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
