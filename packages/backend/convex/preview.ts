import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { assertProjectAccess, assertProjectPlanAllowsWrites } from "./lib/access";
import { getProjectOrThrow, loadUser } from "./lib/data";
import { createError, ErrorCode, permissionError } from "./lib/errors";
import { generateSlug } from "./lib/helpers";
import { createLogger } from "./lib/logger";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import {
  isPreviewSourceEnvironment,
  isValidPreviewTtl,
  MAX_PREVIEW_TTL_MS,
  MAX_PREVIEWS_PER_OWNER,
  MAX_PREVIEWS_PER_PROJECT,
  MIN_PREVIEW_TTL_MS,
  PREVIEW_CLEANUP_BATCH_SIZE,
  PREVIEW_SOURCE_ENVIRONMENT_SLUGS,
  validatePreviewKeys,
  validatePreviewName,
} from "./lib/previewSchema";
import { checkRateLimit } from "./lib/rateLimit";
import { ErrorSeverity, type ProtectedMutationCtx, type ProtectedQueryCtx } from "./lib/types";
import { recordServerUse } from "./lib/usage";

const log = createLogger("preview");

const MAX_LISTED_MISSING_KEYS = 5;

type OwnerCtx = Pick<QueryCtx, "db" | "runQuery"> & { userId: string };

function invalidArguments(message: string): never {
  createError({ code: ErrorCode.INVALID_ARGUMENTS, message, severity: ErrorSeverity.Low });
}

function previewNotFound(): never {
  createError({
    code: ErrorCode.ENVIRONMENT_NOT_FOUND,
    message: "Preview not found",
    severity: ErrorSeverity.Low,
  });
}

/** A preview whose sources changed is refused; callers must recreate it from the live sources. */
function refusePreview(message: string): never {
  createError({
    code: ErrorCode.INVALID_RESOURCE_STATE,
    message: `${message}. Delete the preview and create it again.`,
    severity: ErrorSeverity.Medium,
  });
}

async function loadOwnedProject(ctx: OwnerCtx, projectId: Id<"project">): Promise<Doc<"project">> {
  const project = await getProjectOrThrow(ctx, projectId);
  await assertProjectAccess(ctx, project);
  if (project.ownerId !== ctx.userId) {
    permissionError("use previews in this project", ErrorSeverity.High);
  }
  return project;
}

async function findRealEnvironment(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
  name: string,
): Promise<Doc<"environment"> | null> {
  return await ctx.db
    .query("environment")
    .withIndex("by_project_and_slug", (q) => q.eq("projectId", projectId).eq("slug", name))
    .first();
}

async function findOwnedPreview(
  ctx: OwnerCtx,
  projectId: Id<"project">,
  name: string,
): Promise<Doc<"preview"> | null> {
  return await ctx.db
    .query("preview")
    .withIndex("by_project_owner_name", (q) =>
      q.eq("projectId", projectId).eq("ownerId", ctx.userId).eq("name", name),
    )
    .first();
}

async function deleteExpiredOwnedPreviews(ctx: MutationCtx & { userId: string }, now: number) {
  const previews = await ctx.db
    .query("preview")
    .withIndex("by_owner", (q) => q.eq("ownerId", ctx.userId))
    .take(MAX_PREVIEWS_PER_OWNER + PREVIEW_CLEANUP_BATCH_SIZE);
  let deleted = 0;
  for (const preview of previews) {
    if (preview.expiresAt > now) continue;
    await ctx.db.delete(preview._id);
    deleted++;
  }
  return { active: previews.filter((preview) => preview.expiresAt > now), deleted };
}

/** Deletes every preview of a project. For the project deletion cascade. */
export async function deletePreviewsForProject(
  ctx: Pick<MutationCtx, "db">,
  projectId: Id<"project">,
): Promise<number> {
  const previews = await ctx.db
    .query("preview")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();
  for (const preview of previews) {
    await ctx.db.delete(preview._id);
  }
  return previews.length;
}

