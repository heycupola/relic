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
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:space-y-8 sm:px-6 sm:py-10 lg:px-12">
      <PageHeader
        title="Team activity"
        description="Audit timelines, project members, and SIEM export. Metadata only — secret values never leave your device."
      />

      <StatStrip stats={stats} isLoading={isLoading} />

      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-5">
        <div className="min-w-0 space-y-3 lg:col-span-3">
          <ActivityProjectsCard projects={projects} isLoading={isLoading} />
          <p className="px-1 text-xs leading-relaxed text-muted-foreground text-pretty">
            Timelines record actions, secret names, environments, counts, and collaborator emails.
            Secret values are encrypted on your device and never appear here or in exports.
          </p>
        </div>
        <div className="min-w-0 lg:col-span-2">
          <AuditExportCard />
        </div>
      </div>
    </div>
  );
}
