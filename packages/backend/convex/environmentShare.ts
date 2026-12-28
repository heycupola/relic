import { type Infer, v } from "convex/values";
import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  assertProjectOwner,
  assertProjectWriteAccess,
  canFindUser,
  getProjectPlanState,
  isUnlockedByOwnerPlan,
  NO_ACCOUNT_ID,
} from "./lib/access";
import { fingerprintPublicKey, isReservedGrantKey } from "./lib/accessRequestSchema";
import { hashKey } from "./lib/crypto";
import {
  findActiveShare,
  findUser,
  getProjectOrThrow,
  insertActionLog,
  loadUser,
} from "./lib/data";
import { createError, ErrorCode, notFoundError, permissionError } from "./lib/errors";
import { generateSlug, unknownRecipientMessage } from "./lib/helpers";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import { checkRateLimit } from "./lib/rateLimit";
import { EmailKind, type ProtectedMutationCtx } from "./lib/types";
import { RSA_WRAPPED_AES_KEY } from "./lib/vaultSchema";

const MAX_KEYS = 100;
const MAX_CIPHERTEXT = 262_144;
const MAX_SOURCE_BYTES = 512 * 1024;
const location = { folder: v.union(v.string(), v.null()), key: v.string() };
const publication = v.object({
  projectId: v.id("project"),
  environmentId: v.id("environment"),
  environment: v.string(),
  ownerId: v.string(),
  ownerEmail: v.string(),
  recipientId: v.string(),
  recipientEmail: v.string(),
  recipientFingerprint: v.string(),
  sourceDigest: v.string(),
  revision: v.number(),
});
const recipient = v.object({
  projectId: v.id("project"),
  environment: v.string(),
  email: v.string(),
});

function reject(message: string): never {
  return createError({ code: ErrorCode.INVALID_RESOURCE_STATE, message });
}

/** Owners and recipients deliberately have separate read paths. Never return this row directly. */
async function ownedShare(ctx: ProtectedMutationCtx, id: Id<"environmentShare">) {
  const share = await ctx.db.get(id);
  if (!share || share.ownerId !== ctx.userId) notFoundError("share");
  return share;
}

async function resolveTarget(ctx: ProtectedMutationCtx, target: Infer<typeof recipient>) {
  const project = await getProjectOrThrow(ctx, target.projectId);
  await assertProjectWriteAccess(ctx, project);
  assertProjectOwner(ctx, project, "share an environment");
  const name = target.environment.trim();
  if (!name || name.length > 128 || target.email.length > 320) reject("Invalid share target.");
  const environment = await ctx.db
    .query("environment")
    .withIndex("by_project_and_slug", (q) =>
      q.eq("projectId", project._id).eq("slug", generateSlug(name)),
    )
    .unique();
  if (!environment || environment.name.toLowerCase() !== name.toLowerCase()) {
    notFoundError("environment");
  }
  const user = await ctx.runQuery(components.betterAuth.user.loadUserByEmail, {
    email: target.email.trim().toLowerCase(),
  });
  const caller = await loadUser(ctx, ctx.userId);
  const canFind = await canFindUser(ctx, caller, user?._id ?? NO_ACCOUNT_ID);
  if (!user?.emailVerified || !user.publicKey || !canFind) {
    reject(unknownRecipientMessage(caller.email));
  }
  return { projectId: project._id, environmentId: environment._id, recipientId: user._id };
}

/**
 * Fingerprint the exact live selection, including stable source identities, names and
 * ciphertext. Old clients need no dual writes: any change invalidates the publication.
 */
