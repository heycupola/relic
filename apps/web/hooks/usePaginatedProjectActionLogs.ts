import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { usePaginatedQuery } from "convex/react";

const PAGE_SIZE = 20;

export function usePaginatedProjectActionLogs(
  projectId: Id<"project"> | undefined,
  enabled: boolean,
) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.actionLog.loadActionLogsByProject,
    enabled && projectId ? { projectId } : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  return {
    logs: results || [],
    status,
    loadMore: () => loadMore(PAGE_SIZE),
    isLoading: status === "LoadingFirstPage",
    canLoadMore: status === "CanLoadMore",
    isLoadingMore: status === "LoadingMore",
  };
}
