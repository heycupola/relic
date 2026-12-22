"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, FolderKanban, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  dashboardInput,
  CardSkeleton,
  EmptyState,
  SegmentedTabs,
  StatusLabel,
  type Tone,
} from "@/components/dashboard/primitives";
import { SealMark } from "@/components/seal/mark";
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
      <div className="flex items-start justify-between gap-4">
        <SealMark className="size-10 text-foreground" />
        <StatusLabel status={meta.label} toneName={meta.tone} />
      </div>
      <div className="mt-auto min-w-0 pt-10">
        <p className="flex items-center gap-2 font-display text-xl tracking-[-0.025em] [font-stretch:108%] [font-weight:480]">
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
    <li className="flex min-w-0">
      {linkable ? (
        <Link
          href={`/dashboard/projects/${project.id}`}
          className={cn(
            "panel group flex min-h-48 w-full flex-col p-5 transition-[translate] duration-300 ease-[var(--brand-ease)] motion-safe:hover:-translate-y-0.5",
            focusRing,
          )}
        >
          {content}
        </Link>
      ) : (
        <div className="panel flex min-h-48 w-full flex-col p-5 opacity-65">{content}</div>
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
    <div className="site-enter site-sheet">
      <PageHeader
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
        <div>
          <StatusBox variant="success">
            Your encryption keys are ready. Projects shared with your email will appear here.
          </StatusBox>
        </div>
      )}

      {isLoading ? (
        <CardSkeleton label="projects" rows={4} />
      ) : (
        <>
          {projects.length === 0 ? (
            <div className="panel p-5 sm:p-8">
              <EmptyState icon={FolderKanban} title="No projects yet">
                Create a project from the CLI with{" "}
                <code className="font-mono text-foreground">relic</code>, or ask a project owner to
                share one with your email.
              </EmptyState>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
                      className="pointer-events-none absolute top-1/2 start-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search…"
                      className={cn(dashboardInput, "min-h-11 ps-9")}
                    />
                  </label>
                )}
              </div>

              {visible.length === 0 ? (
                <p className="panel px-5 py-12 text-center text-sm text-muted-foreground">
                  {query
                    ? `No projects match “${query.trim()}”.`
                    : filter === "archived"
                      ? "No archived projects."
                      : filter === "shared"
                        ? "Nobody has shared a project with you yet."
                        : "No active projects. Create one from the CLI with relic."}
                </p>
              ) : (
                <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {visible.map((project) => (
                    <ProjectRow key={project.id} project={project} />
                  ))}
                </ul>
              )}
            </>
          )}
          <p className="px-1 text-[13px] leading-5 text-muted-foreground">
            Decryption happens in your browser. Relic only stores encrypted values.
          </p>
        </>
      )}
    </div>
  );
}