/** Deletes every preview an account owns. For the account deletion cascade. */
export async function deletePreviewsForOwner(
  ctx: Pick<MutationCtx, "db">,
  ownerId: string,
): Promise<number> {
  const previews = await ctx.db
    .query("preview")
    .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
    .collect();
  for (const preview of previews) {
    await ctx.db.delete(preview._id);
  }
  return previews.length;
}

const previewSummaryValidator = v.object({
  id: v.id("preview"),
  name: v.string(),
  sourceEnvironment: v.string(),
  folder: v.union(v.string(), v.null()),
  keys: v.array(v.string()),
  expiresAt: v.number(),
  createdAt: v.number(),
});

function toSummary(preview: Doc<"preview">) {
  return {
    id: preview._id,
    name: preview.name,
    sourceEnvironment: preview.sourceEnvironmentSlug,
    folder: preview.sourceFolderSlug ?? null,
    keys: preview.secrets.map((secret) => secret.key),
    expiresAt: preview.expiresAt,
    createdAt: preview.createdAt,
  };
}

export const create = protectedMutation({
  args: {
    projectId: v.id("project"),
    name: v.string(),
    sourceEnvironment: v.string(),
    folder: v.optional(v.string()),
    keys: v.array(v.string()),
    ttlMs: v.number(),
  },
  returns: previewSummaryValidator,
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      projectId: Id<"project">;
      name: string;
      sourceEnvironment: string;
      folder?: string;
      keys: string[];
      ttlMs: number;
    },
  ) => {
    const nameError = validatePreviewName(args.name);
    if (nameError) invalidArguments(nameError);
    const keysError = validatePreviewKeys(args.keys);
    if (keysError) invalidArguments(keysError);
    if (!isValidPreviewTtl(args.ttlMs)) {
      invalidArguments(
        `Preview lifetime must be between ${MIN_PREVIEW_TTL_MS / 60_000} minutes and ${MAX_PREVIEW_TTL_MS / 86_400_000} days`,
      );
    }

    const sourceSlug = args.sourceEnvironment.toLowerCase();
    if (!isPreviewSourceEnvironment(sourceSlug)) {
      invalidArguments(
        `Previews can only select from ${PREVIEW_SOURCE_ENVIRONMENT_SLUGS.join(", ")} environments`,
      );
    }

    const project = await loadOwnedProject(ctx, args.projectId);
    await assertProjectPlanAllowsWrites(ctx, project);
    await checkRateLimit(ctx, "write");

    if (await findRealEnvironment(ctx, project._id, args.name)) {
      createError({
        code: ErrorCode.RESOURCE_ALREADY_EXISTS,
        message: `An environment named "${args.name}" already exists in this project`,
        severity: ErrorSeverity.Low,
      });
    }

    const now = Date.now();
    const existing = await findOwnedPreview(ctx, project._id, args.name);
    if (existing && existing.expiresAt > now) {
      createError({
        code: ErrorCode.RESOURCE_ALREADY_EXISTS,
        message: `A preview named "${args.name}" already exists. Delete it first.`,
        severity: ErrorSeverity.Low,
      });
    }
    if (existing) await ctx.db.delete(existing._id);

    const { active } = await deleteExpiredOwnedPreviews(ctx, now);
    if (active.length >= MAX_PREVIEWS_PER_OWNER) {
      invalidArguments(`You can have at most ${MAX_PREVIEWS_PER_OWNER} active previews`);
    }
    if (
      active.filter((preview) => preview.projectId === project._id).length >=
      MAX_PREVIEWS_PER_PROJECT
    ) {
      invalidArguments(`A project can have at most ${MAX_PREVIEWS_PER_PROJECT} active previews`);
    }

    const environment = await ctx.db
      .query("environment")
      .withIndex("by_project_and_slug", (q) =>
        q.eq("projectId", project._id).eq("slug", sourceSlug),
      )
      .first();
    if (!environment || environment.name.toLowerCase() !== sourceSlug) {
      createError({
        code: ErrorCode.ENVIRONMENT_NOT_FOUND,
        message: `Environment "${sourceSlug}" not found`,
        severity: ErrorSeverity.Low,
      });
    }
    if (environment.isProtected === true) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: "Protected environments can't be used as a preview source",
        severity: ErrorSeverity.Medium,
      });
    }

    let folder: Doc<"folder"> | null = null;
    if (args.folder !== undefined) {
      const folderSlug = generateSlug(args.folder);
      const matches = await ctx.db
        .query("folder")
        .withIndex("by_environment_and_slug", (q) =>
          q.eq("environmentId", environment._id).eq("slug", folderSlug),
        )
        .take(2);
      if (matches.length !== 1) {
        createError({
          code: ErrorCode.FOLDER_NOT_FOUND,
          message:
            matches.length === 0
              ? `Folder "${folderSlug}" not found in ${environment.slug}`
              : `Folder "${folderSlug}" is ambiguous in ${environment.slug}`,
          severity: ErrorSeverity.Low,
        });
      }
      folder = matches[0]!;
    }

    const secrets: Array<{ secretId: Id<"secret">; key: string }> = [];
    const missing: string[] = [];
    for (const key of args.keys) {
      const secret = await ctx.db
        .query("secret")
        .withIndex("by_env_folder_key", (q) =>
          q
            .eq("environmentId", environment._id)
            .eq("folderId", folder?._id)
            .eq("key", key)
            .eq("isDeleted", false),
        )
        .first();
      if (secret) {
        secrets.push({ secretId: secret._id, key: secret.key });
      } else {
        missing.push(key);
      }
    }
    if (missing.length > 0) {
      const listed = missing.slice(0, MAX_LISTED_MISSING_KEYS).join(", ");
      const more = missing.length > MAX_LISTED_MISSING_KEYS ? ", ..." : "";
      createError({
        code: ErrorCode.SECRET_NOT_FOUND,
        message: `Missing in ${environment.slug}${folder ? `/${folder.slug}` : ""}: ${listed}${more}`,
        severity: ErrorSeverity.Low,
      });
    }

    const id = await ctx.db.insert("preview", {
      projectId: project._id,
      ownerId: ctx.userId,
      name: args.name,
      sourceEnvironmentId: environment._id,
      sourceEnvironmentSlug: environment.slug,
      sourceFolderId: folder?._id,
      sourceFolderSlug: folder?.slug,
      secrets,
      expiresAt: now + args.ttlMs,
      createdAt: now,
    });

    log.info("Preview created", { previewId: id, keyCount: secrets.length, ttlMs: args.ttlMs });

    const preview = await ctx.db.get(id);
    return toSummary(preview!);
  },
});

