"use client";

import { cn } from "@repo/ui/lib/utils";
import { Folder, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  dashboardInput,
  EmptyState,
  ListSkeleton,
  SegmentedTabs,
  StatusLabel,
  tabStrip,
  type Tone,
} from "@/components/dashboard/primitives";
import { StatusBox } from "@/components/status-box";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import type { VaultUserKeys } from "@/lib/vault-types";
import { MasterPasswordSetup } from "./master-password-setup";

export type VaultProjectStatus = "owned" | "shared" | "restricted" | "archived";

export interface VaultProjectSummary {
  id: string;
  name: string;
  description?: string;
  status: VaultProjectStatus;
  isOwner: boolean;
  shareCount: number;
  ownerName?: string;
  organizationName?: string;
  updatedAt?: number;
}

type Filter = "all" | "mine" | "shared" | "archived";

/** Your own active projects are the normal case, so only the others get a label. */
const STATUS_META: Partial<Record<VaultProjectStatus, { label: MessageKey; tone: Tone }>> = {
  shared: { label: "dashboard.projects.status.shared", tone: "info" },
  restricted: { label: "dashboard.projects.status.locked", tone: "warning" },
  archived: { label: "dashboard.projects.status.archived", tone: "muted" },
};

const SEARCH_THRESHOLD = 6;

const RELIC = <code className="font-mono text-foreground">relic</code>;

function matchesFilter(project: VaultProjectSummary, filter: Filter) {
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

function ProjectRow({ project }: { project: VaultProjectSummary }) {
  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
  const meta = STATUS_META[project.status];
  const linkable =
    project.status === "shared" || (project.isOwner && project.status !== "archived");

  const details: string[] = [];
  if (project.organizationName) {
    details.push(project.organizationName);
  } else if (!project.isOwner && project.ownerName) {
    details.push(t("dashboard.projects.by", { owner: project.ownerName }));
  }
  if (project.isOwner && project.shareCount > 0) {
    details.push(t("dashboard.projects.collaborators", { count: project.shareCount }));
  }
  if (project.description) details.push(project.description);

  return (
    <li
      className={cn(
        "relative flex min-h-[4.25rem] items-center gap-4 px-5 py-3 sm:px-6",
        linkable
          ? "transition-colors focus-within:bg-muted/30 hover:bg-muted/30"
          : "text-foreground/65",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          {linkable ? (
            <Link
              href={`/dashboard/projects/${project.id}`}
              dir="auto"
              title={project.name}
              className="truncate text-sm font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-foreground"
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
          <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground">
            {details.join(" · ")}
          </p>
        )}
      </div>
      {project.updatedAt && (
        <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
          {t("vault.updated", { time: formatTimeAgo(project.updatedAt) })}
        </span>
      )}
    </li>
  );
}

function ProjectListSkeleton() {
  const { t } = useI18n();
  return (
    <div className="bg-background">
      <div aria-hidden="true" className={tabStrip}>
        <div className="ms-3 h-9 w-72 max-w-full bg-muted motion-safe:animate-pulse" />
      </div>
      <ListSkeleton label={t("dashboard.section.projects")} rows={6} />
    </div>
  );
}

interface ProjectsListProps {
  projects: VaultProjectSummary[];
  isLoading: boolean;
  hasKeys: boolean;
  keysCreated?: boolean;
  onCreateKeys: (password: string) => Promise<VaultUserKeys>;
  onKeysCreated?: () => void;
}

export function ProjectsList({
  projects,
  isLoading,
  hasKeys,
  keysCreated = false,
  onCreateKeys,
  onKeysCreated,
}: ProjectsListProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(
    () => ({
      all: projects.filter((project) => matchesFilter(project, "all")).length,
      mine: projects.filter((project) => matchesFilter(project, "mine")).length,
      shared: projects.filter((project) => matchesFilter(project, "shared")).length,
      archived: projects.filter((project) => matchesFilter(project, "archived")).length,
    }),
    [projects],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter(
      (project) =>
        matchesFilter(project, filter) &&
        (!q || project.name.toLowerCase().includes(q) || project.id.toLowerCase().includes(q)),
    );
  }, [projects, filter, query]);

  return (
    <div className="site-enter site-sheet">
      <PageHeader title={t("dashboard.projects.title")} />

      {!isLoading && !hasKeys && (
        <MasterPasswordSetup onCreate={onCreateKeys} onCreated={onKeysCreated} />
      )}

      {keysCreated && hasKeys && (
        <div className="bg-background px-5 py-5 sm:px-6">
          <StatusBox variant="success">{t("vault.keysReady")}</StatusBox>
        </div>
      )}

      {isLoading ? (
        <ProjectListSkeleton />
      ) : (
        <>
          {projects.length === 0 ? (
            <div className="bg-background p-5 sm:p-8">
              <EmptyState icon={Folder} title={t("dashboard.projects.empty")}>
                <Trans id="vault.noProjects" values={{ command: RELIC }} />
              </EmptyState>
            </div>
          ) : (
            <>
              <div
                className={cn(
                  tabStrip,
                  "-mb-px flex flex-col gap-3 bg-background sm:flex-row sm:items-center sm:justify-between sm:pe-6",
                )}
              >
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
                {projects.length > SEARCH_THRESHOLD && (
                  <label className="relative block max-sm:mx-3 sm:w-48">
                    <span className="sr-only">{t("dashboard.projects.searchLabel")}</span>
                    <Search
                      className="pointer-events-none absolute top-1/2 start-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t("dashboard.projects.search")}
                      className={cn(dashboardInput, "min-h-11 ps-9")}
                    />
                  </label>
                )}
              </div>

              {visible.length === 0 ? (
                <p className="bg-background px-5 py-12 text-center text-sm text-muted-foreground">
                  {query ? (
                    t("dashboard.projects.noMatches", { query: query.trim() })
                  ) : filter === "archived" ? (
                    t("dashboard.projects.noArchived")
                  ) : filter === "shared" ? (
                    t("dashboard.projects.noShared")
                  ) : (
                    <Trans id="vault.noActive" values={{ command: RELIC }} />
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-border bg-background">
                  {visible.map((project) => (
                    <ProjectRow key={project.id} project={project} />
                  ))}
                </ul>
              )}
            </>
          )}
          <p className="bg-background px-5 py-4 text-[13px] leading-5 text-muted-foreground sm:px-6">
            {t("vault.browserOnly")}
          </p>
        </>
      )}
    </div>
  );
}
