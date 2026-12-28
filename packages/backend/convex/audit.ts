import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import {
  assertProjectAccess,
  canEditProject,
  canManageProject,
  getProjectRole,
  isUnlockedByOwnerPlan,
} from "./lib/access";
import {
  AUDIT_EXPORT_VERSION,
  auditWebhookRetryDelayMs,
  formatAuditLogLine,
  generateAuditWebhookSecret,
  MAX_AUDIT_EXPORT_BYTES,
  MAX_AUDIT_EXPORT_EVENTS,
  MAX_AUDIT_WEBHOOK_ATTEMPTS,
  validateAuditWebhookUrl,
} from "./lib/audit";
import {
  findUser,
  getProjectOrThrow,
  listActiveSharesByProject,
  listActiveSharesByUser,
  listActiveHeldProjects,
} from "./lib/data";
import { createError, ErrorCode } from "./lib/errors";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { claimNotice, queueEmail } from "./lib/notify";
import { findOrganization } from "./lib/organizations";
import { signSvixPayload } from "./lib/svix";
import { EmailKind, ErrorSeverity } from "./lib/types";

type WebhookRecord = Doc<"auditWebhook">;

function publicWebhook(webhook: WebhookRecord) {
  return {
    id: webhook._id,
    url: webhook.url,
    enabled: webhook.enabled,
    secret: webhook.secret,
    createdAt: webhook.createdAt,
    updatedAt: webhook.updatedAt,
    lastDeliveryAt: webhook.lastDeliveryAt ?? null,
    lastDeliveryStatus: webhook.lastDeliveryStatus ?? null,
    lastDeliveryError: webhook.lastDeliveryError ?? null,
  };
}

function userSummary(user: Awaited<ReturnType<typeof findUser>>) {
  return {
    email: user?.email ?? null,
    name: user?.name ?? null,
  };
}

export const getAuditWebhook = protectedQuery({
  args: {},
  handler: async (ctx) => {
    const webhook = await ctx.db
      .query("auditWebhook")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .first();
    return webhook ? publicWebhook(webhook) : null;
  },
});

export const setAuditWebhook = protectedMutation({
  args: {
    url: v.string(),
    enabled: v.optional(v.boolean()),
    rotateSecret: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const url = validateAuditWebhookUrl(args.url);
    const existing = await ctx.db
      .query("auditWebhook")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .first();
    const now = Date.now();
    const secret = existing && !args.rotateSecret ? existing.secret : generateAuditWebhookSecret();

    if (existing) {
      await ctx.db.patch(existing._id, {
        url,
        secret,
        enabled: args.enabled ?? existing.enabled,
        updatedAt: now,
      });
      const updated = await ctx.db.get(existing._id);
      return updated ? publicWebhook(updated) : null;
    }

    const id = await ctx.db.insert("auditWebhook", {
      userId: ctx.userId,
      url,
      secret,
      enabled: args.enabled ?? true,
      createdAt: now,
      updatedAt: now,
    });
    const created = await ctx.db.get(id);
    return created ? publicWebhook(created) : null;
  },
});

export const removeAuditWebhook = protectedMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("auditWebhook")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .first();
    if (!existing) return { removed: false };

    const deliveries = await ctx.db
      .query("auditWebhookDelivery")
      .withIndex("by_webhook", (q) => q.eq("webhookId", existing._id))
      .take(500);
    for (const delivery of deliveries) {
      await ctx.db.delete(delivery._id);
    }
    await ctx.db.delete(existing._id);
    return { removed: true };
  },
});

export const listProjectMembers = protectedQuery({
  args: { projectId: v.id("project") },
  handler: async (ctx, args) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project, { skipArchivedCheck: true });

    const users = new Map<string, Awaited<ReturnType<typeof findUser>>>();
    const load = async (userId: string) => {
      if (!users.has(userId)) users.set(userId, await findUser(ctx, userId));
      return users.get(userId) ?? null;
    };

    const owner = await load(project.ownerId);
    const shares = await listActiveSharesByProject(ctx, project._id);
    const members = await Promise.all(
      shares.map(async (share) => {
        const [user, sharedBy] = await Promise.all([load(share.userId), load(share.sharedBy)]);
        return {
          id: share._id,
          userId: share.userId,
          role: "collaborator" as const,
          accessRole: await getProjectRole(ctx, project, share.userId),
          ...userSummary(user),
          sharedAt: share.sharedAt,
          sharedBy: share.sharedBy,
          sharedByEmail: sharedBy?.email ?? null,
        };
      }),
    );

    return {
      canManage: canManageProject(await getProjectRole(ctx, project, ctx.userId)),
      members: [
        {
          id: project.ownerId,
          userId: project.ownerId,
          role: "owner" as const,
          accessRole: "owner" as const,
          ...userSummary(owner),
          sharedAt: project.createdAt,
          sharedBy: null,
          sharedByEmail: null,
        },
        ...members,
      ],
    };
  },
});

