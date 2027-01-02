import {
  api,
  groupUsageApps,
  type Id,
  type UsageApp as SharedUsageApp,
  type UsagePlace,
} from "@repo/backend";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";

export type ProjectUsage = FunctionReturnType<typeof api.usage.getProjectUsage>;
export type UsageApp = SharedUsageApp<ProjectUsage["consumers"][number]>;
export type UsageKey = ProjectUsage["keys"][number];

/** The usage of the project in the address, and the app in it that runs in the place of `placeId`. */
export function useProjectUsage() {
  const { projectId = "", placeId } = useParams<{ projectId: string; placeId?: string }>() ?? {};
  const { data: session } = authClient.useSession();
  const usage = useQuery(
    api.usage.getProjectUsage,
    session?.user && projectId ? { projectId: projectId as Id<"project"> } : "skip",
  );
  const apps = useMemo(() => groupUsageApps(usage?.consumers ?? []), [usage]);
  const app = apps.find(({ places }) => places.some((place) => place.id === placeId)) ?? null;
  const base = `/dashboard/projects/${projectId}/usage`;
  return { usage, apps, app, base };
}

const KIND_LABELS: Partial<Record<UsagePlace["kind"], MessageKey>> = {
  repository: "usage.kind.device",
  service: "usage.kind.service",
  agent: "usage.kind.agent",
  preview: "usage.kind.preview",
  api_key: "usage.kind.apiKey",
  platform: "usage.kind.platform",
  grant: "usage.kind.grant",
  unidentified: "usage.kind.older",
};
const KIND_NAMES: Partial<Record<UsagePlace["kind"], string>> = {
  ci: "CI",
  kubernetes: "Kubernetes",
  terraform: "Terraform",
};

const DAY_MS = 86_400_000;

export function useUsageLabels() {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  return useMemo(() => {
    const placeLabel = ({ kind, device }: UsagePlace): string => {
      if (device !== null) return kind === "agent" ? t("usage.kind.agentOn", { device }) : device;
      const label = KIND_LABELS[kind];
      return label ? t(label) : (KIND_NAMES[kind] ?? kind);
    };
    return {
      placeLabel,
      placesLabel: (app: Pick<UsageApp, "places">) =>
        [...new Set(app.places.map(placeLabel))].join(", "),
      appName: (app: Pick<UsageApp, "name" | "places">) =>
        app.name ?? app.places[0]?.userEmail ?? t("usage.unknownApp"),
      /** Reads are recorded by UTC day. Noon is on the same day almost everywhere. */
      readDay: (day: number) => formatDate(day + DAY_MS / 2),
    };
  }, [t, formatDate]);
}
