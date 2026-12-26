import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  findActiveShare,
  findUser,
  listActiveOwnedProjects,
  listActiveSharesByUser,
  type User,
} from "./data";
import { CHOOSE_PLAN_URL, createError, ErrorCode, permissionError } from "./errors";
import {
  findOrganizationMember,
  getOrganizationPlanState,
  isOrganizationAdmin,
  listMemberOrganizationIds,
} from "./organizations";
import { getAccessibleProjectIds, getPlanState, type PlanFields, type PlanState } from "./plans";
import { ErrorSeverity } from "./types";

export enum ProjectAccessReason {
  GracePeriod = "grace_period",
  WithinLimit = "within_limit",
  Restricted = "restricted",
  Archived = "archived",
}

export type ProjectAccessResult = {
  accessible: boolean;
  reason?: ProjectAccessReason;
  gracePeriodDaysRemaining?: number;
};

type ReaderCtx = Pick<QueryCtx, "db" | "runQuery">;
type AccessCtx = ReaderCtx & { userId: string };

/** Stops an account without a plan from adding or changing anything. Reading stays allowed. */
export function assertPlanAllowsWrites(account: PlanFields | null, isOwnAccount = true): void {
  if (account && getPlanState(account).canWrite) return;
  createError({
    code: ErrorCode.PRO_PLAN_REQUIRED,
    message: isOwnAccount
      ? `Your account has no active plan, so it is read-only. You can still read and export your secrets. Choose a plan at ${CHOOSE_PLAN_URL} to make changes.`
      : "The project owner has no active plan, so this project is read-only.",
    severity: ErrorSeverity.Medium,
    // A collaborator can't choose the owner's plan, so only the account itself gets the link.
    ...(isOwnAccount ? { metadata: { upgradeUrl: CHOOSE_PLAN_URL } } : {}),
  });
}

/**
 * - owner: holds the project's own copy of the key
 * - admin: an owner or admin of the organization the project belongs to
 * - editor: may change secrets, folders and environments
 * - viewer: may read
 */
export type ProjectRole = "owner" | "admin" | "editor" | "viewer";

export function canEditProject(role: ProjectRole | null): boolean {
  return role === "owner" || role === "admin" || role === "editor";
}

export function canManageProject(role: ProjectRole | null): boolean {
  return role === "owner" || role === "admin";
}

/** Null without a wrapped project key, or, for an organization's project, without membership. */
export async function getProjectRole(
  ctx: ReaderCtx,
  project: Doc<"project">,
  userId: string,
): Promise<ProjectRole | null> {
  if (project.ownerId === userId) return "owner";
  const share = await findActiveShare(ctx, project._id, userId);
  if (!share) return null;
  if (project.organizationId === undefined) return "viewer";

  const member = await findOrganizationMember(ctx, project.organizationId, userId);
  if (!member) return null;
  if (isOrganizationAdmin(member.role)) return "admin";
  return share.role === "editor" || project.organizationAccess === "editor" ? "editor" : "viewer";
}

/** The plan that pays for this project: the organization's, or the owner's. */
export async function getProjectPlanState(
  ctx: ReaderCtx,
  project: Doc<"project">,
  now = Date.now(),
): Promise<PlanState | null> {
  if (project.organizationId !== undefined) {
    return await getOrganizationPlanState(ctx, project.organizationId, now);
  }
  const owner = await findUser(ctx, project.ownerId);
  return owner ? getPlanState(owner, now) : null;
}

/**
 * False when the owner was downgraded, the grace period ended and this project is over the free
 * allowance. An organization's projects stay readable after its plan ends; they stop taking writes.
 */
export async function isUnlockedByOwnerPlan(
  ctx: ReaderCtx,
  project: Doc<"project">,
): Promise<boolean> {
  if (project.organizationId !== undefined) return true;

  const owner = await findUser(ctx, project.ownerId);
  if (!owner) return false;

  const state = getPlanState(owner);
  if (!state.isRestricted || !owner.planDowngradedAt) return true;

  const projects = await listActiveOwnedProjects(ctx, project.ownerId);
  return getAccessibleProjectIds(projects, state).has(project._id);
}

export async function isProjectAccessible(
  ctx: AccessCtx,
  project: Doc<"project">,
): Promise<ProjectAccessResult> {
  if (project.isArchived) {
    return { accessible: false, reason: ProjectAccessReason.Archived };
  }

  const role = await getProjectRole(ctx, project, ctx.userId);
  if (role === "owner") {
    return { accessible: true, reason: ProjectAccessReason.WithinLimit };
  }
  if (!role || !(await isUnlockedByOwnerPlan(ctx, project))) {
    return { accessible: false, reason: ProjectAccessReason.Restricted };
  }

  return { accessible: true, reason: ProjectAccessReason.WithinLimit };
}

export async function assertProjectAccess(
  ctx: AccessCtx,
  project: Doc<"project">,
  options?: { skipArchivedCheck?: boolean },
): Promise<void> {
  const { accessible, reason } = await isProjectAccessible(ctx, project);
  if (accessible) return;

  if (reason === ProjectAccessReason.Archived && options?.skipArchivedCheck) {
    if (await getProjectRole(ctx, project, ctx.userId)) return;
    permissionError("access this project", ErrorSeverity.High);
  }

  if (reason === ProjectAccessReason.Restricted) {
    permissionError("access this project", ErrorSeverity.High);
  }

  createError({
    code: ErrorCode.PROJECT_INACCESSIBLE,
    message:
      reason === ProjectAccessReason.Archived
        ? "This project is archived"
        : "This project is not accessible",
    severity: ErrorSeverity.High,
  });
}