export const getProjectActivity = protectedQuery({
  args: { projectId: v.id("project") },
  handler: async (ctx, args) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project, { skipArchivedCheck: true });

    const users = new Map<string, Awaited<ReturnType<typeof findUser>>>();
    const load = async (userId: string) => {
      if (!users.has(userId)) users.set(userId, await findUser(ctx, userId));
      return users.get(userId) ?? null;
    };

    const [owner, shares, environments, lastLog] = await Promise.all([
      load(project.ownerId),
      listActiveSharesByProject(ctx, project._id),
      ctx.db
        .query("environment")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))
        .collect(),
      ctx.db
        .query("actionLog")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))
        .order("desc")
        .first(),
    ]);

    const members = await Promise.all(
      shares.map(async (share) => {
        const [user, sharedBy] = await Promise.all([load(share.userId), load(share.sharedBy)]);
        return {
          id: share._id,
          userId: share.userId,
          role: "collaborator" as const,
          accessRole: await getProjectRole(ctx, project, share.userId),
          ...userSummary(user),
          sharedAt: share.sharedAt,
          sharedBy: share.sharedBy,
          sharedByEmail: sharedBy?.email ?? null,
        };
      }),
    );

    const role = await getProjectRole(ctx, project, ctx.userId);
    const organization =
      project.organizationId === undefined
        ? null
        : await findOrganization(ctx, project.organizationId);

    return {
      project: {
        id: project._id,
        name: project.name,
        slug: project.slug,
        description: project.description ?? null,
        ownerId: project.ownerId,
        isArchived: project.isArchived,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        organizationName: organization?.name ?? null,
        canEdit: canEditProject(role),
        canManage: canManageProject(role),
      },
      members: [
        {
          id: project.ownerId,
          userId: project.ownerId,
          role: "owner" as const,
          accessRole: "owner" as const,
          ...userSummary(owner),
          sharedAt: project.createdAt,
          sharedBy: null,
          sharedByEmail: null,
        },
        ...members,
      ],
      environments: environments
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .map((environment) => ({
          id: environment._id,
          name: environment.name,
          slug: environment.slug,
        })),
      lastActivity: lastLog
        ? {
            action: lastLog.action,
            timestamp: lastLog.timestamp,
            userId: lastLog.userId,
          }
        : null,
      serverTime: Date.now(),
    };
  },
});

export const listActivityProjects = protectedQuery({
  args: {},
  handler: async (ctx) => {
    const owned = await listActiveHeldProjects(ctx, ctx.userId);
    const shares = await listActiveSharesByUser(ctx, ctx.userId);

    const summarize = async (project: Doc<"project">, isOwner: boolean) => {
      const [owner, activeShares, lastLog] = await Promise.all([
        findUser(ctx, project.ownerId),
        listActiveSharesByProject(ctx, project._id),
        ctx.db
          .query("actionLog")
          .withIndex("by_project", (q) => q.eq("projectId", project._id))
          .order("desc")
          .first(),
      ]);

      return {
        id: project._id,
        name: project.name,
        slug: project.slug,
        description: project.description ?? null,
        isOwner,
        role: isOwner ? ("owner" as const) : ("collaborator" as const),
        owner: {
          id: project.ownerId,
          ...userSummary(owner),
        },
        memberCount: 1 + activeShares.length,
        lastActivity: lastLog
          ? {
              action: lastLog.action,
              timestamp: lastLog.timestamp,
              userId: lastLog.userId,
            }
          : null,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      };
    };

    const projects = [];
    for (const project of owned) {
      projects.push(await summarize(project, true));
    }
    for (const share of shares) {
      const project = await ctx.db.get(share.projectId);
      if (!project || project.isArchived) continue;
      if (!(await isUnlockedByOwnerPlan(ctx, project))) continue;
      projects.push(await summarize(project, false));
    }

    projects.sort(
      (a, b) =>
        (b.lastActivity?.timestamp ?? b.updatedAt) - (a.lastActivity?.timestamp ?? a.updatedAt) ||
        a.name.localeCompare(b.name),
    );
    return { projects };
  },
});

