import { defineTable } from "convex/server";
import { type Infer, v } from "convex/values";

/** Extra rights a project gives one person. Missing on rows written before roles, which are viewers. */
export const projectAccessRoleValidator = v.union(v.literal("viewer"), v.literal("editor"));

/** What every member of the organization gets on a project, without being added one by one. */
export const organizationAccessValidator = v.union(
  v.literal("none"),
  v.literal("viewer"),
  v.literal("editor"),
);

export type OrganizationAccess = Infer<typeof organizationAccessValidator>;
export type ProjectAccessRole = Infer<typeof projectAccessRoleValidator>;

export const organizationTables = {
  // Organizations and members live in the Better Auth component. This row says whether the
  // organization may own projects; billing writes it. No row means it can't.
  organizationPlan: defineTable({
    organizationId: v.string(),
    plan: v.union(v.literal("team"), v.literal("enterprise")),
    /** Autumn bills this organization for Team. Unset when the plan was set by hand. */
    isSubscribed: v.optional(v.boolean()),
    /** When the trial of the current subscription ends, or ended. */
    trialEndsAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_trialEndsAt", ["trialEndsAt"])
    .index("by_endedAt", ["endedAt"]),
};