async function readSource(
  ctx: ProtectedMutationCtx,
  project: Doc<"project">,
  environment: Doc<"environment">,
) {
  const folderNames = new Map<Id<"folder">, string>();
  const paths = new Set<string>();
  const entries: Array<{
    key: string;
    folder: string | null;
    folderId: Id<"folder"> | null;
    encryptedValue: string;
  }> = [];
  const identities: [string, string | null, string, string, number][] = [];
  let bytes = 0;
  const secrets = ctx.db
    .query("secret")
    .withIndex("by_environment_deleted", (q) =>
      q.eq("environmentId", environment._id).eq("isDeleted", false),
    );
  for await (const secret of secrets) {
    if (secret.projectId !== project._id || secret.encryptionKeyVersion !== project.keyVersion) {
      reject("The source is inconsistent. Ask the owner to review this environment.");
    }
    bytes += secret.encryptedValue.length;
    if (entries.length >= MAX_KEYS || bytes > MAX_SOURCE_BYTES) {
      reject("Environment too large to share. Use a request for selected keys instead.");
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(secret.key) || isReservedGrantKey(secret.key)) {
      reject(
        "Environment contains a reserved or unsupported variable. Select keys with an access request instead.",
      );
    }
    let folder: string | null = null;
    if (secret.folderId) {
      if (!folderNames.has(secret.folderId)) {
        const doc = await ctx.db.get(secret.folderId);
        if (
          !doc ||
          doc.projectId !== project._id ||
          doc.environmentId !== environment._id ||
          doc.parentFolderId ||
          !doc.name.trim() ||
          /[/\p{Cc}\p{Cf}]/u.test(doc.name)
        ) {
          reject("The environment contains an unsupported folder.");
        }
        folderNames.set(secret.folderId, doc.name);
      }
      folder = folderNames.get(secret.folderId)!;
    }
    const path = `${folder ?? ""}/${secret.key}`.toUpperCase();
    if (paths.has(path)) reject("Environment contains ambiguous variable names.");
    paths.add(path);
    entries.push({
      key: secret.key,
      folder,
      folderId: secret.folderId ?? null,
      encryptedValue: secret.encryptedValue,
    });
    identities.push([
      secret._id,
      secret.folderId ?? null,
      secret.scope,
      secret.valueType,
      secret.updatedAt,
    ]);
  }
  if (!entries.length) reject("No active secrets in this environment.");
  const sourceDigest = await hashKey(
    JSON.stringify([
      project._id,
      project.keyVersion,
      environment._id,
      environment.name,
      identities,
      entries,
    ]),
  );
  return { entries, sourceDigest };
}

type Target = { projectId: Id<"project">; environmentId: Id<"environment">; recipientId: string };

async function prepare(
  ctx: ProtectedMutationCtx,
  target: Target,
  current?: Doc<"environmentShare">,
) {
  const project = await getProjectOrThrow(ctx, target.projectId);
  await assertProjectWriteAccess(ctx, project);
  assertProjectOwner(ctx, project, "share an environment");
  const owner = await loadUser(ctx, ctx.userId);
  if (!owner.emailVerified) reject("Verify your email before sharing an environment.");
  const limits = (await getProjectPlanState(ctx, project))?.limits;
  if (!limits?.canShare)
    createError({ code: ErrorCode.PRO_PLAN_REQUIRED, message: "Sharing requires Pro." });
  const environment = await ctx.db.get(target.environmentId);
  if (!environment || environment.projectId !== project._id) notFoundError("environment");
  if (environment.isProtected === true) {
    reject("Protected environments can't be published. Use a scoped access request instead.");
  }
  const user = await findUser(ctx, target.recipientId);
  // A first publication names its recipient itself, so it gets the same answer as the review.
  if (!current) {
    const canFind = await canFindUser(ctx, owner, user?._id ?? NO_ACCOUNT_ID);
    if (!user?.emailVerified || !user.publicKey || !canFind) {
      reject(unknownRecipientMessage(owner.email));
    }
  }
  if (!user?.emailVerified || !user.publicKey || user._id === project.ownerId) {
    reject("Choose another verified account with encryption keys.");
  }
  if (await findActiveShare(ctx, project._id, user._id)) {
    reject("This person already has project-wide access. An environment share cannot narrow it.");
  }
  if (!current) {
    const existing = await ctx.db
      .query("environmentShare")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(limits.includedSharesPerProject);
    if (existing.some((s) => s.environmentId === environment._id && s.recipientId === user._id)) {
      reject("Already shared. Refresh the existing publication instead.");
    }
    if (existing.length >= limits.includedSharesPerProject) {
      reject("Environment share limit reached. Revoke an existing environment share first.");
    }
  }
  const { entries, sourceDigest } = await readSource(ctx, project, environment);
  return {
    descriptor: {
      projectId: project._id,
      environmentId: environment._id,
      environment: environment.name,
      ownerId: project.ownerId,
      ownerEmail: owner.email,
      recipientId: String(user._id),
      recipientEmail: user.email,
      recipientFingerprint: await fingerprintPublicKey(user.publicKey),
      sourceDigest,
      revision: (current?.revision ?? 0) + 1,
    },
    projectName: project.name,
    recipientPublicKey: user.publicKey,
    encryptedProjectKey: project.encryptedProjectKey,
    entries,
  };
}

