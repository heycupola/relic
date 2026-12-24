import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { createLogger } from "./lib/logger";
import { EmailKind } from "./lib/types";
import { sendEmail } from "./resend";

const log = createLogger("emails");

const emailData = v.union(
  v.object({
    kind: v.literal(EmailKind.AccessRestricted),
    userName: v.string(),
    ownedProjectCount: v.number(),
    sharedProjectCount: v.number(),
    readOnly: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal(EmailKind.CollaboratorAdded),
    userName: v.string(),
    projectName: v.string(),
    ownerName: v.string(),
  }),
  v.object({
    kind: v.literal(EmailKind.GracePeriodStarted),
    userName: v.string(),
    daysRemaining: v.number(),
    readOnlyAfter: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal(EmailKind.FreePlanEnding),
    userName: v.string(),
    endsAt: v.number(),
    priceUsd: v.number(),
    yearlyPriceUsd: v.number(),
    trialDays: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.PlanUpgraded),
    userName: v.string(),
    sharesPerProject: v.optional(v.number()),
    trialEndsAt: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal(EmailKind.OrganizationInvitation),
    inviterName: v.string(),
    organizationName: v.string(),
    invitationId: v.string(),
  }),
  v.object({
    kind: v.literal(EmailKind.ProtectedEnvironmentOverride),
    userName: v.string(),
    projectName: v.string(),
    environmentName: v.string(),
    folderName: v.optional(v.string()),
    requesterName: v.string(),
    requesterEmail: v.string(),
    reason: v.string(),
    expiresAt: v.number(),
  }),
  v.object({ kind: v.literal(EmailKind.Welcome), userName: v.string() }),
);

/** Lets mutations send transactional email after they commit. */
export const _send = internalAction({
  args: { userId: v.string(), to: v.string(), data: emailData },
  handler: async (ctx, { userId, to, data }) => {
    try {
      await sendEmail(ctx, userId, to, data);
    } catch (error) {
      log.error("Failed to send email", { kind: data.kind, userId, error: String(error) });
    }
  },
});
