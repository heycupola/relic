import { api, type Id } from "@repo/backend";
import { createLogger, trackError } from "@repo/logger";
import { useQuery } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getProtectedApi } from "../api";
import type { Project as ApiProject, SharedUser, ShareLimits } from "../types/api";

const logger = createLogger("tui");

export function useProject(projectId: string) {
  const projectData = useQuery(api.project.getProject, {
    projectId: projectId as Id<"project">,
  });

  // NOTE: Only owners and organization admins may list the people in a project.
  const canManage = projectData?.canManage ?? false;
  const sharesData = useQuery(
    api.projectShare.listActiveProjectSharesByProject,
    canManage ? { projectId: projectId as Id<"project"> } : "skip",
  );

  const [shareLimits, setShareLimits] = useState<ShareLimits | null>(null);
  const [limitsLoading, setLimitsLoading] = useState(false);

  const fetchShareLimits = useCallback(async () => {
    setLimitsLoading(true);
    try {
      const apiClient = getProtectedApi();
      await apiClient.ensureAuth();
      const limits = await apiClient.getShareLimits(projectId);
      setShareLimits(limits);
    } catch (err) {
      logger.error("Failed to fetch share limits:", err);
      trackError("tui", err, { action: "fetch_share_limits" });
      setShareLimits(null);
    } finally {
      setLimitsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (canManage) {
      fetchShareLimits();
    } else {
      setShareLimits(null);
      setLimitsLoading(false);
    }
  }, [canManage, fetchShareLimits]);

  const project = useMemo<ApiProject | null>(() => {
    if (!projectData) return null;
    return {
      id: projectData.id as string,
      name: projectData.name,
      slug: projectData.slug,
      description: projectData.description,
      ownerId: projectData.ownerId,
      ownerPublicKey: projectData.ownerPublicKey,
      organizationId: projectData.organizationId,
      organizationName: projectData.organizationName,
      canEdit: projectData.canEdit,
      canManage: projectData.canManage,
      isArchived: projectData.isArchived,
      keyVersion: projectData.keyVersion,
      encryptedProjectKey: projectData.encryptedProjectKey,
      createdAt: projectData.createdAt,
      updatedAt: projectData.updatedAt,
      shareUsageCount: 0,
    };
  }, [projectData]);

  const sharedUsers = useMemo<SharedUser[]>(() => {
    if (!sharesData?.shares) return [];
    return sharesData.shares.map((share) => ({
      id: share.id as string,
      email: share.userEmail,
      name: share.userName,
      publicKey: share.userPublicKey,
      sharedAt: share.sharedAt,
      role: share.role,
    }));
  }, [sharesData]);

  const isLoading =
    projectData === undefined || (canManage && (sharesData === undefined || limitsLoading));

  return {
    project,
    sharedUsers,
    shareLimits,
    isLoading,
    error: null,
    refetch: fetchShareLimits,
  };
}
