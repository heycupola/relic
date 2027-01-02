"use client";

import { useEffect } from "react";
import { UsageAppPage } from "@/components/dashboard/usage/usage-app";
import { trackWebEvent } from "@/lib/posthog";

export default function Page() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "project_usage_app" });
  }, []);

  return <UsageAppPage />;
}
