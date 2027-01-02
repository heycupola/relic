import { createLogger } from "@repo/logger";
import { useCallback, useEffect, useState } from "react";
import { type AgentPass, getAgentPassStore } from "../utils/agentPasses";

const logger = createLogger("tui");
const REFRESH_MS = 2_000;

/** The active job passes of a project, kept up to date while `isOpen`. */
export function useAgentPasses(projectId: string, isOpen: boolean) {
  const store = getAgentPassStore();
  const [passes, setPasses] = useState<AgentPass[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!store || !isOpen) return;
    let isCurrent = true;
    const load = async () => {
      try {
        const next = await store.list(projectId);
        if (isCurrent) setPasses(next);
      } catch (err) {
        logger.debug("Failed to load the job passes:", err);
        if (isCurrent) setError("Could not load the job passes.");
      }
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [store, projectId, isOpen]);

  const end = useCallback(
    async (id: string) => {
      if (!store) return;
      setError(null);
      const ended = await store.end(id).catch(() => false);
      if (ended) setPasses((now) => now?.filter((pass) => pass.id !== id) ?? null);
      else setError("The pass did not end. Close the agent to end it.");
    },
    [store],
  );

  return { isAvailable: store !== null, passes, error, end };
}
