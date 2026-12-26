import {
  createProjectKey,
  decryptWithAES,
  encryptSecret,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { ErrorCode } from "../convex/lib/errors";
import { SecretValueType } from "../convex/lib/types";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  mockBilling,
  modules,
  randomString,
  setPlan,
  type TestUser,
} from "./setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const SYNTHETIC = {
  DATABASE_URL: "postgres://synthetic:not-real@db.invalid:5432/app",
  STRIPE_SECRET_KEY: "sk_test_synthetic_not_a_real_key",
  UNRELATED_TOKEN: "synthetic-unrelated-token",
};

function expectNoSecretMaterial(value: unknown) {
  const json = JSON.stringify(value);
  for (const field of ["payload", "wrappedKey", "encryptedValue", "encryptedProjectKey"]) {
    expect(json).not.toContain(`"${field}"`);
  }
  for (const plaintext of Object.values(SYNTHETIC)) {
    expect(json).not.toContain(plaintext);
  }
}

describe("Protected environments", () => {
  let t: TestConvex<typeof schema>;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let projectId: Id<"project">;
  let projectKey: CryptoKey;
  let environmentId: Id<"environment">;
  let folderId: Id<"folder">;
  let secretIds: Record<keyof typeof SYNTHETIC, Id<"secret">>;

  async function createProject(owner: TestUser) {
    const { encryptedProjectKey } = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey,
      name: `project-${randomString()}`,
    });
    if (result.status !== "success" || !result.projectId) {
      throw new Error(`Project creation failed: ${result.message}`);
    }
    return {
      id: result.projectId as Id<"project">,
      key: await unwrapAESKeyWithRSA(encryptedProjectKey, owner.privateKey!),
      encryptedProjectKey,
    };
  }

  async function protect(protectedValue = true) {
    return await alice.asUser.mutation(api.environment.setEnvironmentProtection, {
      environmentId,
      isProtected: protectedValue,
    });
  }

  async function fileProtectedRead(
    requester: TestUser,
    overrides: Partial<{
      environment: string;
      folder: string;
      keys: string[];
      allKeys: boolean;
      durationMs: number;
      reason: string;
    }> = {},
  ) {
    return await requester.asUser.mutation(api.accessRequest.create, {
      projectId,
      environment: "production",
      folder: "api",
      keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
      durationMs: HOUR_MS,
      ...overrides,
    });
  }

  async function approveProtectedRead(approver: TestUser, requestId: string) {
    return await approver.asUser.mutation(api.accessRequest.approveProtectedRead, {
      requestId,
      expiresAt: Date.now() + HOUR_MS,
    });
  }

  async function loadRows() {
    return await t.run(async (ctx) => ({
      requests: await ctx.db.query("accessRequest").collect(),
      logs: await ctx.db.query("actionLog").collect(),
    }));
  }

  async function actionLogs() {
    const { logs } = await loadRows();
    return logs.sort((a, b) => a.timestamp - b.timestamp);
  }

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);

    [alice, bob, carol] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
    await setPlan(t, alice.userId, "pro");

    const project = await createProject(alice);
    projectId = project.id;
    projectKey = project.key;

    const bobProjectKey = await wrapAESKeyWithRSA(
      projectKey,
      await importPublicKey(bob.publicKey!),
    );
    await alice.asUser.action(api.projectShare.shareProject, {
      projectId,
      userEmail: bob.email,
      encryptedProjectKey: bobProjectKey,
    });

    environmentId = (
      await alice.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: "production",
      })
    ).id;
    folderId = (
      await alice.asUser.mutation(api.folder.createFolder, {
        environmentId,
        name: "api",
      })
    ).id;

    const ids: Partial<Record<keyof typeof SYNTHETIC, Id<"secret">>> = {};
    for (const [key, value] of Object.entries(SYNTHETIC) as [keyof typeof SYNTHETIC, string][]) {
      const { id } = await alice.asUser.mutation(api.secret.createSecret, {
        environmentId,
        folderId,
        key,
        encryptedValue: await encryptSecret(projectKey, value),
        valueType: SecretValueType.String,
      });
      ids[key] = id;
    }
    secretIds = ids as typeof secretIds;
  });

  afterEach(() => {
    vi.useRealTimers();
    mockBilling.reset();
  });

  test("only the owner can protect or unprotect an environment, and it is audited", async () => {
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.environment.setEnvironmentProtection, {
          environmentId,
          isProtected: true,
        }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );

    expect(await protect(true)).toEqual({ success: true, isProtected: true });
    const environments = await alice.asUser.query(api.environment.getProjectEnvironments, {
      projectId,
    });
    expect(environments.find((e) => e.id === environmentId)?.isProtected).toBe(true);

    const validation = await alice.asUser.query(api.environment.getSecretsCacheValidation, {
      projectId,
      environmentId,
    });
    expect(validation).toMatchObject({ isProtected: true });

    const logs = await actionLogs();
    const protectionLog = logs.find((log) => log.action === "environment.protection_updated");
    expect(protectionLog).toMatchObject({
      environmentId,
      environmentName: "production",
      metadata: { isProtected: true },
    });

    expect(await protect(false)).toEqual({ success: true, isProtected: false });
    const data = await bob.asUser.query(api.environment.getEnvironmentData, { environmentId });
    expect(data.environment.isProtected).toBe(false);
    expect(data.secrets.every((s) => s.encryptedValue !== "")).toBe(true);
  });

  test("protected environments release no ciphertext without a grant", async () => {
    await protect(true);

    for (const user of [alice, bob]) {
      await expectConvexError(
        () =>
          user.asUser.mutation(api.secret.exportSecrets, {
            projectId,
            environmentName: "production",
            folderName: "api",
          }),
        ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
      );
    }

    const envData = await alice.asUser.query(api.environment.getEnvironmentData, {
      environmentId,
    });
    expect(envData.environment.isProtected).toBe(true);
    expect(envData.secrets.every((secret) => secret.encryptedValue === "")).toBe(true);

    const single = await alice.asUser.query(api.secret.getSecret, {
      secretId: secretIds.DATABASE_URL,
    });
    expect(single.encryptedValue).toBe("");

    const history = await alice.asUser.query(api.secretHistory.getSecretHistoryByKey, {
      projectId,
      environmentName: "production",
      folderName: "api",
      key: "DATABASE_URL",
    });
    expect(history.secret.encryptedValue).toBeNull();
    expect(history.encryptedProjectKey).toBe("");
    expect(history.versions.every((version) => version.encryptedValue === "")).toBe(true);

    await expectConvexError(
      () =>
        alice.asUser.mutation(api.secretHistory.revealSecretHistoryByKey, {
          projectId,
          environmentName: "production",
          folderName: "api",
          key: "DATABASE_URL",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );
  });

  test("a member request needs a second member to approve, then releases only its scope", async () => {
    await protect(true);

    const request = await fileProtectedRead(bob);
    expect(request).toMatchObject({
      kind: "protected_read",
      allKeys: false,
      status: "pending",
      environment: "production",
      folder: "api",
      environmentId,
      folderId,
    });
    expect(await fileProtectedRead(alice, { folder: undefined })).toMatchObject({
      folder: null,
      environmentId,
      folderId: null,
    });

    await expectConvexError(
      () => bob.asUser.query(api.accessRequest.getForReview, { requestId: request.id }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    await expectConvexError(
      () => approveProtectedRead(bob, request.id),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    await expectConvexError(
      () => carol.asUser.query(api.accessRequest.getForReview, { requestId: request.id }),
      ErrorCode.REQUEST_NOT_FOUND,
    );
    await expectConvexError(
      () => carol.asUser.query(api.accessRequest.listForOwner, { projectId }),
      ErrorCode.PROJECT_NOT_FOUND,
    );

    const incoming = await alice.asUser.query(api.accessRequest.listForOwner, { projectId });
    expect(incoming.map((row) => row.id)).toContain(request.id);
    const review = await alice.asUser.query(api.accessRequest.getForReview, {
      requestId: request.id,
    });
    expect(review.ownerCanApprove).toBe(true);
    expect(review.source).toMatchObject({
      ready: true,
      environmentId,
      folderId,
    });

    await approveProtectedRead(alice, request.id);
    const rowsAfterApproval = await loadRows();
    expect(rowsAfterApproval.requests.find((row) => row._id === request.id)).toMatchObject({
      status: "approved",
      approvedBy: alice.userId,
      via: "approval",
    });
    expect(rowsAfterApproval.logs.some((log) => log.action === "access.grant_approved")).toBe(true);

    const result = await bob.asUser.mutation(api.secret.exportSecrets, {
      projectId,
      environmentName: "production",
      folderName: "api",
      keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
    });
    expect(result.count).toBe(2);
    expect(result.authorization).toMatchObject({
      id: request.id,
      via: "approval",
      approverId: alice.userId,
    });
    const decrypted = await decryptWithAES(
      projectKey,
      result.secrets.find((secret) => secret.key === "DATABASE_URL")!.encryptedValue,
    );
    expect(decrypted).toBe(SYNTHETIC.DATABASE_URL);
    expect(rowsAfterApproval.logs.some((log) => log.action === "access.grant_used")).toBe(false);

    const logs = await actionLogs();
    const useLog = logs.find((log) => log.action === "access.grant_used");
    expect(useLog).toMatchObject({
      environmentId,
      metadata: {
        accessRequestId: request.id,
        accessKind: "protected_read",
        requesterId: bob.userId,
        approverId: alice.userId,
        accessVia: "approval",
      },
    });
    expectNoSecretMaterial(useLog);

    // The grant is scoped to its folder and keys.
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
          keys: ["UNRELATED_TOKEN"],
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );
    await expectConvexError(
      () =>
        alice.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
          authorizationId: request.id,
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );

    await alice.asUser.mutation(api.accessRequest.revoke, { requestId: request.id });
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
          keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );
  });

  test("an audited history reveal logs the grant's use and the export", async () => {
    await protect(true);
    const reveal = () =>
      bob.asUser.mutation(api.secretHistory.revealSecretHistoryByKey, {
        projectId,
        environmentName: "production",
        folderName: "api",
        key: "DATABASE_URL",
        audit: true,
      });
    const readLogs = async () =>
      (await actionLogs()).filter((log) =>
        ["access.grant_used", "secret.exported"].includes(log.action),
      );

    await expectConvexError(reveal, ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED);
    expect(await readLogs()).toEqual([]);

    const request = await fileProtectedRead(bob);
    await approveProtectedRead(alice, request.id);
    const history = await reveal();
    expect(await decryptWithAES(projectKey, history.secret.encryptedValue!)).toBe(
      SYNTHETIC.DATABASE_URL,
    );

    const logs = await readLogs();
    expect(logs).toHaveLength(2);
    expect(logs.find((log) => log.action === "access.grant_used")).toMatchObject({
      userId: bob.userId,
      environmentId,
      metadata: { accessRequestId: request.id, keyCount: 1 },
    });
    const exported = logs.find((log) => log.action === "secret.exported");
    expect(exported).toMatchObject({ userId: bob.userId, environmentId });
    expect(exported?.metadata).toEqual({
      secretId: secretIds.DATABASE_URL,
      key: "DATABASE_URL",
      folderId,
      folderName: "api",
      exportCount: 1,
    });
    expectNoSecretMaterial(logs);
  });

  test("an approval names the reviewed location and is refused for any other", async () => {
    await protect(true);
    const request = await fileProtectedRead(bob);
    const { source } = await alice.asUser.query(api.accessRequest.getForReview, {
      requestId: request.id,
    });
    expect(source).toMatchObject({ environmentId, folderId });
    const approve = (location: { environmentId?: Id<"environment">; folderId?: Id<"folder"> }) =>
      alice.asUser.mutation(api.accessRequest.approveProtectedRead, {
        requestId: request.id,
        expiresAt: Date.now() + HOUR_MS,
        ...location,
      });

    // The request names a folder, so neither the root nor a folder without its environment is it.
    for (const location of [{ environmentId }, { folderId }]) {
      await expectConvexError(
        () => approve(location),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed during review",
        { reviewChanged: true },
      );
    }

    // After the review, the names of the request move to another protected environment.
    await alice.asUser.mutation(api.environment.updateEnvironment, {
      environmentId,
      name: "archive",
    });
    const other = (
      await alice.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: "production",
      })
    ).id;
    await alice.asUser.mutation(api.folder.createFolder, { environmentId: other, name: "api" });
    await alice.asUser.mutation(api.environment.setEnvironmentProtection, {
      environmentId: other,
      isProtected: true,
    });

    await expectConvexError(
      () => approve({ environmentId, folderId }),
      ErrorCode.INVALID_RESOURCE_STATE,
      "changed during review",
    );
    expect((await loadRows()).requests).toMatchObject([{ status: "pending" }]);

    // An older CLI names no location, and its approval covers what the names mean now.
    await approve({});
    expect((await loadRows()).requests).toMatchObject([
      { status: "approved", environmentId: other },
    ]);
  });

  test("an approval that names the reviewed location is granted for it", async () => {
    await protect(true);
    const request = await fileProtectedRead(bob);
    await alice.asUser.mutation(api.accessRequest.approveProtectedRead, {
      requestId: request.id,
      expiresAt: Date.now() + HOUR_MS,
      environmentId,
      folderId,
    });
    expect((await loadRows()).requests).toMatchObject([
      { status: "approved", environmentId, folderId },
    ]);
  });

  test("a grant expires and stops releasing values", async () => {
    await protect(true);
    const request = await fileProtectedRead(bob, { keys: [], allKeys: true });
    await approveProtectedRead(alice, request.id);

    expect(
      (
        await bob.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
        })
      ).count,
    ).toBe(3);

    const past = Date.now() - 1;
    await t.run(async (ctx) => {
      await ctx.db.patch(request.id as Id<"accessRequest">, {
        expiresAt: past,
        openUntil: past,
      });
    });
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );
  });

  test("the owner can request access too, approved by a collaborating second member", async () => {
    await protect(true);
    const request = await fileProtectedRead(alice, {
      keys: [],
      allKeys: true,
    });
    expect(request.kind).toBe("protected_read");
    expect(request.allKeys).toBe(true);

    await expectConvexError(
      () => approveProtectedRead(alice, request.id),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );

    const incoming = await bob.asUser.query(api.accessRequest.listForOwner, { projectId });
    expect(incoming.map((row) => row.id)).toContain(request.id);
    const review = await bob.asUser.query(api.accessRequest.getForReview, {
      requestId: request.id,
    });
    expect(review.ownerCanApprove).toBe(true);

    await approveProtectedRead(bob, request.id);
    const result = await alice.asUser.mutation(api.secret.exportSecrets, {
      projectId,
      environmentName: "production",
      folderName: "api",
    });
    expect(result.authorization).toMatchObject({ id: request.id, approverId: bob.userId });
    expect(result.count).toBe(3);
  });

  test("a grant stops working when its approver loses project access", async () => {
    await protect(true);
    const request = await fileProtectedRead(alice, { keys: [], allKeys: true });
    await approveProtectedRead(bob, request.id);

    const share = await bob.asUser.query(api.projectShare.getProjectShareByProjectForCurrentUser, {
      projectId,
    });
    await alice.asUser.action(api.projectShare.revokeShare, { shareId: share!.id });

    await expectConvexError(
      () =>
        alice.asUser.mutation(api.secret.exportSecrets, {
          projectId,
          environmentName: "production",
          folderName: "api",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
      "no longer has access",
    );
  });

  test("break-glass needs a written reason, notifies every owner, and is audited", async () => {
    await protect(true);

    for (const reason of ["", "   "]) {
      await expectConvexError(
        () =>
          bob.asUser.mutation(api.accessRequest.createOverride, {
            projectId,
            environment: "production",
            folder: "api",
            keys: [],
            allKeys: true,
            reason,
          }),
        ErrorCode.INVALID_ARGUMENTS,
      );
    }
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.accessRequest.createOverride, {
          projectId,
          environment: "production",
          folder: "api",
          keys: [],
          allKeys: true,
          reason: "INC-1",
          durationMs: 5 * HOUR_MS,
        }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expectConvexError(
      () =>
        carol.asUser.mutation(api.accessRequest.createOverride, {
          projectId,
          environment: "production",
          folder: "api",
          keys: [],
          allKeys: true,
          reason: "INC-1",
        }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );

    const override = await bob.asUser.mutation(api.accessRequest.createOverride, {
      projectId,
      environment: "production",
      folder: "api",
      keys: [],
      allKeys: true,
      durationMs: 30 * MINUTE_MS,
      reason: "INC-123 hotfix",
    });
    expect(override).toMatchObject({
      kind: "protected_read",
      allKeys: true,
      status: "approved",
      via: "break_glass",
      approvedBy: bob.userId,
      reason: "INC-123 hotfix",
    });
    expect(override.expiresAt).toBeGreaterThan(Date.now());

    const logs = await actionLogs();
    const overrideLog = logs.find((log) => log.action === "access.override_created");
    expect(overrideLog).toMatchObject({
      environmentId,
      environmentName: "production",
      metadata: {
        accessRequestId: override.id,
        accessVia: "break_glass",
        requesterId: bob.userId,
        reason: "INC-123 hotfix",
      },
    });
    expectNoSecretMaterial(overrideLog);

    const scheduled = await t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) =>
        JSON.stringify(job.args).includes("protected-environment-override"),
      ),
    );
    expect(scheduled).toHaveLength(1);
    expect(JSON.stringify(scheduled[0]!.args)).toContain(alice.email);
    expect(JSON.stringify(scheduled[0]!.args)).toContain("INC-123 hotfix");

    const result = await bob.asUser.mutation(api.secret.exportSecrets, {
      projectId,
      environmentName: "production",
      folderName: "api",
    });
    expect(result.authorization).toMatchObject({
      id: override.id,
      via: "break_glass",
      approverId: bob.userId,
    });

    const useLogs = (await actionLogs()).filter((log) => log.action === "access.grant_used");
    expect(useLogs.at(-1)?.metadata).toMatchObject({
      accessRequestId: override.id,
      accessVia: "break_glass",
      reason: "INC-123 hotfix",
    });

    const revealed = await bob.asUser.mutation(api.secretHistory.revealSecretHistoryByKey, {
      projectId,
      environmentName: "production",
      folderName: "api",
      key: "DATABASE_URL",
    });
    expect(revealed.secret.encryptedValue).not.toBeNull();
    expect(revealed.encryptedProjectKey).not.toBe("");
    expect(
      (await actionLogs()).filter((log) => log.action === "access.grant_used").length,
    ).toBeGreaterThanOrEqual(2);
  });

  test("an override that names the confirmed location is refused for any other", async () => {
    await protect(true);
    const override = (more: {
      folder?: string;
      environmentId?: Id<"environment">;
      folderId?: Id<"folder">;
    }) =>
      bob.asUser.mutation(api.accessRequest.createOverride, {
        projectId,
        environment: "production",
        keys: [],
        allKeys: true,
        reason: "INC-1",
        ...more,
      });
    const refused = (more: Parameters<typeof override>[0]) =>
      expectConvexError(
        () => override(more),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed during review",
        { reviewChanged: true },
      );

    expect(await override({ folder: "api", environmentId, folderId })).toMatchObject({
      environmentId,
      folderId,
    });
    expect(await override({ environmentId })).toMatchObject({ environmentId, folderId: null });
    await refused({ environmentId, folderId });

    // After the confirmation, the names move to another protected environment.
    await alice.asUser.mutation(api.environment.updateEnvironment, {
      environmentId,
      name: "archive",
    });
    const other = (
      await alice.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: "production",
      })
    ).id;
    await alice.asUser.mutation(api.folder.createFolder, { environmentId: other, name: "api" });
    await alice.asUser.mutation(api.environment.setEnvironmentProtection, {
      environmentId: other,
      isProtected: true,
    });
    await refused({ folder: "api", environmentId, folderId });
    await refused({ folder: "api", folderId });
    expect((await loadRows()).requests).toHaveLength(2);
  });

  test("service accounts cannot read a protected environment", async () => {
    await protect(true);
    await expectConvexError(
      () =>
        t.mutation(internal.secret._exportSecretsForServiceAccount, {
          serviceAccountId: "sa_synthetic",
          projectId,
          environmentName: "production",
          folderName: "api",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
      "Service accounts",
    );
  });

  test("break-glass is refused on unprotected environments and snapshots are still audited", async () => {
    await expectConvexError(
      () =>
        bob.asUser.mutation(api.accessRequest.createOverride, {
          projectId,
          environment: "production",
          folder: "api",
          keys: [],
          allKeys: true,
          reason: "INC-1",
        }),
      ErrorCode.INVALID_OPERATION,
    );

    await protect(true);
    const snapshot = await bob.asUser.mutation(api.accessRequest.create, {
      projectId,
      environment: "production",
      folder: "api",
      keys: ["DATABASE_URL"],
    });
    expect(snapshot.kind).toBe("protected_read");

    // An unprotected environment keeps the original snapshot flow for non-members.
    await protect(false);
    const legacy = await carol.asUser.mutation(api.accessRequest.create, {
      projectId,
      environment: "production",
      folder: "api",
      keys: ["DATABASE_URL"],
    });
    expect(legacy.kind).toBe("secrets");
    const review = await alice.asUser.query(api.accessRequest.getForReview, {
      requestId: legacy.id,
    });
    expect(review.source.ready).toBe(true);
    await alice.asUser.mutation(api.accessRequest.deny, { requestId: legacy.id });
    const logs = await actionLogs();
    expect(logs.some((log) => log.action === "access.grant_revoked")).toBe(true);
  });

  test("enabling protection requires Pro, while disabling stays allowed on Free", async () => {
    const carolProject = await createProject(carol);
    const { id: carolEnvId } = await carol.asUser.mutation(api.environment.createEnvironment, {
      projectId: carolProject.id,
      name: "production",
    });

    await expectConvexError(
      () =>
        carol.asUser.mutation(api.environment.setEnvironmentProtection, {
          environmentId: carolEnvId,
          isProtected: true,
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_PRO_REQUIRED,
    );

    await setPlan(t, carol.userId, "pro");
    expect(
      await carol.asUser.mutation(api.environment.setEnvironmentProtection, {
        environmentId: carolEnvId,
        isProtected: true,
      }),
    ).toEqual({ success: true, isProtected: true });

    await setPlan(t, carol.userId, "free");
    expect(
      await carol.asUser.mutation(api.environment.setEnvironmentProtection, {
        environmentId: carolEnvId,
        isProtected: false,
      }),
    ).toEqual({ success: true, isProtected: false });

    await expectConvexError(
      () =>
        carol.asUser.mutation(api.environment.setEnvironmentProtection, {
          environmentId: carolEnvId,
          isProtected: true,
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_PRO_REQUIRED,
    );
  });

  test("an already-protected environment stays enforced after the owner loses Pro", async () => {
    await protect(true);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() - 8 * DAY_MS);
    await setPlan(t, alice.userId, "free");
    vi.useRealTimers();

    for (const user of [alice, bob]) {
      await expectConvexError(
        () =>
          user.asUser.mutation(api.secret.exportSecrets, {
            projectId,
            environmentName: "production",
            folderName: "api",
          }),
        ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
      );
    }

    const envData = await alice.asUser.query(api.environment.getEnvironmentData, {
      environmentId,
    });
    expect(envData.environment.isProtected).toBe(true);
    expect(envData.secrets.every((secret) => secret.encryptedValue === "")).toBe(true);

    const single = await alice.asUser.query(api.secret.getSecret, {
      secretId: secretIds.DATABASE_URL,
    });
    expect(single.encryptedValue).toBe("");

    await expectConvexError(
      () =>
        alice.asUser.mutation(api.secretHistory.revealSecretHistoryByKey, {
          projectId,
          environmentName: "production",
          folderName: "api",
          key: "DATABASE_URL",
        }),
      ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    );

    expect(await protect(false)).toEqual({ success: true, isProtected: false });
    await expectConvexError(() => protect(true), ErrorCode.PROTECTED_ENVIRONMENT_PRO_REQUIRED);
  });
});
