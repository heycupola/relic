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
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";

export default function TeamActivityPage() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "activity" });
  }, []);

  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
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
      label: t("dashboard.projects.title"),
      value: projects.length,
      hint: t("team.withHistory"),
    },
    {
      label: t("team.members"),
      value: memberCount,
      hint: t("team.acrossProjects"),
    },
    {
      label: t("dashboard.stats.lastActivity"),
      value: latest ? formatTimeAgo(latest.timestamp) : "—",
      hint: latest ? latest.project.name : t("dashboard.stats.noChanges"),
    },
    {
      label: t("team.exportFormat"),
      value: "JSONL",
      hint: "Datadog & Splunk",
    },
  ];

  return (
    <div className="site-enter site-sheet">
      <PageHeader title={t("team.title")} description={t("team.description")} />

      <StatStrip stats={stats} isLoading={isLoading} />

      <div className="grid grid-cols-1 gap-px xl:grid-cols-5">
        <div className="bg-background flex min-w-0 flex-col xl:col-span-3">
          <ActivityProjectsCard projects={projects} isLoading={isLoading} />
          <p className="border-t border-border px-5 py-4 text-[13px] leading-relaxed text-pretty text-muted-foreground sm:px-6">
            {t("team.note")}
          </p>
        </div>
        <div className="grid min-w-0 xl:col-span-2">
          <AuditExportCard />
        </div>
      </div>
    </div>
  );
}
