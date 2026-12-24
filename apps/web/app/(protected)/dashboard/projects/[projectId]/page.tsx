"use client";

import { type Id, SecretValueType, api } from "@repo/backend";
import { useMutation, useQuery } from "convex/react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import { UnlockSkeleton } from "@/components/vault/unlock-card";
import { VaultWorkspace } from "@/components/vault/vault-workspace";
import { authClient } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { createUserKeys } from "@/lib/vault-crypto";
import type {
  VaultCreateSecretInput,
  VaultProject,
  VaultUpdateSecretInput,
} from "@/lib/vault-types";

export default function ProjectVaultPage() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "project_vault" });
  }, []);

  const { t } = useI18n();
  const params = useParams<{ projectId: string }>();
  const projectId = params?.projectId ?? "";
  const { data: session } = authClient.useSession();
  const authenticated = Boolean(session?.user);

  const userData = useQuery(api.user.getCurrentUser, authenticated ? {} : "skip");
  const project = useQuery(
    api.project.getProject,
    authenticated && projectId ? { projectId: projectId as Id<"project"> } : "skip",
  );
  const environmentsData = useQuery(
    api.environment.getProjectEnvironments,
    authenticated && projectId ? { projectId: projectId as Id<"project"> } : "skip",
  );
  const sharedData = useQuery(
    api.projectShare.listActiveSharedProjectsForCurrentUser,
    authenticated ? {} : "skip",
  );

  const environments = environmentsData ?? [];
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<string | null>(null);
  const activeEnvironmentId =
    selectedEnvironmentId &&
    environments.some((environment) => environment.id === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (environments[0]?.id ?? null);

  const environmentData = useQuery(
    api.environment.getEnvironmentData,
    activeEnvironmentId ? { environmentId: activeEnvironmentId as Id<"environment"> } : "skip",
  );

  const createSecret = useMutation(api.secret.createSecret);
  const updateSecret = useMutation(api.secret.updateSecret);
  const deleteSecret = useMutation(api.secret.deleteSecret);
  const createEnvironment = useMutation(api.environment.createEnvironment);
  const storeUserKeys = useMutation(api.userKey.storeUserKeys);

  const handleCreateSecret = useCallback(
    async (input: VaultCreateSecretInput) => {
      await createSecret({
        environmentId: input.environmentId as Id<"environment">,
        folderId: input.folderId ? (input.folderId as Id<"folder">) : undefined,
        key: input.key,
        encryptedValue: input.encryptedValue,
        valueType: input.valueType as SecretValueType,
        scope: input.scope,
        expectedKeyVersion: input.expectedKeyVersion,
      });
    },
    [createSecret],
  );

  const handleUpdateSecret = useCallback(
    async (input: VaultUpdateSecretInput) => {
      await updateSecret({
        secretId: input.secretId as Id<"secret">,
        updates: {
          key: input.updates.key,
          encryptedValue: input.updates.encryptedValue,
          valueType: input.updates.valueType as SecretValueType,
          scope: input.updates.scope,
        },
        expectedKeyVersion: input.expectedKeyVersion,
      });
    },
    [updateSecret],
  );

  const handleDeleteSecret = useCallback(
    async (input: { secretId: string }) => {
      await deleteSecret({ secretId: input.secretId as Id<"secret"> });
    },
    [deleteSecret],
  );

  const handleCreateEnvironment = useCallback(
    async (name: string) => {
      await createEnvironment({ projectId: projectId as Id<"project">, name });
    },
    [createEnvironment, projectId],
  );

  const handleCreateKeys = useCallback(
    async (password: string) => {
      const keys = await createUserKeys(password);
      await storeUserKeys(keys);
      return keys;
    },
    [storeUserKeys],
  );

  if (
    project === undefined ||
    userData === undefined ||
    environmentsData === undefined ||
    sharedData === undefined
  ) {
    return (
      <div className="site-enter site-sheet">
        <PageHeader back={{ href: "/dashboard/projects", label: t("vault.allProjects") }} />
        <UnlockSkeleton />
      </div>
    );
  }

  const share = sharedData.shares.find((entry) => entry.projectId === project.id);
  const ownerName = share
    ? share.ownerName !== "Unknown"
      ? share.ownerName
      : share.ownerEmail
    : undefined;
  const isOwner = project.ownerId === userData.id;

  const workspaceProject: VaultProject = {
    id: project.id,
    name: project.name,
    slug: project.slug,
    description: project.description,
    ownerId: project.ownerId,
    isArchived: project.isArchived,
    keyVersion: project.keyVersion,
    encryptedProjectKey: project.encryptedProjectKey,
    isOwner,
    ownerName,
    organizationName: project.organizationName ?? undefined,
  };

  const userKeys =
    userData.publicKey && userData.encryptedPrivateKey && userData.salt
      ? {
          publicKey: userData.publicKey,
          encryptedPrivateKey: userData.encryptedPrivateKey,
          salt: userData.salt,
        }
      : null;

  return (
    <VaultWorkspace
      project={workspaceProject}
      userKeys={userKeys}
      environments={environments}
      activeEnvironmentId={activeEnvironmentId}
      onSelectEnvironment={setSelectedEnvironmentId}
      environmentData={environmentData}
      isLoadingEnvironment={activeEnvironmentId !== null && environmentData === undefined}
      canEdit={project.canEdit}
      onCreateSecret={handleCreateSecret}
      onUpdateSecret={handleUpdateSecret}
      onDeleteSecret={handleDeleteSecret}
      onCreateEnvironment={project.canEdit ? handleCreateEnvironment : undefined}
      onCreateKeys={handleCreateKeys}
    />
  );
}
