import { UNKNOWN_MEMBER_MESSAGE, unknownRecipientMessage } from "@repo/backend";
import { ConvexError } from "convex/values";
import { useCallback } from "react";
import { getProtectedApi } from "../api";
import type { Project, ShareLimits, ShareProjectResult, ShareRole } from "../types/api";
import { getProjectKey } from "../utils/crypto";
import { emailLookupForms } from "../utils/email";
import {
  buildProjectKeyGrants,
  buildRotationPayload,
  wrapProjectKeyFor,
} from "../utils/keyRotation";
import type { ProjectKeySource } from "./useSecrets";

const MAX_ROTATION_ATTEMPTS = 3;
const MAX_GRANTS_PER_CALL = 100;

async function withTransientRetry(fn: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fn();
      return;
    } catch (error) {
      if (error instanceof ConvexError || attempt >= MAX_ROTATION_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
    }
  }
}

export function useSharing(
  projectId: string,
  project: Project | null,
  projectKey: ProjectKeySource | null,
  encryptedPrivateKey: string | null,
  salt: string | null,
  shareLimits: ShareLimits | null,
) {
  const encryptedProjectKeySource = projectKey?.encryptedProjectKey ?? null;
  const isOrganizationProject = !!project?.organizationId;

  const shareProject = useCallback(
    async (email: string, confirmPayment?: boolean): Promise<ShareProjectResult> => {
      const api = getProtectedApi();
      await api.ensureAuth();

      if (shareLimits && !shareLimits.hasPro) {
        const plan = await api.getProPlan();
        if (!plan.hasPro) {
          return {
            status: "requiresProPlan",
            checkoutUrl: plan.url || null,
            message: "Upgrade to Pro to add collaborators",
          };
        }
      }

      // The account's email, which can differ from what was typed in its capitals.
      let userEmail = email;
      let collaboratorKeyResult: { publicKey: string } | null = null;
      for (const form of emailLookupForms(email)) {
        collaboratorKeyResult = await api.getUserPublicKeyByEmail(form);
        if (collaboratorKeyResult) {
          userEmail = form;
          break;
        }
      }
      if (!collaboratorKeyResult) {
        // The server's one answer for an email that finds nobody, in the words it uses itself.
        if (isOrganizationProject) return { success: false, message: UNKNOWN_MEMBER_MESSAGE };
        const { email: ownEmail } = await api.getCurrentUser();
        return { success: false, message: unknownRecipientMessage(ownEmail) };
      }

      if (!encryptedProjectKeySource || !encryptedPrivateKey || !salt) {
        return { success: false, message: "Cannot share project: Project key not available" };
      }

      const projectKey = await getProjectKey(encryptedProjectKeySource, encryptedPrivateKey, salt);
      const encryptedProjectKey = await wrapProjectKeyFor(
        projectKey,
        collaboratorKeyResult.publicKey,
      );

      return await api.shareProject({
        projectId,
        userEmail,
        encryptedProjectKey,
        confirmPayment,
      });
    },
    [
      projectId,
      isOrganizationProject,
      encryptedProjectKeySource,
      encryptedPrivateKey,
      salt,
      shareLimits,
    ],
  );

  const revokeShare = useCallback(async (shareId: string) => {
    const api = getProtectedApi();
    await api.ensureAuth();
    await api.revokeShare(shareId);
  }, []);

  const setShareRole = useCallback(async (shareId: string, role: ShareRole) => {
    const api = getProtectedApi();
    await api.ensureAuth();
    await api.setShareRole(shareId, role);
  }, []);

  const buildPayload = useCallback(
    async (revokedShareId: string) => {
      if (!project || !encryptedProjectKeySource || !encryptedPrivateKey || !salt) {
        throw new Error("Cannot rotate: Missing keys");
      }

      const api = getProtectedApi();
      await api.ensureAuth();

      const [currentProjectKey, currentUser, { shares }, serviceAccounts, allSecrets, history] =
        await Promise.all([
          getProjectKey(encryptedProjectKeySource, encryptedPrivateKey, salt),
          api.getCurrentUser(),
          api.listProjectShares(projectId),
          api.listServiceAccounts(projectId),
          api.getAllSecretsForProject(projectId),
          api.getAllSecretHistoryForProject(projectId),
        ]);
      // An organization admin wraps the new key for the project's owner, not for themselves.
      const isOwner = project.ownerId === currentUser.id;
      const ownerPublicKey = isOwner ? currentUser.publicKey : project.ownerPublicKey;
      if (!ownerPublicKey) throw new Error("The project owner has no public key");

      return await buildRotationPayload({
        revokedShareId,
        currentProjectKey,
        ownerPublicKey,
        ...(isOwner ? {} : { ownerId: project.ownerId }),
        shares,
        serviceAccounts,
        secrets: allSecrets,
        history,
      });
    },
    [project, projectId, encryptedProjectKeySource, encryptedPrivateKey, salt],
  );

  const grantAccess = useCallback(
    async (keyVersion: number, members: Array<{ userId: string; publicKey: string | null }>) => {
      if (!encryptedProjectKeySource || !encryptedPrivateKey || !salt) {
        throw new Error("Cannot give access: Project key not available");
      }
      const api = getProtectedApi();
      await api.ensureAuth();
      const projectKey = await getProjectKey(encryptedProjectKeySource, encryptedPrivateKey, salt);
      const grants = await buildProjectKeyGrants(projectKey, members);
      for (let start = 0; start < grants.length; start += MAX_GRANTS_PER_CALL) {
        await api.grantProjectKeys({
          projectId,
          keyVersion,
          grants: grants.slice(start, start + MAX_GRANTS_PER_CALL),
        });
      }
    },
    [projectId, encryptedProjectKeySource, encryptedPrivateKey, salt],
  );

  const revokeShareWithRotation = useCallback(
    async (shareId: string) => {
      const api = getProtectedApi();
      await api.ensureAuth();

      const payload = await buildPayload(shareId);
      await withTransientRetry(() => api.revokeShareWithRotation({ shareId, ...payload }));
    },
    [buildPayload],
  );

  const completePendingRotation = useCallback(
    async (pendingRotationId: string) => {
      const api = getProtectedApi();
      await api.ensureAuth();

      // The removed collaborator's share is already revoked server-side, so every active share
      // returned here is rewrapped with the new project key.
      const payload = await buildPayload("");
      await withTransientRetry(() =>
        api.completePendingKeyRotation({ pendingRotationId, ...payload }),
      );
    },
    [buildPayload],
  );

  return {
    shareProject,
    revokeShare,
    revokeShareWithRotation,
    completePendingRotation,
    setShareRole,
    grantAccess,
  };
}
