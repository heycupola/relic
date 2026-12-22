"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, FolderKanban, Users } from "lucide-react";
import Link from "next/link";
import { useFormat } from "@/lib/format";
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
          className="flex size-8 shrink-0 items-center justify-center border border-border bg-muted/20"
          aria-hidden="true"
        >
          <FolderKanban className="size-3.5 text-foreground/60" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-medium text-foreground">{project.name}</span>
            <StatusLabel
              status={t(project.isOwner ? "team.owner" : "team.collaborator")}
              toneName={project.isOwner ? "success" : "info"}
            />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-5 text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Users className="size-3" aria-hidden="true" />
              {t("team.memberCount", { count: project.memberCount })}
            </span>
            {!project.isOwner && (
              <>
                <span className="text-foreground/20" aria-hidden="true">
                  ·
                </span>
                <span className="truncate">
                  {t("team.ownedBy", {
                    name: project.owner.name ?? project.owner.email ?? t("team.unknown"),
                  })}
                </span>
              </>
            )}
            <span className="text-foreground/20" aria-hidden="true">
              ·
            </span>
            {project.lastActivity && last ? (
              <span className="truncate">
                {last.text} · {format.formatTimeAgo(project.lastActivity.timestamp)}
              </span>
            ) : (
              <span>{t("dashboard.stats.noChanges")}</span>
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
  const { t } = useI18n();

  return (
    <DashboardCard
      title={t("dashboard.projects.title")}
      description={t("team.projectsDescription")}
      bodyClassName="p-0 sm:p-0"
    >
      {isLoading ? (
        <div
          className="space-y-2.5 p-5 animate-pulse motion-reduce:animate-none sm:p-6"
          aria-busy="true"
        >
          <span className="sr-only">
            {t("dashboard.section.loading", { label: t("dashboard.section.projects") })}
          </span>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-12 w-full bg-muted/70" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="p-5 sm:p-6">
          <EmptyState icon={FolderKanban} title={t("team.emptyProjects")}>
            {t("team.emptyProjectsText")}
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
