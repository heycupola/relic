"use client";

import { cn } from "@repo/ui/lib/utils";
import { FolderKanban, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import {
  CopyButton,
  DashboardCard,
  EmptyState,
  SegmentedTabs,
  StatusLabel,
  type Tone,
  dashboardInput,
  thinScrollbar,
} from "./primitives";

export type ProjectStatus = "owned" | "shared" | "restricted" | "archived";

export interface DashboardProject {
  id: string;
  name: string;
  status: ProjectStatus;
  isOwner: boolean;
  shareCount: number;
  ownerName?: string;
  /** Created at for owned projects, shared at for projects shared with you. */
  since?: number;
}

type Filter = "all" | "mine" | "shared" | "archived";

/** Your own active projects are the normal case, so only the others get a label. */
const STATUS_META: Partial<Record<ProjectStatus, { label: MessageKey; tone: Tone }>> = {
  shared: { label: "dashboard.projects.status.shared", tone: "info" },
  restricted: { label: "dashboard.projects.status.locked", tone: "warning" },
  archived: { label: "dashboard.projects.status.archived", tone: "muted" },
};

const SEARCH_THRESHOLD = 6;

function matchesFilter(project: DashboardProject, filter: Filter) {
  const archived = project.status === "archived";
  switch (filter) {
    case "all":
      return !archived;
    case "mine":
      return project.isOwner && !archived;
    case "shared":
      return !project.isOwner && !archived;
    case "archived":
      return archived;
  }
}

export function ProjectsOverviewCard({ projects }: { projects: DashboardProject[] }) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(
    () => ({
      all: projects.filter((p) => matchesFilter(p, "all")).length,
      mine: projects.filter((p) => matchesFilter(p, "mine")).length,
      shared: projects.filter((p) => matchesFilter(p, "shared")).length,
      archived: projects.filter((p) => matchesFilter(p, "archived")).length,
    }),
    [projects],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter(
      (p) =>
        matchesFilter(p, filter) &&
        (!q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)),
    );
  }, [projects, filter, query]);

  const hasLocked = projects.some((p) => p.status === "restricted");
  const command = (
    <code dir="ltr" className="font-mono text-foreground">
      relic
    </code>
  );

  return (
    <DashboardCard
      title={t("dashboard.projects.title")}
      action={
        projects.length > SEARCH_THRESHOLD && (
          <label className="relative block w-36 sm:w-52">
            <span className="sr-only">{t("dashboard.projects.searchLabel")}</span>
            <Search
              className="pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("dashboard.projects.search")}
              className={cn(dashboardInput, "min-h-11 py-1 pe-2 ps-8")}
            />
          </label>
        )
      }
      footer={hasLocked && t("dashboard.projects.lockedHint")}
      bodyClassName="p-0 sm:p-0"
    >
      {projects.length === 0 ? (
        <div className="p-5 sm:p-6">
          <EmptyState icon={FolderKanban} title={t("dashboard.projects.empty")}>
            <Trans id="dashboard.projects.emptyDescription" values={{ command }} />
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="border-b border-border px-3 py-2 sm:px-4">
            <SegmentedTabs
              label={t("dashboard.projects.filter")}
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: t("dashboard.filter.all"), count: counts.all },
                { value: "mine", label: t("dashboard.projects.mine"), count: counts.mine },
                {
                  value: "shared",
                  label: t("dashboard.projects.sharedWithMe"),
                  count: counts.shared,
                },
                {
                  value: "archived",
                  label: t("dashboard.projects.archived"),
                  count: counts.archived,
                },
              ]}
            />
          </div>

          {visible.length === 0 ? (
            <p
              role="status"
              className="px-5 py-8 text-center text-sm wrap-anywhere text-muted-foreground sm:px-6"
            >
              {query ? (
                <Trans
                  id="dashboard.projects.noMatches"
                  values={{ query: <bdi>{query.trim()}</bdi> }}
                />
              ) : filter === "archived" ? (
                t("dashboard.projects.noArchived")
              ) : filter === "shared" ? (
                t("dashboard.projects.noShared")
              ) : (
                t("dashboard.projects.noActive")
              )}
            </p>
          ) : (
            <ul
              className={cn(
                "max-h-[360px] min-[120rem]:max-h-[34rem] divide-y divide-border overflow-y-auto",
                thinScrollbar,
              )}
            >
              {visible.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  date={project.since ? formatDate(project.since) : undefined}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </DashboardCard>
  );
}

function ProjectRow({ project, date }: { project: DashboardProject; date?: string }) {
  const { t } = useI18n();
  const meta = STATUS_META[project.status];
  const shortId = project.id.length > 10 ? `${project.id.slice(0, 10)}…` : project.id;
  const canOpen = project.status === "shared" || (project.isOwner && project.status !== "archived");

  const details: string[] = [];
  if (!project.isOwner && project.ownerName)
    details.push(t("dashboard.projects.by", { owner: project.ownerName }));
  if (project.isOwner && project.shareCount > 0)
    details.push(t("dashboard.projects.collaborators", { count: project.shareCount }));
  if (date)
    details.push(
      project.isOwner
        ? t("dashboard.projects.created", { date })
        : t("dashboard.projects.shared", { date }),
    );

  return (
    <li className="relative flex items-center gap-3 px-5 py-3 transition-colors focus-within:bg-muted/30 hover:bg-muted/30 sm:px-6">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          {canOpen ? (
            <Link
              href={`/dashboard/projects/${project.id}`}
              dir="auto"
              title={project.name}
              className="truncate text-sm font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-foreground"
            >
              {project.name}
            </Link>
          ) : (
            <span dir="auto" className="truncate text-sm font-medium" title={project.name}>
              {project.name}
            </span>
          )}
          {meta && <StatusLabel status={t(meta.label)} toneName={meta.tone} />}
        </div>
        {details.length > 0 && (
          <p className="mt-0.5 text-xs leading-5 wrap-anywhere text-muted-foreground">
            {details.join(" · ")}
          </p>
        )}
      </div>
      <CopyButton
        value={project.id}
        label={t("dashboard.projects.copyId", { name: project.name })}
        className="relative -me-2 px-2 font-mono text-xs"
      >
        <span dir="ltr" className="hidden sm:inline">
          {shortId}
        </span>
      </CopyButton>
    </li>
  );
}
