"use client";

import { useEffect } from "react";
import { UsageOverview } from "@/components/dashboard/usage/usage-overview";
import { trackWebEvent } from "@/lib/posthog";

export default function Page() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "project_usage" });
  }, []);

  return <UsageOverview />;
}
