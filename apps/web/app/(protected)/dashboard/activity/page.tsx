"use client";

import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import { useEffect, useMemo } from "react";
import {
  ActivityProjectsCard,
  type ActivityProject,
} from "@/components/dashboard/activity-projects-card";
import { AuditExportCard } from "@/components/dashboard/audit-export-card";
import { PageHeader } from "@/components/dashboard/page-header";
import { type Stat, StatStrip } from "@/components/dashboard/stat-strip";
import { authClient } from "@/lib/auth";
import { formatTimeAgo } from "@/lib/format";
import { trackWebEvent } from "@/lib/posthog";

export default function TeamActivityPage() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "activity" });
  }, []);

  const { data: session } = authClient.useSession();
  const enabled = !!session?.user;
  const data = useQuery(api.audit.listActivityProjects, enabled ? {} : "skip");
  const projects = useMemo(() => (data?.projects ?? []) as ActivityProject[], [data?.projects]);
  const isLoading = data === undefined;

  const memberCount = projects.reduce((sum, project) => sum + project.memberCount, 0);
  const latest = useMemo(() => {
    let result: { project: ActivityProject; timestamp: number } | null = null;
    for (const project of projects) {
      if (!project.lastActivity) continue;
      if (!result || project.lastActivity.timestamp > result.timestamp) {
        result = { project, timestamp: project.lastActivity.timestamp };
      }
    }
    return result;
  }, [projects]);

  const stats: Stat[] = [
    {
      label: "Projects",
      value: projects.length,
      hint: "with audit history",
    },
    {
      label: "Members",
      value: memberCount,
      hint: "across active projects",
    },
    {
      label: "Last activity",
      value: latest ? formatTimeAgo(latest.timestamp) : "—",
      hint: latest ? latest.project.name : "no activity yet",
    },
    {
      label: "Export format",
      value: "JSONL",
      hint: "Datadog & Splunk",
    },
  ];

  return (
    <div className="site-enter site-sheet">
      <PageHeader
        title="Team activity"
        description="Audit timelines, project members, and SIEM export. Metadata only — secret values never leave your device."
      />

      <div className="dark stage *:border-t-0">
        <StatStrip stats={stats} isLoading={isLoading} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="panel flex min-w-0 flex-col overflow-hidden *:rounded-none *:shadow-none xl:col-span-3">
          <ActivityProjectsCard projects={projects} isLoading={isLoading} />
          <p className="border-t border-border px-5 py-4 text-[13px] leading-relaxed text-pretty text-muted-foreground sm:px-6">
            Timelines record actions, secret names, environments, counts, and collaborator emails.
            Secret values are encrypted on your device and never appear here or in exports.
          </p>
        </div>
        <div className="grid min-w-0 xl:col-span-2">
          <AuditExportCard />
        </div>
      </div>
    </div>
  );
}
