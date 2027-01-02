import {
  type api,
  groupUsageApps,
  keysOfUsageApp,
  type UsageApp,
  type UsagePlace,
} from "@repo/backend";
import type { FunctionReturnType } from "convex/server";

export type ProjectUsage = FunctionReturnType<typeof api.usage.getProjectUsage>;
export type UsageConsumer = ProjectUsage["consumers"][number];
export type UsageKey = ProjectUsage["keys"][number];

const KIND_LABELS: Record<UsagePlace["kind"], string> = {
  repository: "unknown device",
  ci: "CI",
  service: "service account",
  kubernetes: "Kubernetes",
  terraform: "Terraform",
  agent: "coding agent",
  preview: "preview",
  api_key: "API key",
  platform: "deploy platform",
  grant: "temporary access",
  unidentified: "older Relic version",
};

/** Where an app runs. The CLI and the terminal UI say it the same way. */
export function usagePlaceLabel(place: UsagePlace): string {
  const label = KIND_LABELS[place.kind];
  if (place.device === null) return label;
  return place.kind === "agent" ? `${label} on ${place.device}` : place.device;
}

export function usageAppName(app: Pick<UsageApp, "name" | "places">): string {
  return app.name ?? app.places[0]?.userEmail ?? "unknown";
}

/** A suggestion says so, because only a person knows whether an app is gone. */
export function usageStateLabel(app: UsageApp): string {
  if (app.usedAfterRetirement) return "retired, still reads";
  if (app.state === "quiet" && !app.confirmed) return "quiet?";
  return app.state;
}

/** Whether a state needs a look. */
export function usageNeedsAttention(app: UsageApp): boolean {
  return app.usedAfterRetirement || (app.state === "quiet" && !app.confirmed);
}

export interface UsageRow {
  app: UsageApp<UsageConsumer>;
  keyCount: number;
}

export function usageRows(usage: ProjectUsage): UsageRow[] {
  return groupUsageApps(usage.consumers).map((app) => ({
    app,
    keyCount: keysOfUsageApp(app, usage.keys).length,
  }));
}
