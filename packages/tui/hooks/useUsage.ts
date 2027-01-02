import { createLogger } from "@repo/logger";
import { useEffect, useState } from "react";
import { getProtectedApi } from "../api";
import { type ProjectUsage, usageRows } from "../utils/usage";

const logger = createLogger("tui");

/** What the list can miss, or the keys that nobody reads any more. */
export function usageNote(usage: ProjectUsage): string | null {
  if (!usage.recording.enabled) return "Recording is off.";
  const unread = usage.keys.filter((key) => key.unread).length;
  if (unread > 0) {
    return `Nobody read ${unread} ${unread === 1 ? "key" : "keys"} for ${usage.unread.afterDays} days: relic usage unread`;
  }
  return null;
}

export function useUsage(projectId: string) {
  const [usage, setUsage] = useState<ProjectUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void (async () => {
      try {
        const api = getProtectedApi();
        await api.ensureAuth();
        const result = await api.getProjectUsage(projectId);
        if (isCurrent) setUsage(result);
      } catch (err) {
        logger.debug("Failed to load usage:", err);
        if (isCurrent) setError("Could not load the usage. Try again.");
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [projectId]);

  return {
    rows: usage ? usageRows(usage) : [],
    note: usage && usageNote(usage),
    isLoading: usage === null && error === null,
    error,
  };
}
