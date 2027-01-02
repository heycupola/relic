import { type Infer, v } from "convex/values";
import { EmailKind } from "../types";
import { passwordResetSource, unlockMethodKind } from "../unlockSchema";

const rotationDigestItem = v.object({
  key: v.string(),
  projectName: v.string(),
  environmentName: v.string(),
  folderName: v.optional(v.string()),
  ageDays: v.number(),
  rotateEveryDays: v.number(),
});

const accessTarget = {
  projectName: v.string(),
  environmentName: v.string(),
  folderName: v.optional(v.string()),
};

const credentialType = v.union(v.literal("api-key"), v.literal("service-account"));

/** Everything an email says. Plan emails with an `organizationName` are about its Team plan. */
export const emailDataValidator = v.union(
  v.object({
    kind: v.literal(EmailKind.AccessDecided),
    ...accessTarget,
    requestId: v.string(),
    decision: v.union(v.literal("approved"), v.literal("denied"), v.literal("revoked")),
    deciderName: v.string(),
    /** A protected read works with the usual commands; a sealed grant needs its own. */
    isProtectedRead: v.boolean(),
    expiresAt: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal(EmailKind.AccessRemoved),
    actorName: v.optional(v.string()),
    /** What the person lost: an organization, a project, or one environment of a project. */
    organizationName: v.optional(v.string()),
    projectName: v.optional(v.string()),
    environmentName: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(EmailKind.AccessRequested),
    ...accessTarget,
    requestId: v.string(),
    requesterName: v.string(),
    requesterEmail: v.string(),
    /** Empty when the request is for every key. */
    keys: v.array(v.string()),
    durationMs: v.number(),
    reason: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(EmailKind.AccessRestricted),
    userName: v.string(),
    ownedProjectCount: v.number(),
    sharedProjectCount: v.number(),
    readOnly: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal(EmailKind.AccountDeleted),
    userName: v.string(),
    projectsDeleted: v.number(),
    sharesRevoked: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.AuditWebhookFailing),
    host: v.string(),
    error: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(EmailKind.CollaboratorAdded),
    userName: v.string(),
    projectName: v.string(),
    ownerName: v.string(),
    projectId: v.optional(v.string()),
    role: v.optional(v.union(v.literal("viewer"), v.literal("editor"))),
  }),
  v.object({
    kind: v.literal(EmailKind.CredentialCreated),
    type: credentialType,
    name: v.string(),
    projectName: v.optional(v.string()),
    creatorEmail: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.CredentialsExpiring),
    credentials: v.array(
      v.object({
        type: credentialType,
        name: v.string(),
        projectName: v.optional(v.string()),
        expiresAt: v.number(),
      }),
    ),
  }),
  v.object({ kind: v.literal(EmailKind.DeviceSignedIn), at: v.number() }),
  v.object({
    kind: v.literal(EmailKind.DeviceUnlocked),
    deviceName: v.string(),
    at: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.EnvironmentShared),
    ownerName: v.string(),
    projectName: v.string(),
    environmentName: v.string(),
    shareId: v.string(),
    keyCount: v.number(),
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
    kind: v.literal(EmailKind.GracePeriodEnding),
    organizationId: v.optional(v.string()),
    organizationName: v.optional(v.string()),
    endsAt: v.number(),
    readOnlyAfter: v.boolean(),
  }),
  v.object({
    kind: v.literal(EmailKind.GracePeriodStarted),
    userName: v.string(),
    daysRemaining: v.number(),
    readOnlyAfter: v.optional(v.boolean()),
    paymentFailed: v.optional(v.boolean()),
    organizationId: v.optional(v.string()),
    organizationName: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(EmailKind.InvitationAccepted),
    memberName: v.string(),
    memberEmail: v.string(),
    organizationId: v.string(),
    organizationName: v.string(),
    role: v.string(),
  }),
  v.object({
    kind: v.literal(EmailKind.KeyRotationNeeded),
    removedEmail: v.optional(v.string()),
    /** `isNewOwner` when the project belonged to the person who left. */
    projects: v.array(v.object({ name: v.string(), isNewOwner: v.boolean() })),
  }),
  v.object({
    kind: v.literal(EmailKind.OrganizationInvitation),
    inviterName: v.string(),
    organizationName: v.string(),
    invitationId: v.string(),
  }),
  v.object({
    kind: v.literal(EmailKind.PasskeyChanged),
    change: v.union(v.literal("added"), v.literal("removed")),
    name: v.string(),
    at: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.PasskeyUnlockAdded),
    name: v.string(),
    at: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.PasswordChanged),
    at: v.number(),
    /** Set when it was changed without the old password. */
    resetWith: v.optional(passwordResetSource),
    /** What a rotation of the account keys made useless. */
    removed: v.optional(v.array(unlockMethodKind)),
  }),
  v.object({
    kind: v.literal(EmailKind.PlanUpgraded),
    userName: v.string(),
    sharesPerProject: v.optional(v.number()),
    trialEndsAt: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal(EmailKind.ProjectTransferred),
    projectId: v.string(),
    projectName: v.string(),
  }),
  v.object({
    kind: v.literal(EmailKind.ProtectedEnvironmentOverride),
    userName: v.string(),
    ...accessTarget,
    projectId: v.optional(v.string()),
    requesterName: v.string(),
    requesterEmail: v.string(),
    reason: v.string(),
    expiresAt: v.number(),
  }),
  v.object({
    kind: v.literal(EmailKind.RecoveryCodeChanged),
    change: v.union(v.literal("created"), v.literal("replaced"), v.literal("removed")),
    at: v.number(),
  }),
  v.object({ kind: v.literal(EmailKind.RecoveryReminder) }),
  v.object({
    kind: v.literal(EmailKind.RotationDigest),
    userName: v.string(),
    overdue: v.array(rotationDigestItem),
    overdueCount: v.number(),
    dueSoonCount: v.number(),
  }),
  v.object({ kind: v.literal(EmailKind.SetupReminder) }),
  v.object({
    kind: v.literal(EmailKind.TeamStarted),
    organizationId: v.string(),
    organizationName: v.string(),
    people: v.number(),
    monthlyPriceUsd: v.number(),
    trialEndsAt: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal(EmailKind.TrialEnded),
    paymentFailed: v.optional(v.boolean()),
    organizationId: v.optional(v.string()),
    organizationName: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(EmailKind.TrialEnding),
    endsAt: v.number(),
    priceUsd: v.number(),
    interval: v.union(v.literal("month"), v.literal("year")),
    organizationId: v.optional(v.string()),
    organizationName: v.optional(v.string()),
  }),
  v.object({ kind: v.literal(EmailKind.Welcome), userName: v.string() }),
);

export type EmailData = Infer<typeof emailDataValidator>;
export type EmailOf<K extends EmailKind> = Extract<EmailData, { kind: K }>;
