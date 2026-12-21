"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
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
import { formatTimeAgo, pluralize, useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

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
        member.name?.trim() || member.email || `user ${member.userId.slice(0, 8)}…`,
      );
    }
    return labels;
  }, [activity?.members]);

  const logsWithActors = useMemo<ActionLog[]>(
    () =>
      logs.map((log) => ({
        ...log,
        actorLabel:
          memberLabels.get(log.userId) ??
          (log.userId ? `user ${log.userId.slice(0, 8)}…` : undefined),
      })) as ActionLog[],
    [logs, memberLabels],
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
          label: "Members",
          value: activity.members.length,
          hint: collaborators > 0 ? pluralize(collaborators, "collaborator") : "owner only",
        },
        {
          label: "Last activity",
          value: activity.lastActivity ? formatTimeAgo(activity.lastActivity.timestamp) : "—",
          hint: lastActivityLabel ?? "no activity yet",
        },
        {
          label: "Environments",
          value: activity.environments.length,
          hint:
            activity.environments.length > 0
              ? activity.environments
                  .slice(0, 2)
                  .map((environment) => environment.name)
                  .join(", ")
              : "none yet",
        },
        {
          label: "Created",
          value: new Date(activity.project.createdAt).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          }),
          hint: `${new Date(activity.project.createdAt).getFullYear()} · ${
            activity.project.canManage ? "owned" : "shared"
          }`,
        },
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:space-y-8 sm:px-6 sm:py-10 lg:px-12">
      <Link
        href="/dashboard/activity"
        className={`inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        All team activity
      </Link>

      {activity === undefined ? (
        <>
          <PageHeader
            title="Project activity"
            description="Loading project timeline and members…"
          />
          <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <CardSkeleton label="audit timeline" rows={5} />
            </div>
            <div className="space-y-4 sm:space-y-5">
              <CardSkeleton label="members" rows={2} />
              <CardSkeleton label="change timeline" rows={3} />
            </div>
          </div>
        </>
      ) : (
        <>
          <PageHeader
            title={activity.project.name}
            description={
              activity.project.description ??
              (activity.project.canManage
                ? "You own this project."
                : "Shared with you as a read-only collaborator.")
            }
            actions={
              projectId ? (
                <AuditExportButton
                  projectId={projectId}
                  projectSlug={activity.project.slug}
                  label="Export JSONL"
                />
              ) : undefined
            }
          />

          <StatStrip stats={stats} />

          <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-4 sm:gap-5 lg:col-span-2">
              {logsLoading ? (
                <CardSkeleton label="audit timeline" rows={5} />
              ) : (
                <ActivityLogsCard
                  logs={logsWithActors}
                  title="Audit timeline"
                  description="Metadata-only record of actions in this project. Secret values are never included."
                  emptyTitle="No audit events yet"
                  emptyDescription="Changes to secrets, environments, collaborators, and keys will appear here."
                  canLoadMore={canLoadMore}
                  isLoadingMore={isLoadingMore}
                  onLoadMore={loadMore}
                  className="lg:flex-1"
                />
              )}
            </div>
            <aside
              className="flex min-w-0 flex-col gap-4 sm:gap-5"
              aria-label="Members and change history"
            >
              <ProjectMembersCard
                members={activity.members}
                canManage={activity.project.canManage}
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