export const review = protectedMutation({
  args: { target: v.union(recipient, v.object({ shareId: v.id("environmentShare") })) },
  returns: v.object({
    descriptor: publication,
    projectName: v.string(),
    recipientPublicKey: v.string(),
    encryptedProjectKey: v.string(),
    entries: v.array(
      v.object({
        ...location,
        folderId: v.union(v.id("folder"), v.null()),
        encryptedValue: v.string(),
      }),
    ),
  }),
  handler: async (ctx, { target }) => {
    await checkRateLimit(ctx, "read");
    if ("shareId" in target) {
      const share = await ownedShare(ctx, target.shareId);
      return prepare(ctx, share, share);
    }
    return prepare(ctx, await resolveTarget(ctx, target));
  },
});

export const publish = protectedMutation({
  args: {
    shareId: v.optional(v.id("environmentShare")),
    descriptor: publication,
    ciphertext: v.string(),
    wrappedKey: v.string(),
  },
  returns: v.id("environmentShare"),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    if (
      !RSA_WRAPPED_AES_KEY.test(args.wrappedKey) ||
      args.ciphertext.length < 40 ||
      args.ciphertext.length > MAX_CIPHERTEXT ||
      args.ciphertext.length % 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(args.ciphertext)
    ) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "Invalid or oversized encrypted publication.",
      });
    }
    const current = args.shareId ? await ownedShare(ctx, args.shareId) : undefined;
    const { descriptor, entries, projectName } = await prepare(
      ctx,
      current ?? args.descriptor,
      current,
    );
    const fields = Object.keys(descriptor) as Array<keyof typeof descriptor>;
    if (fields.some((field) => args.descriptor[field] !== descriptor[field])) {
      // The marker tells a client to show the review again.
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: "Environment, recipient or revision changed. Review the share again.",
        metadata: { reviewChanged: true },
      });
    }
    if (current?.wrappedKey === args.wrappedKey || current?.ciphertext === args.ciphertext) {
      reject("A fresh encrypted publication is required.");
    }
    const now = Date.now();
    const {
      projectId,
      environmentId,
      recipientId,
      ownerId,
      revision,
      recipientFingerprint,
      sourceDigest,
    } = descriptor;
    const next = {
      projectId,
      environmentId,
      recipientId,
      ownerId,
      revision,
      recipientFingerprint,
      sourceDigest,
      keyCount: entries.length,
      wrappedKey: args.wrappedKey,
      ciphertext: args.ciphertext,
      updatedAt: now,
    };
    let id: Id<"environmentShare">;
    if (current) {
      await ctx.db.patch(current._id, next);
      id = current._id;
    } else {
      id = await ctx.db.insert("environmentShare", { ...next, createdAt: now });
    }
    await insertActionLog(ctx, {
      projectId,
      projectName,
      environmentId,
      environmentName: descriptor.environment,
      userId: ctx.userId,
      action: current ? "share.key_updated" : "share.added",
      metadata: { reason: `environment_share:${id}`, affectedValueCount: entries.length },
    });
    // A refresh gives the same person newer values, which needs no email.
    if (!current) {
      const owner = await loadUser(ctx, ctx.userId);
      await queueEmail(ctx, await findUser(ctx, recipientId), {
        kind: EmailKind.EnvironmentShared,
        ownerName: owner.name || owner.email,
        projectName,
        environmentName: descriptor.environment,
        shareId: id,
        keyCount: entries.length,
      });
    }
    return id;
  },
});

