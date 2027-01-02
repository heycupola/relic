"use client";

import { useEffect } from "react";
import { RetireAppPage } from "@/components/dashboard/usage/retire-app";
import { trackWebEvent } from "@/lib/posthog";

export default function Page() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "project_usage_retire" });
  }, []);

  return <RetireAppPage />;
}
