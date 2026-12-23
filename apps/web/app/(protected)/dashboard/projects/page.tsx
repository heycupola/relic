"use client";

import { api } from "@repo/backend";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { ProjectsList, type VaultProjectSummary } from "@/components/vault/projects-list";
import { authClient } from "@/lib/auth";
import { trackWebEvent } from "@/lib/posthog";
import { createUserKeys } from "@/lib/vault-crypto";

const STATUS_ORDER = { owned: 0, shared: 0, restricted: 1, archived: 2 } as const;

export default function ProjectsPage() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "projects" });
  }, []);

  const { data: session } = authClient.useSession();
  const enabled = session?.user ? {} : "skip";

  const userData = useQuery(api.user.getCurrentUser, enabled);
  const ownedData = useQuery(api.project.listUserProjects, enabled);
  const sharedData = useQuery(api.projectShare.listActiveSharedProjectsForCurrentUser, enabled);
  const storeUserKeys = useMutation(api.userKey.storeUserKeys);

  const [keysCreated, setKeysCreated] = useState(false);

  const projects = useMemo<VaultProjectSummary[]>(() => {
    const byId = new Map<string, VaultProjectSummary>();

    for (const project of ownedData?.projects ?? []) {
      byId.set(project.id, {
        id: project.id,
        name: project.name,
        description: project.description,
        status: project.status,
        isOwner: true,
        shareCount: project.shareUsageCount ?? 0,
        organizationName: project.organizationName ?? undefined,
        updatedAt: project.updatedAt,
      });
    }

    for (const share of sharedData?.shares ?? []) {
      if (byId.has(share.projectId)) continue;
      byId.set(share.projectId, {
        id: share.projectId,
        name: share.projectName,
        status: share.status,
        isOwner: false,
        shareCount: 0,
        ownerName: share.ownerName !== "Unknown" ? share.ownerName : share.ownerEmail,
        organizationName: share.organizationName ?? undefined,
        updatedAt: share.sharedAt,
      });
    }

    return Array.from(byId.values()).sort(
      (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name),
    );
  }, [ownedData?.projects, sharedData?.shares]);

  const hasKeys = Boolean(userData?.publicKey && userData?.encryptedPrivateKey && userData?.salt);
  const isLoading = userData === undefined || ownedData === undefined || sharedData === undefined;

  const handleCreateKeys = async (password: string) => {
    const keys = await createUserKeys(password);
    await storeUserKeys(keys);
    return keys;
  };

  return (
    <ProjectsList
      projects={projects}
      isLoading={isLoading}
      hasKeys={hasKeys}
      keysCreated={keysCreated}
      onCreateKeys={handleCreateKeys}
      onKeysCreated={() => setKeysCreated(true)}
    />
  );
}
