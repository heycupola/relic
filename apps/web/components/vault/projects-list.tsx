"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, FolderKanban, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  dashboardInput,
  EmptyState,
  SegmentedTabs,
  StatusLabel,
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
  if (project.updatedAt) {
    details.push(t("vault.updated", { time: formatTimeAgo(project.updatedAt) }));
  }

  const content = (
    <>
      <div className="flex items-start justify-between gap-4">
        <span className="grid size-10 place-items-center border border-border text-foreground/65 transition-colors group-hover:border-electric-ink/40 group-hover:bg-electric-ink/10 group-hover:text-ink">
          <FolderKanban className="size-4" aria-hidden="true" />
        </span>
        {meta && <StatusLabel status={t(meta.label)} toneName={meta.tone} />}
      </div>
      <div className="mt-auto min-w-0 pt-10">
        <p className="flex items-center gap-2 text-lg font-medium tracking-tight">
          <span className="truncate">{project.name}</span>
          {linkable && (
            <ArrowRight
              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1 rtl:-scale-x-100 rtl:group-hover:-translate-x-1"
              aria-hidden="true"
            />
          )}
        </p>
        <p className="mt-1 min-h-5 truncate text-[13px] leading-5 text-muted-foreground">
          {details.join(" · ")}
        </p>
      </div>
    </>
  );

  return (
    <li className="flex min-w-0 shadow-[1px_1px_0_var(--border)]">
      {linkable ? (
        <Link
          href={`/dashboard/projects/${project.id}`}
          className={cn(
            "group flex min-h-36 sm:min-h-44 w-full flex-col p-5 sm:p-6 transition-colors hover:bg-muted/30",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground",
          )}
        >
          {content}
        </Link>
      ) : (
        <div className="flex min-h-36 sm:min-h-44 w-full flex-col p-5 opacity-65 sm:p-6">
          {content}
        </div>
      )}
    </li>
  );
}

function ProjectGridSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" className="flex flex-col gap-px">
      <span className="sr-only">
        {t("dashboard.section.loading", { label: t("dashboard.section.projects") })}
      </span>
      <div aria-hidden="true" className="flex h-[4.25rem] items-center bg-background px-3">
        <div className="h-9 w-72 max-w-full bg-muted motion-safe:animate-pulse" />
      </div>
      <div
        aria-hidden="true"
        className="grid gap-px overflow-hidden bg-background sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[120rem]:grid-cols-5"
      >
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            className="flex min-h-36 flex-col p-5 shadow-[1px_1px_0_var(--border)] sm:min-h-44 sm:p-6"
          >
            <div className="size-10 bg-muted motion-safe:animate-pulse" />
            <div className="mt-10 h-[3.25rem] space-y-3 pt-1.5 motion-safe:animate-pulse">
              <div className="h-4 w-1/3 bg-muted" />
              <div className="h-3 w-1/2 bg-muted" />
            </div>
          </div>
        ))}
      </div>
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
        <ProjectGridSkeleton />
      ) : (
        <>
          {projects.length === 0 ? (
            <div className="bg-background p-5 sm:p-8">
              <EmptyState icon={FolderKanban} title={t("dashboard.projects.empty")}>
                <Trans id="vault.noProjects" values={{ command: RELIC }} />
              </EmptyState>
            </div>
          ) : (
            <>
              <div className="flex min-h-[4.25rem] flex-col gap-3 bg-background px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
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
                  <label className="relative block sm:w-48">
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
                <ul className="grid gap-px overflow-hidden bg-background sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[120rem]:grid-cols-5">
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