export const exportAuditLog = protectedQuery({
  args: {
    projectId: v.optional(v.id("project")),
    limit: v.optional(v.number()),
    since: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rawLimit = args.limit ?? MAX_AUDIT_EXPORT_EVENTS;
    if (!Number.isFinite(rawLimit) || rawLimit < 1) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "limit must be a positive number",
        severity: ErrorSeverity.Low,
      });
    }
    if (args.since !== undefined && !Number.isFinite(args.since)) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "since must be a valid timestamp",
        severity: ErrorSeverity.Low,
      });
    }
    const limit = Math.min(Math.floor(rawLimit), MAX_AUDIT_EXPORT_EVENTS);
    const since = args.since;

    const projectMap = new Map<Id<"project">, Doc<"project">>();
    let logs: Doc<"actionLog">[] = [];
    let truncated = false;

    const queryLogs = async (projectId: Id<"project">) =>
      await ctx.db
        .query("actionLog")
        .withIndex("by_project", (q) => {
          const base = q.eq("projectId", projectId);
          return since !== undefined ? base.gte("timestamp", since) : base;
        })
        .order("desc")
        .take(limit + 1);

    if (args.projectId) {
      const project = await getProjectOrThrow(ctx, args.projectId);
      await assertProjectAccess(ctx, project, { skipArchivedCheck: true });
      projectMap.set(project._id, project);
      const rows = await queryLogs(project._id);
      if (rows.length > limit) truncated = true;
      logs = rows.slice(0, limit);
    } else {
      const owned = await ctx.db
        .query("project")
        .withIndex("by_owner", (q) => q.eq("ownerId", ctx.userId))
        .take(100);
      for (const project of owned) projectMap.set(project._id, project);

      const merged = new Map<Id<"actionLog">, Doc<"actionLog">>();
      const byUser = await ctx.db
        .query("actionLog")
        .withIndex("by_user", (q) => {
          const base = q.eq("userId", ctx.userId);
          return since !== undefined ? base.gte("timestamp", since) : base;
        })
        .order("desc")
        .take(limit + 1);
      for (const row of byUser) merged.set(row._id, row);

      for (const project of owned) {
        const rows = await queryLogs(project._id);
        for (const row of rows) merged.set(row._id, row);
      }

      const all = [...merged.values()].sort((a, b) => b.timestamp - a.timestamp);
      if (all.length > limit) truncated = true;
      logs = all.slice(0, limit);
    }

    for (const log of logs) {
      if (log.projectId && !projectMap.has(log.projectId)) {
        const project = await ctx.db.get(log.projectId);
        if (project) projectMap.set(project._id, project);
      }
    }

    const lines: string[] = [];
    let bytes = 0;
    for (const log of logs) {
      const project = log.projectId ? projectMap.get(log.projectId) : undefined;
      const line = formatAuditLogLine(log, {
        projectSlug: project?.slug,
        workspaceId: project?.ownerId ?? log.userId,
      });
      if (lines.length > 0 && bytes + line.length > MAX_AUDIT_EXPORT_BYTES) {
        truncated = true;
        break;
      }
      lines.push(line);
      bytes += line.length + 1;
    }

    return {
      format: "jsonl" as const,
      version: AUDIT_EXPORT_VERSION,
      generatedAt: Date.now(),
      count: lines.length,
      truncated,
      content: lines.length > 0 ? `${lines.join("\n")}\n` : "",
    };
  },
});

export const _loadAuditDelivery = internalQuery({
  args: { deliveryId: v.id("auditWebhookDelivery") },
  handler: async (ctx, { deliveryId }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery) return null;
    const webhook = await ctx.db.get(delivery.webhookId);
    return { delivery, webhook };
  },
});