export const list = protectedQuery({
  args: { sent: v.boolean(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const query = ctx.db.query("environmentShare");
    const scoped = args.sent
      ? query.withIndex("by_owner", (q) => q.eq("ownerId", ctx.userId))
      : query.withIndex("by_recipient", (q) => q.eq("recipientId", ctx.userId));
    const result = await scoped.order("desc").paginate({ cursor: args.cursor, numItems: 12 });
    const items = await Promise.all(
      result.page.map(async (share) => {
        const [project, environment, user] = await Promise.all([
          ctx.db.get(share.projectId),
          ctx.db.get(share.environmentId),
          findUser(ctx, args.sent ? share.recipientId : share.ownerId),
        ]);
        return {
          id: share._id,
          project: project?.name ?? null,
          environment: environment?.name ?? null,
          otherParty: user?.emailVerified ? user.email : null,
          revision: share.revision,
          keyCount: share.keyCount,
          updatedAt: share.updatedAt,
        };
      }),
    );
    return { items, cursor: result.isDone ? null : result.continueCursor };
  },
});

export const resolve = protectedMutation({
  args: { shareId: v.id("environmentShare") },
  returns: v.object({
    descriptor: publication,
    entries: v.array(v.object(location)),
    wrappedKey: v.string(),
    ciphertext: v.string(),
  }),
  handler: async (ctx, { shareId }) => {
    await checkRateLimit(ctx, "read");
    const share = await ctx.db.get(shareId);
    if (!share || share.recipientId !== ctx.userId) notFoundError("share");
    const project = await getProjectOrThrow(ctx, share.projectId);
    const owner = await findUser(ctx, share.ownerId);
    const plan = await getProjectPlanState(ctx, project);
    if (
      project.isArchived ||
      project.ownerId !== share.ownerId ||
      !owner?.emailVerified ||
      !plan ||
      (!plan.isPro && !plan.inGracePeriod) ||
      !(await isUnlockedByOwnerPlan(ctx, project))
    ) {
      permissionError("use this environment share");
    }
    const user = await loadUser(ctx, ctx.userId);
    const environment = await ctx.db.get(share.environmentId);
    if (
      !environment ||
      environment.projectId !== project._id ||
      !user.emailVerified ||
      !user.publicKey ||
      (await fingerprintPublicKey(user.publicKey)) !== share.recipientFingerprint
    ) {
      reject("Environment or recipient changed. Ask the owner to refresh this share.");
    }
    const { entries, sourceDigest } = await readSource(ctx, project, environment);
    if (share.sourceDigest !== sourceDigest) {
      reject("Environment changed. Ask the owner to refresh this share.");
    }
    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      environmentId: environment._id,
      environmentName: environment.name,
      userId: ctx.userId,
      action: "secret.exported",
      metadata: { reason: `environment_share:${shareId}`, exportCount: entries.length },
    });
    return {
      descriptor: {
        projectId: project._id,
        environmentId: environment._id,
        environment: environment.name,
        ownerId: share.ownerId,
        ownerEmail: owner.email,
        recipientId: share.recipientId,
        recipientEmail: user.email,
        recipientFingerprint: share.recipientFingerprint,
        revision: share.revision,
        sourceDigest,
      },
      entries: entries.map(({ folder, key }) => ({ folder, key })),
      wrappedKey: share.wrappedKey,
      ciphertext: share.ciphertext,
    };
  },
});

export const revoke = protectedMutation({
  args: { shareId: v.id("environmentShare") },
  handler: async (ctx, { shareId }) => {
    await checkRateLimit(ctx, "delete");
    const share = await ctx.db.get(shareId);
    if (!share || (share.ownerId !== ctx.userId && share.recipientId !== ctx.userId)) {
      notFoundError("share");
    }
    await ctx.db.delete(shareId);
    await insertActionLog(ctx, {
      projectId: share.projectId,
      environmentId: share.environmentId,
      userId: ctx.userId,
      action: "share.revoked",
      metadata: { reason: `environment_share:${shareId}` },
    });
    if (share.recipientId !== ctx.userId) {
      const [project, environment, owner] = await Promise.all([
        ctx.db.get(share.projectId),
        ctx.db.get(share.environmentId),
        findUser(ctx, ctx.userId),
      ]);
      await queueEmail(ctx, await findUser(ctx, share.recipientId), {
        kind: EmailKind.AccessRemoved,
        actorName: owner?.name || owner?.email,
        projectName: project?.name,
        environmentName: environment?.name,
      });
    }
    return { success: true };
  },
});
