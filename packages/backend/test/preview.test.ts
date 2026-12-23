import {
  createProjectKey,
  decryptSecret,
  encryptSecret,
  importPublicKey,
  unwrapAESKeyWithRSA,
  unwrapProjectKey,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { ErrorCode } from "../convex/lib/errors";
import {
  MAX_PREVIEW_KEYS,
  MAX_PREVIEW_TTL_MS,
  MAX_PREVIEWS_PER_PROJECT,
  MIN_PREVIEW_TTL_MS,
  validatePreviewKeys,
  validatePreviewName,
} from "../convex/lib/previewSchema";
import { SecretValueType } from "../convex/lib/types";
import { deletePreviewsForProject } from "../convex/preview";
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

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe("preview validation helpers", () => {
  test("accepts slug names and rejects reserved or malformed ones", () => {
    expect(validatePreviewName("feature-42")).toBeNull();
    expect(validatePreviewName("a")).toBeNull();
    for (const name of ["", "-x", "x-", "Feature", "a_b", "a".repeat(41), "../x"]) {
      expect(validatePreviewName(name)).not.toBeNull();
    }
    for (const name of ["dev", "development", "local", "production", "prod", "staging"]) {
      expect(validatePreviewName(name)).toContain("reserved");
    }
  });

  test("requires an explicit, unique, bounded key list", () => {
    expect(validatePreviewKeys(["API_KEY", "DB_URL"])).toBeNull();
    expect(validatePreviewKeys([])).not.toBeNull();
    expect(validatePreviewKeys(["A", "A"])).not.toBeNull();
    expect(validatePreviewKeys(["API_KEY", "api_key"])).not.toBeNull();
    for (const key of ["RELIC_PASSWORD", "__proto__", "path", "NODE_OPTIONS", "LD_PRELOAD"]) {
      expect(validatePreviewKeys([key])).toContain("Reserved");
    }
    expect(validatePreviewKeys(["*"])).not.toBeNull();
    expect(validatePreviewKeys(["DB_*"])).not.toBeNull();
    expect(
      validatePreviewKeys(Array.from({ length: MAX_PREVIEW_KEYS + 1 }, (_, i) => `K${i}`)),
    ).not.toBeNull();
  });
});

describe("owner-private previews", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser, collaborator: TestUser, stranger: TestUser;
  let projectId: Id<"project">;
  let projectKey: CryptoKey;
  let devId: Id<"environment">;
  let prodId: Id<"environment">;

  async function createSecret(
    environmentId: Id<"environment">,
    key: string,
    value: string,
    folderId?: Id<"folder">,
  ) {
    const { id } = await owner.asUser.mutation(api.secret.createSecret, {
      encryptedValue: await encryptSecret(projectKey, value),
      environmentId,
      folderId,
      key,
      valueType: SecretValueType.String,
    });
    return id;
  }

  async function createPreview(
    overrides: Partial<{
      name: string;
      sourceEnvironment: string;
      folder: string;
      keys: string[];
      ttlMs: number;
    }> = {},
    user: TestUser = owner,
  ) {
    return await user.asUser.mutation(api.preview.create, {
      projectId,
      name: "feature-a",
      sourceEnvironment: "development",
      keys: ["API_KEY"],
      ttlMs: DAY_MS,
      ...overrides,
    });
  }

  async function resolveValues(name = "feature-a", user: TestUser = owner) {
    const result = await user.asUser.mutation(api.preview.resolve, { projectId, name });
    const key = await unwrapProjectKey(
      result.encryptedProjectKey,
      result.encryptedPrivateKey,
      user.password!,
      result.salt,
    );
    const values: Record<string, string> = {};
    for (const secret of result.secrets) {
      values[secret.key] = await decryptSecret(key, secret.encryptedValue, {
        key: secret.key,
        environmentId: result.environmentId,
        folderId: result.folderId,
      });
    }
    return values;
  }

  async function listPreviewRows() {
    return await t.run(async (ctx) => await ctx.db.query("preview").collect());
  }

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);

    [owner, collaborator, stranger] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
    await setPlan(t, owner.userId, "pro");

    const { encryptedProjectKey } = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey,
      name: "preview-project-" + randomString(),
    });
    if (result.status !== "success" || !result.projectId) throw new Error("project not created");
    projectId = result.projectId as Id<"project">;
    projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, owner.privateKey!);

    await owner.asUser.action(api.projectShare.shareProject, {
      encryptedProjectKey: await wrapAESKeyWithRSA(
        projectKey,
        await importPublicKey(collaborator.publicKey!),
      ),
      projectId,
      userEmail: collaborator.email,
    });

    devId = (
      await owner.asUser.mutation(api.environment.createEnvironment, {
        name: "development",
        projectId,
      })
    ).id;
    prodId = (
      await owner.asUser.mutation(api.environment.createEnvironment, {
        name: "production",
        projectId,
      })
    ).id;

    await createSecret(devId, "API_KEY", "synthetic-dev-api");
    await createSecret(devId, "DB_URL", "synthetic-dev-db");
    await createSecret(devId, "UNSELECTED", "synthetic-dev-unselected");
    await createSecret(prodId, "API_KEY", "synthetic-prod-api");
  }, 60_000);

  afterEach(() => {
    mockBilling.reset();
  });

  test("delivers exactly the selection and stores no values", async () => {
    const created = await createPreview({ keys: ["API_KEY", "DB_URL"] });
    expect(created).toMatchObject({
      name: "feature-a",
      sourceEnvironment: "development",
      folder: null,
      keys: ["API_KEY", "DB_URL"],
    });

    expect(await resolveValues()).toEqual({
      API_KEY: "synthetic-dev-api",
      DB_URL: "synthetic-dev-db",
    });

    const [row] = await listPreviewRows();
    expect(row!.ownerId).toBe(owner.userId);
    const stored = JSON.stringify(row);
    expect(stored).not.toContain("encryptedValue");
    expect(stored).not.toContain("encryptedProjectKey");
    for (const secret of row!.secrets) {
      expect(Object.keys(secret).sort()).toEqual(["key", "secretId"]);
    }
  });

  test("reads live values, not a snapshot", async () => {
    await createPreview();
    const secret = await t.run(async (ctx) =>
      (await ctx.db.query("secret").collect()).find(
        (s) => s.environmentId === devId && s.key === "API_KEY",
      ),
    );
    await owner.asUser.mutation(api.secret.updateSecret, {
      secretId: secret!._id,
      updates: {
        encryptedValue: await encryptSecret(projectKey, "synthetic-rotated"),
        valueType: SecretValueType.String,
      },
    });
    expect(await resolveValues()).toEqual({ API_KEY: "synthetic-rotated" });
  });

  test("selects from a folder without falling back to the root", async () => {
    const folder = await owner.asUser.mutation(api.folder.createFolder, {
      environmentId: devId,
      name: "api",
    });
    await createSecret(devId, "TOKEN", "synthetic-folder-token", folder.id);

    await createPreview({ folder: "api", keys: ["TOKEN"] });
    expect(await resolveValues()).toEqual({ TOKEN: "synthetic-folder-token" });

    await expectConvexError(
      () => createPreview({ name: "feature-b", folder: "api", keys: ["API_KEY"] }),
      ErrorCode.SECRET_NOT_FOUND,
    );
    await expectConvexError(
      () => createPreview({ name: "feature-c", folder: "missing" }),
      ErrorCode.FOLDER_NOT_FOUND,
    );
  });

  test("only allows dev, development and local sources", async () => {
    await expectConvexError(
      () => createPreview({ sourceEnvironment: "production" }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expectConvexError(
      () => createPreview({ sourceEnvironment: "local" }),
      ErrorCode.ENVIRONMENT_NOT_FOUND,
    );
    expect(await listPreviewRows()).toHaveLength(0);
  });

  test("enforces the lifetime bounds on the server", async () => {
    await expectConvexError(
      () => createPreview({ ttlMs: MAX_PREVIEW_TTL_MS + 1 }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expectConvexError(
      () => createPreview({ ttlMs: MIN_PREVIEW_TTL_MS - 1 }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expectConvexError(
      () => createPreview({ ttlMs: HOUR_MS + 0.5 }),
      ErrorCode.INVALID_ARGUMENTS,
    );

    const before = Date.now();
    const created = await createPreview({ ttlMs: MAX_PREVIEW_TTL_MS });
    expect(created.expiresAt).toBeGreaterThanOrEqual(before + MAX_PREVIEW_TTL_MS);
    expect(created.expiresAt).toBeLessThanOrEqual(Date.now() + MAX_PREVIEW_TTL_MS);
  });

  test("fails the whole creation when any key is missing", async () => {
    await expectConvexError(
      () => createPreview({ keys: ["API_KEY", "NOPE"] }),
      ErrorCode.SECRET_NOT_FOUND,
      "NOPE",
    );
    expect(await listPreviewRows()).toHaveLength(0);
  });

  test("rejects collisions with real environments, reserved names and active previews", async () => {
    await owner.asUser.mutation(api.environment.createEnvironment, { name: "qa", projectId });
    await expectConvexError(() => createPreview({ name: "qa" }), ErrorCode.RESOURCE_ALREADY_EXISTS);
    await expectConvexError(
      () => createPreview({ name: "production" }),
      ErrorCode.INVALID_ARGUMENTS,
    );

    await createPreview();
    await expectConvexError(
      () => createPreview({ keys: ["DB_URL"] }),
      ErrorCode.RESOURCE_ALREADY_EXISTS,
    );
    expect(await resolveValues()).toEqual({ API_KEY: "synthetic-dev-api" });
  });

  test("is owner-only: collaborators and strangers cannot create, list or resolve", async () => {
    await createPreview();

    for (const user of [collaborator, stranger]) {
      await expectConvexError(
        () => createPreview({ name: "mine" }, user),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => user.asUser.query(api.preview.list, { projectId }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => user.asUser.mutation(api.preview.resolve, { projectId, name: "feature-a" }),
        ErrorCode.ENVIRONMENT_NOT_FOUND,
      );
      await expectConvexError(
        () => user.asUser.mutation(api.preview.remove, { projectId, name: "feature-a" }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    }
    expect(await listPreviewRows()).toHaveLength(1);
  });

  test("refuses expired previews and lists only active ones", async () => {
    await createPreview();
    await createPreview({ name: "feature-b" });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("preview").collect()).find((p) => p.name === "feature-a");
      await ctx.db.patch(row!._id, { expiresAt: Date.now() - 1 });
    });

    await expectConvexError(() => resolveValues(), ErrorCode.INVALID_RESOURCE_STATE, "expired");
    const listed = await owner.asUser.query(api.preview.list, { projectId });
    expect(listed.map((p) => p.name)).toEqual(["feature-b"]);

    await createPreview({ keys: ["DB_URL"] });
    expect(await resolveValues()).toEqual({ DB_URL: "synthetic-dev-db" });
  });

  test("refuses deleted, renamed and replaced sources", async () => {
    await createPreview();
    const original = (await listPreviewRows())[0]!.secrets[0]!.secretId;

    await owner.asUser.mutation(api.secret.updateSecret, {
      secretId: original,
      updates: { key: "API_KEY_RENAMED", valueType: SecretValueType.String },
    });
    await expectConvexError(() => resolveValues(), ErrorCode.INVALID_RESOURCE_STATE, "API_KEY");

    await owner.asUser.mutation(api.secret.updateSecret, {
      secretId: original,
      updates: { key: "API_KEY", valueType: SecretValueType.String },
    });
    expect(await resolveValues()).toEqual({ API_KEY: "synthetic-dev-api" });

    await owner.asUser.mutation(api.secret.deleteSecret, { secretId: original });
    await createSecret(devId, "API_KEY", "synthetic-replacement");
    await expectConvexError(() => resolveValues(), ErrorCode.INVALID_RESOURCE_STATE);
  });

  test("refuses a renamed source environment and a later real environment of the same name", async () => {
    await createPreview();
    await owner.asUser.mutation(api.environment.updateEnvironment, {
      environmentId: devId,
      name: "dev",
    });
    await expectConvexError(() => resolveValues(), ErrorCode.INVALID_RESOURCE_STATE);

    await owner.asUser.mutation(api.environment.updateEnvironment, {
      environmentId: devId,
      name: "development",
    });
    expect(await resolveValues()).toEqual({ API_KEY: "synthetic-dev-api" });

    await owner.asUser.mutation(api.environment.createEnvironment, {
      name: "feature-a",
      projectId,
    });
    await expectConvexError(() => resolveValues(), ErrorCode.INVALID_RESOURCE_STATE, "feature-a");
  });

  test("refuses archived projects", async () => {
    await createPreview();
    await t.run(async (ctx) => await ctx.db.patch(projectId, { isArchived: true }));
    await expectConvexError(() => resolveValues(), ErrorCode.PROJECT_INACCESSIBLE);
  });

  test("bounds previews per project", async () => {
    for (let i = 0; i < MAX_PREVIEWS_PER_PROJECT; i++) {
      await createPreview({ name: `p-${i}` });
    }
    await expectConvexError(() => createPreview({ name: "one-more" }), ErrorCode.INVALID_ARGUMENTS);
  });

  test("delete, bounded cleanup and project cascade remove rows", async () => {
    await createPreview();
    await createPreview({ name: "feature-b" });
    await createPreview({ name: "feature-c" });

    expect(
      await owner.asUser.mutation(api.preview.remove, { projectId, name: "feature-a" }),
    ).toEqual({ deleted: true });
    expect(
      await owner.asUser.mutation(api.preview.remove, { projectId, name: "feature-a" }),
    ).toEqual({ deleted: false });

    await t.run(async (ctx) => {
      const row = (await ctx.db.query("preview").collect()).find((p) => p.name === "feature-b");
      await ctx.db.patch(row!._id, { expiresAt: Date.now() - 1 });
    });
    expect(await t.mutation(internal.preview._cleanupExpired, {})).toEqual({
      deleted: 1,
      hasMore: false,
    });
    expect((await listPreviewRows()).map((p) => p.name)).toEqual(["feature-c"]);

    expect(await t.run(async (ctx) => await deletePreviewsForProject(ctx, projectId))).toBe(1);
    expect(await listPreviewRows()).toHaveLength(0);
  });
});
