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
import { authClient } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";

export default function TeamActivityPage() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "activity" });
  }, []);

  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const enabled = !!session?.user;
  const data = useQuery(api.audit.listActivityProjects, enabled ? {} : "skip");
  const projects = useMemo(() => (data?.projects ?? []) as ActivityProject[], [data?.projects]);
  const webhook = useQuery(api.audit.getAuditWebhook, enabled ? {} : "skip");

  return (
    <div className="site-enter site-sheet">
      <PageHeader title={t("dashboard.nav.activity")} />

      <div className="grid grid-cols-1 gap-px xl:grid-cols-5">
        <div className="bg-background flex min-w-0 flex-col xl:col-span-3">
          <ActivityProjectsCard
            projects={projects}
            isLoading={data === undefined || webhook === undefined}
          />
          <p className="border-t border-border px-5 py-4 text-[13px] leading-relaxed text-pretty text-muted-foreground sm:px-6">
            {t("team.note")}
          </p>
        </div>
        <div className="grid min-w-0 xl:col-span-2">
          <AuditExportCard webhook={data && webhook} />
        </div>
      </div>
    </div>
  );
}
