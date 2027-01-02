import { createLogger } from "@repo/logger";
import { useCallback, useEffect, useRef, useState } from "react";
import { getPolicySuggestionLoader, type PolicySuggestionResult } from "../utils/policySuggestion";

const logger = createLogger("tui");

/** Loads the suggestion for a smaller agent policy when somebody asks for it. */
export function usePolicySuggestion(projectId: string) {
  const [result, setResult] = useState<PolicySuggestionResult | null>(null);
  const isMounted = useRef(true);
  const isLoading = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const loader = getPolicySuggestionLoader();
  const load = useCallback(async () => {
    if (!loader || isLoading.current) return;
    isLoading.current = true;
    setResult(null);
    let next: PolicySuggestionResult;
    try {
      next = await loader(projectId);
    } catch (err) {
      logger.debug("Failed to load the policy suggestion:", err);
      next = { problem: "Could not compare the agent policy. Try again." };
    }
    isLoading.current = false;
    if (isMounted.current) setResult(next);
  }, [loader, projectId]);

  return { result, load: loader ? load : null };
}