export const list = protectedQuery({
  args: { projectId: v.id("project") },
  returns: v.array(previewSummaryValidator),
  handler: async (ctx: ProtectedQueryCtx, args: { projectId: Id<"project"> }) => {
    const project = await loadOwnedProject(ctx, args.projectId);
    const now = Date.now();
    const previews = await ctx.db
      .query("preview")
      .withIndex("by_project_owner_name", (q) =>
        q.eq("projectId", project._id).eq("ownerId", ctx.userId),
      )
      .take(MAX_PREVIEWS_PER_PROJECT + PREVIEW_CLEANUP_BATCH_SIZE);
    return previews.filter((preview) => preview.expiresAt > now).map(toSummary);
  },
});

export const remove = protectedMutation({
  args: { projectId: v.id("project"), name: v.string() },
  returns: v.object({ deleted: v.boolean() }),
  handler: async (ctx: ProtectedMutationCtx, args: { projectId: Id<"project">; name: string }) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    if (project.ownerId !== ctx.userId) {
      permissionError("use previews in this project", ErrorSeverity.High);
    }
    await checkRateLimit(ctx, "delete");

    const preview = await findOwnedPreview(ctx, project._id, args.name);
    if (!preview) return { deleted: false };

    await ctx.db.delete(preview._id);
    log.info("Preview deleted", { previewId: preview._id });
    return { deleted: true };
  },
});

/**
 * Re-validates every source against live records and returns only the selected ciphertexts with the
 * owner's wrapped project key and encrypted private key, so the client can decrypt in one fetch.
 */
