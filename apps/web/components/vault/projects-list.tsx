"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, FolderKanban, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  CardSkeleton,
  DashboardCard,
  EmptyState,
  SegmentedTabs,
  StatusLabel,
  type Tone,
} from "@/components/dashboard/primitives";
import { StatusBox } from "@/components/status-box";
import { formatTimeAgo, pluralize } from "@/lib/format";
import { focusRing } from "@/lib/styles";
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
  updatedAt?: number;
}

type Filter = "all" | "mine" | "shared" | "archived";

const STATUS_META: Record<VaultProjectStatus, { label: string; tone: Tone }> = {
  owned: { label: "active", tone: "success" },
  shared: { label: "shared", tone: "info" },
  restricted: { label: "locked", tone: "warning" },
  archived: { label: "archived", tone: "muted" },
};

const SEARCH_THRESHOLD = 6;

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
  const meta = STATUS_META[project.status];
  const linkable =
    project.status === "shared" || (project.isOwner && project.status !== "archived");

  const details: string[] = [];
  if (!project.isOwner && project.ownerName) details.push(`by ${project.ownerName}`);
  if (project.isOwner && project.shareCount > 0) {
    details.push(pluralize(project.shareCount, "collaborator"));
  }
  if (project.updatedAt) details.push(`updated ${formatTimeAgo(project.updatedAt)}`);

  const content = (
    <>
      <span
        className="flex size-8 shrink-0 items-center justify-center border border-border bg-muted/30 font-mono text-xs font-medium text-foreground/70 uppercase"
        aria-hidden="true"
      >
        {project.name.slice(0, 2)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{project.name}</span>
          <StatusLabel status={meta.label} toneName={meta.tone} />
        </div>
        {details.length > 0 && (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{details.join(" · ")}</p>
        )}
      </div>
      {linkable && (
        <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
    </>
  );

  return (
    <li>
      {linkable ? (
        <Link
          href={`/dashboard/projects/${project.id}`}
          className={cn(
            "flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/30 sm:px-5",
            focusRing,
          )}
        >
          {content}
        </Link>
      ) : (
        <div className="flex items-center gap-3 px-4 py-3 opacity-70 sm:px-5">{content}</div>
      )}
    </li>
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
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:space-y-8 sm:px-6 sm:py-10 lg:px-12">
      <PageHeader
        eyebrow="~/dashboard/projects"
        title="Projects"
        description="Open a project to view, add, and edit secrets. Values decrypt in your browser."
      />

      {!isLoading && !hasKeys && (
        <MasterPasswordSetup
          title="Set up your encryption keys"
          description="Create a master password to encrypt secrets and unlock projects in the browser. Your keys are generated on this device and protected by Argon2id."
          onCreate={onCreateKeys}
          onCreated={onKeysCreated}
        />
      )}

      {keysCreated && hasKeys && (
        <StatusBox variant="success">
          Your encryption keys are ready. Projects shared with your email will appear here.
        </StatusBox>
      )}

      {isLoading ? (
        <CardSkeleton label="projects" rows={4} />
      ) : (
        <DashboardCard
          title="Your projects"
          description="Everything you own or can access. Shared projects are read-only."
          footer="Decryption happens in your browser. Relic only stores encrypted values."
          bodyClassName="p-0 sm:p-0"
        >
          {projects.length === 0 ? (
            <div className="p-4 sm:p-5">
              <EmptyState icon={FolderKanban} title="No projects yet">
                Create a project from the CLI with{" "}
                <code className="font-mono text-foreground">relic</code>, or ask a project owner to
                share one with your email.
              </EmptyState>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <SegmentedTabs
                  label="Filter projects"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "all", label: "All", count: counts.all },
                    { value: "mine", label: "Mine", count: counts.mine },
                    { value: "shared", label: "Shared with me", count: counts.shared },
                    { value: "archived", label: "Archived", count: counts.archived },
                  ]}
                />
                {projects.length > SEARCH_THRESHOLD && (
                  <label className="relative block sm:w-48">
                    <span className="sr-only">Search projects</span>
                    <Search
                      className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search…"
                      className="w-full border border-border bg-background py-1.5 pr-2.5 pl-8 text-xs text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/50 focus-visible:border-foreground focus-visible:outline-none"
                    />
                  </label>
                )}
              </div>

              {visible.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">
                  {query
                    ? `No projects match “${query.trim()}”.`
                    : filter === "archived"
                      ? "No archived projects."
                      : filter === "shared"
                        ? "Nobody has shared a project with you yet."
                        : "No active projects. Create one from the CLI with relic."}
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {visible.map((project) => (
                    <ProjectRow key={project.id} project={project} />
                  ))}
                </ul>
              )}
            </>
          )}
        </DashboardCard>
      )}
    </div>
  );
}
