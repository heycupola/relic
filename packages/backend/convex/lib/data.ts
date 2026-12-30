import type { FunctionReturnType, WithoutSystemFields } from "convex/server";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id as BetterAuthId } from "../betterAuth/_generated/dataModel";
import { enqueueAuditWebhook } from "./audit";
import { notFoundError } from "./errors";

type StoredUser = FunctionReturnType<typeof components.betterAuth.user.loadUserById>;

/** The account with the plan it subscribes to, ready for `getPlanState`. */
export type User = StoredUser & { subscriptionPlanId?: string; trialEndsAt?: number };

type UserReaderCtx = Pick<QueryCtx, "db" | "runQuery">;

export async function findUserPlan(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
): Promise<Doc<"userPlan"> | null> {
  return await ctx.db
    .query("userPlan")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

export async function loadUser(ctx: UserReaderCtx, userId: string): Promise<User> {
  const [user, plan] = await Promise.all([
    ctx.runQuery(components.betterAuth.user.loadUserById, {
      userId: userId as BetterAuthId<"user">,
    }),
    findUserPlan(ctx, userId),
  ]);
  return {
    ...user,
    subscriptionPlanId: plan?.subscriptionPlanId,
    trialEndsAt: plan?.trialEndsAt,
  };
}

export async function findUser(ctx: UserReaderCtx, userId: string): Promise<User | null> {
  try {
    return await loadUser(ctx, userId);
  } catch {
    return null;
  }
}

export async function getProjectOrThrow(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
): Promise<Doc<"project">> {
  const project = await ctx.db.get(projectId);
  if (!project) notFoundError("project");
  return project;
}

/** Every active project whose key is wrapped for this person, organization projects included. */
export async function listActiveHeldProjects(
  ctx: Pick<QueryCtx, "db">,
  ownerId: string,
): Promise<Doc<"project">[]> {
  return await ctx.db
    .query("project")
    .withIndex("by_owner_archived", (q) => q.eq("ownerId", ownerId).eq("isArchived", false))
    .collect();
}

export async function listActiveOrganizationProjects(
  ctx: Pick<QueryCtx, "db">,
  organizationId: string,
): Promise<Doc<"project">[]> {
  return await ctx.db
    .query("project")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .filter((q) => q.eq(q.field("isArchived"), false))
    .collect();
}

/** Personal projects only: an organization's projects never count toward one person's plan. */
export async function listActiveOwnedProjects(
  ctx: Pick<QueryCtx, "db">,
  ownerId: string,
): Promise<Doc<"project">[]> {
  const projects = await listActiveHeldProjects(ctx, ownerId);
  return projects.filter((project) => project.organizationId === undefined);
}

export async function listActiveSharesByProject(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
): Promise<Doc<"projectShare">[]> {
  return await ctx.db
    .query("projectShare")
    .withIndex("by_project_active", (q) => q.eq("projectId", projectId).eq("revokedAt", undefined))
    .collect();
}

export async function listActiveSharesByUser(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
): Promise<Doc<"projectShare">[]> {
  return await ctx.db
    .query("projectShare")
    .withIndex("by_user_active", (q) => q.eq("userId", userId).eq("revokedAt", undefined))
    .collect();
}

export async function findActiveShare(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
  userId: string,
): Promise<Doc<"projectShare"> | null> {
  return await ctx.db
    .query("projectShare")
    .withIndex("by_project_user_active", (q) =>
      q.eq("projectId", projectId).eq("userId", userId).eq("revokedAt", undefined),
    )
    .first();
}

export type ActionLogEntry = Omit<WithoutSystemFields<Doc<"actionLog">>, "timestamp">;

export async function insertActionLog(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  entry: ActionLogEntry,
): Promise<Id<"actionLog">> {
  const timestamp = Date.now();
  const actionLogId = await ctx.db.insert("actionLog", { ...entry, timestamp });
  await enqueueAuditWebhook(ctx, { _id: actionLogId, timestamp, ...entry });
  return actionLogId;
}
