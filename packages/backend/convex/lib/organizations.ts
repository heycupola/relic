import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { betterAuthAdapter } from "./betterAuthStore";
import { getPlanState, type PlanState } from "./plans";

type ComponentCtx = Pick<QueryCtx, "runQuery">;

export type OrganizationMember = { id: string; userId: string; role: string };

const MEMBER_PAGE_SIZE = 200;

/** Better Auth stores several roles in one comma-separated string. */
export function isOrganizationAdmin(role: string): boolean {
  return role
    .split(",")
    .map((entry) => entry.trim())
    .some((entry) => entry === "owner" || entry === "admin");
}

function toMember(row: Record<string, unknown>): OrganizationMember {
  return { id: String(row._id), userId: String(row.userId), role: String(row.role ?? "member") };
}

export async function findOrganizationMember(
  ctx: ComponentCtx,
  organizationId: string,
  userId: string,
): Promise<OrganizationMember | null> {
  const row = await ctx.runQuery(betterAuthAdapter.findOne, {
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "userId", value: userId },
    ],
  });
  return row ? toMember(row) : null;
}

export async function listOrganizationMembers(
  ctx: ComponentCtx,
  organizationId: string,
): Promise<OrganizationMember[]> {
  const members: OrganizationMember[] = [];
  let cursor: string | null = null;
  while (true) {
    const result: Awaited<ReturnType<typeof loadPage>> = await loadPage(
      ctx,
      organizationId,
      cursor,
    );
    members.push(...result.page.map(toMember));
    if (result.isDone) return members;
    cursor = result.continueCursor;
  }
}

async function loadPage(ctx: ComponentCtx, organizationId: string, cursor: string | null) {
  return await ctx.runQuery(betterAuthAdapter.findMany, {
    model: "member",
    where: [{ field: "organizationId", value: organizationId }],
    paginationOpts: { numItems: MEMBER_PAGE_SIZE, cursor },
  });
}

export async function findOrganization(
  ctx: ComponentCtx,
  organizationId: string,
): Promise<{ id: string; name: string } | null> {
  const row = await ctx.runQuery(betterAuthAdapter.findOne, {
    model: "organization",
    where: [{ field: "_id", value: organizationId }],
  });
  return row ? { id: String(row._id), name: String(row.name) } : null;
}

export async function findOrganizationPlan(
  ctx: Pick<QueryCtx, "db">,
  organizationId: string,
): Promise<Doc<"organizationPlan"> | null> {
  return await ctx.db
    .query("organizationPlan")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .first();
}

/** The organization's plan in the same shape as a person's, so one set of checks covers both. */
export async function getOrganizationPlanState(
  ctx: Pick<QueryCtx, "db">,
  organizationId: string,
  now = Date.now(),
): Promise<PlanState> {
  const plan = await findOrganizationPlan(ctx, organizationId);
  return getPlanState(
    { hasPro: plan !== null && plan.endedAt === undefined, planDowngradedAt: plan?.endedAt },
    now,
  );
}

/** True while the person belongs to an organization whose plan covers its members. */
export async function hasPaidOrganization(
  ctx: Pick<QueryCtx, "db" | "runQuery">,
  userId: string,
  options: { allowGracePeriod: boolean },
): Promise<boolean> {
  const memberships = await ctx.runQuery(betterAuthAdapter.findMany, {
    model: "member",
    where: [{ field: "userId", value: userId }],
    paginationOpts: { numItems: MEMBER_PAGE_SIZE, cursor: null },
  });
  for (const membership of memberships.page) {
    const state = await getOrganizationPlanState(ctx, String(membership.organizationId));
    if (state.isPro || (options.allowGracePeriod && state.inGracePeriod)) return true;
  }
  return false;
}
