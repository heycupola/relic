"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, FolderKanban, Users } from "lucide-react";
import Link from "next/link";
import { formatTimeAgo, pluralize, useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
import { describe } from "./activity-logs-card";
import { DashboardCard, EmptyState, StatusLabel } from "./primitives";

export interface ActivityProject {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isOwner: boolean;
  role: "owner" | "collaborator";
  owner: {
    id: string;
    email: string | null;
    name: string | null;
  };
  memberCount: number;
  lastActivity: {
    action: string;
    timestamp: number;
    userId: string;
  } | null;
  createdAt: number;
  updatedAt: number;
}

function ActivityProjectRow({ project }: { project: ActivityProject }) {
  const { t } = useI18n();
  const format = useFormat();
  const last = project.lastActivity
    ? describe(
        {
          _id: "",
          action: project.lastActivity.action,
          timestamp: project.lastActivity.timestamp,
          metadata: {},
        },
        t,
        format.formatDays,
      )
    : null;

  return (
    <li>
      <Link
        href={`/dashboard/activity/${project.id}`}
        className={cn(
          "flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/30 sm:px-6",
          focusRing,
        )}
      >
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/20"
          aria-hidden="true"
        >
          <FolderKanban className="size-3.5 text-foreground/60" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-medium text-foreground">{project.name}</span>
            <StatusLabel status={project.role} toneName={project.isOwner ? "success" : "info"} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Users className="size-3" aria-hidden="true" />
              {pluralize(project.memberCount, "member")}
            </span>
            {!project.isOwner && (
              <>
                <span className="text-foreground/20" aria-hidden="true">
                  ·
                </span>
                <span className="truncate">
                  owner {project.owner.name ?? project.owner.email ?? "unknown"}
                </span>
              </>
            )}
            <span className="text-foreground/20" aria-hidden="true">
              ·
            </span>
            {project.lastActivity && last ? (
              <span className="truncate">
                {last.text} {formatTimeAgo(project.lastActivity.timestamp)}
              </span>
            ) : (
              <span>no activity yet</span>
            )}
          </div>
          {project.description && (
            <p className="mt-1 truncate text-xs text-muted-foreground/80">{project.description}</p>
          )}
        </div>
        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function ActivityProjectsCard({
  projects,
  isLoading,
}: {
  projects: ActivityProject[];
  isLoading?: boolean;
}) {
  return (
    <DashboardCard
      title="Projects"
      description="Open a project to review its audit timeline, members, and metadata-only change history."
      bodyClassName="p-0 sm:p-0"
    >
      {isLoading ? (
        <div
          className="space-y-2.5 p-5 animate-pulse motion-reduce:animate-none sm:p-6"
          aria-busy="true"
        >
          <span className="sr-only">Loading projects…</span>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-12 w-full rounded-lg bg-muted/70" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="p-5 sm:p-6">
          <EmptyState icon={FolderKanban} title="No active projects yet">
            Create a project from the CLI or TUI and its team activity will show up here.
          </EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {projects.map((project) => (
            <ActivityProjectRow key={project.id} project={project} />
          ))}
        </ul>
      )}
    </DashboardCard>
  );
}
