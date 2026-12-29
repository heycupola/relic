import { createLogger } from "@repo/logger";
import { useEffect, useState } from "react";
import { getProtectedApi } from "../api";
import type { AgentRun } from "../utils/agentRuns";

const logger = createLogger("tui");
const LIMIT = 50;

export function useAgentRuns(projectId: string) {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void (async () => {
      try {
        const api = getProtectedApi();
        await api.ensureAuth();
        const result = await api.listAgentRuns(projectId, LIMIT);
        if (isCurrent) setRuns(result.runs);
      } catch (err) {
        logger.debug("Failed to load agent runs:", err);
        if (isCurrent) setError("Could not load the agent runs. Try again.");
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [projectId]);

  return { runs, isLoading, error };
}