export const resolve = protectedMutation({
  args: { projectId: v.id("project"), name: v.string() },
  returns: v.object({
    name: v.string(),
    expiresAt: v.number(),
    encryptedProjectKey: v.string(),
    encryptedPrivateKey: v.string(),
    salt: v.string(),
    /** Shows a client whether the private key that it has saved is still the current one. */
    publicKey: v.optional(v.string()),
    environmentId: v.id("environment"),
    folderId: v.union(v.id("folder"), v.null()),
    secrets: v.array(v.object({ key: v.string(), encryptedValue: v.string() })),
  }),
  handler: async (ctx: ProtectedMutationCtx, args: { projectId: Id<"project">; name: string }) => {
    await checkRateLimit(ctx, "read");

    const preview = await findOwnedPreview(ctx, args.projectId, args.name);
    if (!preview || preview.ownerId !== ctx.userId) previewNotFound();

    const now = Date.now();
    if (preview.expiresAt <= now) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: "This preview has expired",
        severity: ErrorSeverity.Low,
      });
    }

    const project = await loadOwnedProject(ctx, preview.projectId);

    if (await findRealEnvironment(ctx, project._id, preview.name)) {
      refusePreview(`An environment named "${preview.name}" now exists in this project`);
    }

    const environment = await ctx.db.get(preview.sourceEnvironmentId);
    if (
      !environment ||
      environment.projectId !== project._id ||
      environment.slug !== preview.sourceEnvironmentSlug ||
      environment.name.toLowerCase() !== preview.sourceEnvironmentSlug ||
      !isPreviewSourceEnvironment(environment.slug)
    ) {
      refusePreview("The source environment was removed, renamed or replaced");
    }
    if (environment.isProtected === true) {
      refusePreview("The source environment is protected. Request a grant instead.");
    }

    if (preview.sourceFolderId) {
      const folder = await ctx.db.get(preview.sourceFolderId);
      if (
        !folder ||
        folder.projectId !== project._id ||
        folder.environmentId !== environment._id ||
        folder.slug !== preview.sourceFolderSlug
      ) {
        refusePreview("The source folder was removed, renamed or replaced");
      }
    }

    const secrets: Array<{ key: string; encryptedValue: string }> = [];
    const used: Doc<"secret">[] = [];
    for (const ref of preview.secrets) {
      const secret = await ctx.db.get(ref.secretId);
      if (
        !secret ||
        secret.isDeleted ||
        secret.projectId !== project._id ||
        secret.environmentId !== environment._id ||
        secret.folderId !== preview.sourceFolderId ||
        secret.key !== ref.key
      ) {
        refusePreview(`Source key ${ref.key} was removed, renamed or replaced`);
      }
      if (secret.encryptionKeyVersion !== project.keyVersion) {
        refusePreview(`Source key ${ref.key} is not encrypted with the current project key`);
      }
      secrets.push({ key: ref.key, encryptedValue: secret.encryptedValue });
      used.push(secret);
    }

    const owner = await loadUser(ctx, ctx.userId);
    if (!owner.encryptedPrivateKey || !owner.salt) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: "No encryption keys found for this account",
        severity: ErrorSeverity.Medium,
      });
    }

    await recordServerUse(ctx, {
      project,
      environmentId: environment._id,
      secrets: used,
      userId: ctx.userId,
      kind: "preview",
      name: preview.name,
    });
    log.info("Preview resolved", { previewId: preview._id, keyCount: secrets.length });

    return {
      name: preview.name,
      expiresAt: preview.expiresAt,
      encryptedProjectKey: project.encryptedProjectKey,
      encryptedPrivateKey: owner.encryptedPrivateKey,
      salt: owner.salt,
      publicKey: owner.publicKey ?? undefined,
      environmentId: environment._id,
      folderId: preview.sourceFolderId ?? null,
      secrets,
    };
  },
});

/** Deletes at most one batch of expired previews; safe to run from a cron at any interval. */
export const _cleanupExpired = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => {
    const expired = await ctx.db
      .query("preview")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
      .take(PREVIEW_CLEANUP_BATCH_SIZE);
    for (const preview of expired) {
      await ctx.db.delete(preview._id);
    }
    if (expired.length > 0) log.info("Expired previews deleted", { deleted: expired.length });
    return { deleted: expired.length, hasMore: expired.length === PREVIEW_CLEANUP_BATCH_SIZE };
  },
});