export const _finishAuditDelivery = internalMutation({
  args: {
    deliveryId: v.id("auditWebhookDelivery"),
    outcome: v.union(
      v.literal("delivered"),
      v.literal("retry"),
      v.literal("failed"),
      v.literal("dropped"),
    ),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery) return { recorded: false };

    const now = Date.now();
    const error = args.error?.slice(0, 500);

    if (args.outcome === "retry") {
      await ctx.db.patch(delivery._id, {
        attempts: args.attempts,
        nextAttemptAt: args.nextAttemptAt ?? now,
        lastError: error,
      });
      return { recorded: true };
    }

    await ctx.db.delete(delivery._id);
    if (args.outcome === "delivered" || args.outcome === "failed") {
      const webhook = await ctx.db.get(delivery.webhookId);
      if (webhook) {
        await ctx.db.patch(webhook._id, {
          lastDeliveryAt: now,
          lastDeliveryStatus: args.outcome === "delivered" ? "success" : "failed",
          lastDeliveryError: args.outcome === "failed" ? error : undefined,
        });
        // Once per outage, and once a day at most when the address answers only now and then.
        if (
          args.outcome === "failed" &&
          webhook.lastDeliveryStatus !== "failed" &&
          (await claimNotice(
            ctx,
            webhook.userId,
            `audit-webhook:${new Date(now).toISOString().slice(0, 10)}`,
          ))
        ) {
          await queueEmail(ctx, await findUser(ctx, webhook.userId), {
            kind: EmailKind.AuditWebhookFailing,
            host: new URL(webhook.url).host,
            error,
          });
        }
      }
    }
    return { recorded: true };
  },
});

export const _deliverAuditDelivery = internalAction({
  args: { deliveryId: v.id("auditWebhookDelivery") },
  returns: v.object({
    status: v.union(
      v.literal("delivered"),
      v.literal("retry"),
      v.literal("failed"),
      v.literal("dropped"),
      v.literal("skipped"),
    ),
  }),
  handler: async (ctx, { deliveryId }) => {
    const loaded = await ctx.runQuery(internal.audit._loadAuditDelivery, { deliveryId });
    if (!loaded) return { status: "skipped" as const };

    const { delivery, webhook } = loaded;
    if (!webhook || !webhook.enabled) {
      await ctx.runMutation(internal.audit._finishAuditDelivery, {
        deliveryId,
        outcome: "dropped",
        attempts: delivery.attempts,
      });
      return { status: "dropped" as const };
    }

    const now = Date.now();
    if (delivery.nextAttemptAt > now) {
      await ctx.scheduler.runAfter(
        delivery.nextAttemptAt - now,
        internal.audit._deliverAuditDelivery,
        { deliveryId },
      );
      return { status: "retry" as const };
    }

    const attempts = delivery.attempts + 1;
    const svixId = `audit_${delivery.eventId}`;
    const timestamp = Math.floor(now / 1000);
    const signature = await signSvixPayload(delivery.payload, svixId, timestamp, webhook.secret);

    let errorMessage: string | undefined;
    let delivered = false;
    try {
      const response = await fetch(webhook.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Relic-Audit-Webhook/1.0",
          "svix-id": svixId,
          "svix-timestamp": String(timestamp),
          "svix-signature": signature,
        },
        body: delivery.payload,
        redirect: "manual",
      });
      delivered = response.ok;
      if (!delivered) errorMessage = `HTTP ${response.status}`;
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }

    if (delivered) {
      await ctx.runMutation(internal.audit._finishAuditDelivery, {
        deliveryId,
        outcome: "delivered",
        attempts,
      });
      return { status: "delivered" as const };
    }

    if (attempts >= MAX_AUDIT_WEBHOOK_ATTEMPTS) {
      await ctx.runMutation(internal.audit._finishAuditDelivery, {
        deliveryId,
        outcome: "failed",
        attempts,
        error: errorMessage,
      });
      return { status: "failed" as const };
    }

    const delay = auditWebhookRetryDelayMs(attempts);
    await ctx.runMutation(internal.audit._finishAuditDelivery, {
      deliveryId,
      outcome: "retry",
      attempts,
      nextAttemptAt: now + delay,
      error: errorMessage,
    });
    await ctx.scheduler.runAfter(delay, internal.audit._deliverAuditDelivery, { deliveryId });
    return { status: "retry" as const };
  },
});
