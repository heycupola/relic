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
    {
      hasPro: plan !== null && plan.endedAt === undefined,
      planDowngradedAt: plan?.endedAt,
      trialEndsAt: plan?.trialEndsAt,
    },
    now,
  );
}

/** The first memberships of a person, more than anyone has. */
export async function listMemberOrganizationIds(
  ctx: ComponentCtx,
  userId: string,
): Promise<string[]> {
  const memberships = await ctx.runQuery(betterAuthAdapter.findMany, {
    model: "member",
    where: [{ field: "userId", value: userId }],
    paginationOpts: { numItems: MEMBER_PAGE_SIZE, cursor: null },
  });
  return memberships.page.map((row: Record<string, unknown>) => String(row.organizationId));
}

/**
 * The plan a person has through an organization. It covers the organization's projects and the
 * person's own vault, including during the grace period, but not projects they own personally.
 */
export async function findMemberPlan(
  ctx: Pick<QueryCtx, "db" | "runQuery">,
  userId: string,
): Promise<{ name: "Team" | "Enterprise" } | null> {
  let name: "Team" | "Enterprise" | null = null;
  for (const organizationId of await listMemberOrganizationIds(ctx, userId)) {
    const plan = await findOrganizationPlan(ctx, organizationId);
    if (!plan || (await getOrganizationPlanState(ctx, organizationId)).isRestricted) continue;
    if (plan.plan === "enterprise") return { name: "Enterprise" };
    name = "Team";
  }
  return name && { name };
}

/**
 * The trial is for organizations that never had a plan. Someone who already runs an organization
 * that had one gets no second trial by creating another.
 */
export async function canStartTeamTrial(
  ctx: Pick<QueryCtx, "db" | "runQuery">,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  if (await findOrganizationPlan(ctx, organizationId)) return false;
  for (const id of await listMemberOrganizationIds(ctx, userId)) {
    if (!(await findOrganizationPlan(ctx, id))) continue;
    const member = await findOrganizationMember(ctx, id, userId);
    if (member && isOrganizationAdmin(member.role)) return false;
  }
  return true;
}

/** `billed` leaves out people the identity provider deactivated. */
export async function countSeats(
  ctx: ComponentCtx,
  organizationId: string,
): Promise<{ members: number; billed: number }> {
  const members = await listOrganizationMembers(ctx, organizationId);
  const users = await Promise.all(
    members.map((member) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "user",
        where: [{ field: "_id", value: member.userId }],
      }),
    ),
  );
  return { members: members.length, billed: users.filter((user) => user && !user.banned).length };
}

const CUSTOMER_PREFIX = "org_";

/** An organization's customer in Autumn, next to the people, who use their plain user id. */
export function toOrganizationCustomerId(organizationId: string): string {
  return `${CUSTOMER_PREFIX}${organizationId}`;
}

export function parseOrganizationCustomerId(customerId: string): string | null {
  return customerId.startsWith(CUSTOMER_PREFIX) ? customerId.slice(CUSTOMER_PREFIX.length) : null;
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