/** An organization's project takes changes only while the organization's plan is active. */
export async function assertOrganizationCanWrite(
  ctx: ReaderCtx,
  organizationId: string,
): Promise<void> {
  const state = await getOrganizationPlanState(ctx, organizationId);
  if (state.isRestricted) {
    createError({
      code: ErrorCode.TEAM_PLAN_REQUIRED,
      message:
        "This organization's plan doesn't include projects. Existing projects are read-only.",
      severity: ErrorSeverity.Medium,
    });
  }
}

/** The organization's plan decides for its projects, and the owner's plan for personal ones. */
export async function assertProjectPlanAllowsWrites(
  ctx: AccessCtx,
  project: Doc<"project">,
): Promise<void> {
  if (project.organizationId !== undefined) {
    await assertOrganizationCanWrite(ctx, project.organizationId);
  } else {
    assertPlanAllowsWrites(await findUser(ctx, project.ownerId), project.ownerId === ctx.userId);
  }
}

/** Personal shares are read-only. In an organization, editors and admins may change contents too. */
export async function assertProjectWriteAccess(
  ctx: AccessCtx,
  project: Doc<"project">,
  options?: { allowWithoutPlan?: boolean },
): Promise<void> {
  await assertProjectAccess(ctx, project);
  if (!canEditProject(await getProjectRole(ctx, project, ctx.userId))) {
    createError({
      code: ErrorCode.INSUFFICIENT_PERMISSION,
      message:
        project.organizationId === undefined
          ? "This project is shared with you as read-only. Ask the owner to make changes."
          : "You have read-only access to this project. Ask an organization admin for the editor role.",
      severity: ErrorSeverity.Medium,
    });
  }
  // Without a plan people can still remove data.
  if (!options?.allowWithoutPlan) await assertProjectPlanAllowsWrites(ctx, project);
}

/** For actions that need the owner's own copy of the project key. */
export function assertProjectOwner(
  ctx: { userId: string },
  project: Doc<"project">,
  action: string,
): void {
  if (project.ownerId !== ctx.userId) {
    createError({
      code: ErrorCode.INSUFFICIENT_PERMISSION,
      message: `Only the project owner can ${action}`,
      severity: ErrorSeverity.High,
    });
  }
}

/** The project owner, or an admin of the organization the project belongs to. */
export async function assertProjectManager(
  ctx: AccessCtx,
  project: Doc<"project">,
  action: string,
): Promise<void> {
  if (canManageProject(await getProjectRole(ctx, project, ctx.userId))) return;
  createError({
    code: ErrorCode.INSUFFICIENT_PERMISSION,
    message:
      project.organizationId === undefined
        ? `Only the project owner can ${action}`
        : `Only the project owner or an organization admin can ${action}`,
    severity: ErrorSeverity.High,
  });
}

/** Stands in for the target of `canFindUser` when no account has the email. */
export const NO_ACCOUNT_ID = "no-account";

/**
 * Whether the caller may learn that this account exists and has keys: it is their own, it allowed
 * their email, or the two already see each other through an organization or a shared project.
 *
 * Every read starts from the caller's own organizations, shares and projects and looks for this
 * one account in them, so the work doesn't grow with what the account holds. When no account has
 * the email, pass `NO_ACCOUNT_ID`, which no account has. The same reads then run and find nothing,
 * so the caller needs no separate path that would tell the cases apart.
 */
export async function canFindUser(
  ctx: ReaderCtx,
  caller: User,
  targetId: string,
): Promise<boolean> {
  if (caller._id === targetId) return true;
  const [allowed, organizationIds, heldShares, ownedProjects] = await Promise.all([
    ctx.db
      .query("allowedKeyLookup")
      .withIndex("by_user_email", (q) =>
        q.eq("userId", targetId).eq("email", caller.email.toLowerCase()),
      )
      .first(),
    listMemberOrganizationIds(ctx, caller._id),
    listActiveSharesByUser(ctx, caller._id),
    // Archived ones too: the people in them already see each other.
    ctx.db
      .query("project")
      .withIndex("by_owner", (q) => q.eq("ownerId", caller._id))
      .collect(),
  ]);
  const [memberships, projectsSharedWithCaller, sharesFromCaller] = await Promise.all([
    Promise.all(organizationIds.map((id) => findOrganizationMember(ctx, id, targetId))),
    Promise.all(heldShares.map((share) => ctx.db.get(share.projectId))),
    Promise.all(ownedProjects.map((project) => findActiveShare(ctx, project._id, targetId))),
  ]);
  return (
    // Anyone can sign up with an email they don't own, so only a verified one counts.
    (allowed !== null && caller.emailVerified) ||
    memberships.some((member) => member !== null) ||
    projectsSharedWithCaller.some((project) => project?.ownerId === targetId) ||
    sharesFromCaller.some((share) => share !== null)
  );
}
