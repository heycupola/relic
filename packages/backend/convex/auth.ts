import { listMemberOrganizationIds } from "./lib/organizations";
import { handleMembersChanged } from "./organizationBilling";
import { isNewPricingLive } from "./lib/plans";
import { getAuthenticatorName, passkey } from "@better-auth/passkey";
import { scim } from "@better-auth/scim";
import { type AuthFunctions, createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  freshSessionMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { admin, deviceAuthorization, lastLoginMethod, organization } from "better-auth/plugins";
import type { GenericActionCtx, GenericMutationCtx } from "convex/server";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";
import authSchema from "./betterAuth/schema";
import { findUser } from "./lib/data";
import { queueEmail } from "./lib/notify";
import { getSiteUrl } from "./lib/site";
import { EmailKind } from "./lib/types";
import { deletePasskeyCopy } from "./lib/unlockMethods";

type CtxWithRun = GenericMutationCtx<DataModel> | GenericActionCtx<DataModel>;

function canRun(ctx: GenericCtx<DataModel>): ctx is CtxWithRun {
  return "runMutation" in ctx && "runQuery" in ctx;
}

const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_ORGANIZATION_MEMBERS = 1000;

/**
 * Stops a member from leaving or being removed while an organization project would be left with
 * nobody who can open it. SCIM skips this: an identity provider's removal always goes through.
 */
async function assertMemberCanGo(
  ctx: CtxWithRun,
  organizationId: string,
  member: { userId: string } | { memberIdOrEmail: string },
) {
  const names = await ctx.runQuery(internal.organization._listProjectsOnlyMemberHolds, {
    organizationId,
    member,
  });
  if (names.length === 0) return;
  throw new APIError("BAD_REQUEST", {
    code: "MEMBER_HOLDS_PROJECTS",
    message: `Only this member can open ${names.join(", ")}. Give another member access, or archive the project, then try again.`,
  });
}

const SITE_URL = getSiteUrl();
// WebAuthn runs on the public web origin, not the Convex HTTP proxy's hostname.
const relyingParty = new URL(SITE_URL);

function requireUserVerification(verified: boolean | undefined) {
  if (verified !== true) {
    throw new APIError("FORBIDDEN", {
      code: "USER_VERIFICATION_REQUIRED",
      message: "Verify your identity on your device to use a passkey.",
    });
  }
}

/**
 * Entra ID sends `active` as the string "True" or "False" in PATCH requests. The SCIM plugin only
 * recognizes lowercase, and would answer 204 while leaving a deactivated user enabled.
 */
function normalizeScimActive(body: unknown) {
  const operations = (body as { Operations?: unknown } | undefined)?.Operations;
  if (!Array.isArray(operations)) return body;
  const toBoolean = (value: unknown) => {
    const text = typeof value === "string" ? value.trim().toLowerCase() : undefined;
    return text === "true" ? true : text === "false" ? false : value;
  };
  return {
    ...(body as object),
    Operations: operations.map((operation: { path?: unknown; value?: unknown } | null) => {
      if (operation?.path === "active") {
        return { ...operation, value: toBoolean(operation.value) };
      }
      const value = operation?.value;
      if (value && typeof value === "object" && "active" in value) {
        return { ...operation, value: { ...value, active: toBoolean(value.active) } };
      }
      return operation;
    }),
  };
}

async function notifyPasskeyChanged(
  ctx: GenericMutationCtx<DataModel>,
  passkey: { userId: string; name?: string | null },
  change: "added" | "removed",
) {
  await queueEmail(ctx, await findUser(ctx, passkey.userId), {
    kind: EmailKind.PasskeyChanged,
    change,
    name: passkey.name || "Passkey",
    at: Date.now(),
  });
}

const authFunctions: AuthFunctions = internal.auth;

export const authComponent = createClient<DataModel, typeof authSchema>(components.betterAuth, {
  local: {
    schema: authSchema,
  },
  authFunctions,
  triggers: {
    user: {
      onCreate: async (ctx, doc) => {
        await ctx.scheduler.runAfter(0, internal.user._sendWelcomeEmail, {
          userId: doc._id,
        });
      },
      // SCIM deactivation sets `banned` through Better Auth's admin plugin.
      onUpdate: async (ctx, newDoc, oldDoc) => {
        if (newDoc.banned === true && oldDoc.banned !== true) {
          await ctx.runMutation(internal.organization._handleUserDeactivated, {
            userId: newDoc._id,
            email: newDoc.email,
          });
        }
        // A deactivated person doesn't count as a paid member.
        if (Boolean(newDoc.banned) !== Boolean(oldDoc.banned)) {
          for (const organizationId of await listMemberOrganizationIds(ctx, newDoc._id)) {
            await handleMembersChanged(ctx, organizationId);
          }
        }
      },
    },
    // Covers invitations, single sign-on, SCIM, removals and people who leave.
    member: {
      onCreate: async (ctx, doc) => handleMembersChanged(ctx, doc.organizationId),
      onDelete: async (ctx, doc) => handleMembersChanged(ctx, doc.organizationId),
    },
    // Deleting an account removes its passkeys without this trigger.
    passkey: {
      onCreate: async (ctx, doc) => notifyPasskeyChanged(ctx, doc, "added"),
      onDelete: async (ctx, doc) => {
        await deletePasskeyCopy(ctx, doc);
        await notifyPasskeyChanged(ctx, doc, "removed");
      },
    },
  },
}) as ReturnType<typeof createClient<DataModel>>;

export const { onCreate, onUpdate, onDelete } = authComponent.triggersApi();

export const createAuthOptions = (ctx: GenericCtx<DataModel>) =>
  ({
    user: {
      modelName: "user",
      additionalFields: {
        hasPro: {
          type: "boolean",
          input: false,
          required: true,
          defaultValue: false,
        },
        planDowngradedAt: {
          type: "number",
          input: false,
          required: false,
        },
        gracePeriodEmailSent: {
          type: "boolean",
          input: false,
          required: false,
        },
        accessRestrictedEmailSent: {
          type: "boolean",
          input: false,
          required: false,
        },
        publicKey: {
          type: "string",
          input: false,
          required: false,
        },
        encryptedPrivateKey: {
          type: "string",
          input: false,
          required: false,
        },
        salt: {
          type: "string",
          input: false,
          required: false,
        },
        keysUpdatedAt: {
          type: "date",
          input: false,
          required: false,
        },
        hasCompletedOnboarding: {
          type: "boolean",
          input: false,
          required: false,
          defaultValue: false,
        },
      },
    },
    baseURL: SITE_URL,
    database: authComponent.adapter(ctx),
    hooks: {
      before: createAuthMiddleware(async (request) => {
        // Configuring SSO or SCIM is a paid feature. Signing in with an existing provider is not
        // gated, so a downgraded organization never locks its members out.
        if (request.path === "/sso/register" || request.path === "/scim/generate-token") {
          const session = await getSessionFromCtx(request);
          // Like other paid setup steps, this needs an active plan, not the downgrade grace period.
          const allowed =
            !session ||
            (canRun(ctx) &&
              (await ctx.runQuery(internal.billing._canConfigureSso, {
                userId: session.user.id,
                organizationId:
                  typeof request.body?.organizationId === "string"
                    ? request.body.organizationId
                    : undefined,
              })));
          if (!allowed) {
            throw new APIError("FORBIDDEN", {
              code: "PRO_PLAN_REQUIRED",
              message: isNewPricingLive()
                ? "Single sign-on and SCIM require a Team plan."
                : "Single sign-on and SCIM require a Pro plan.",
            });
          }
        }
        if (request.path === "/organization/invite-member" && canRun(ctx)) {
          const session = await getSessionFromCtx(request);
          if (session) {
            await ctx.runMutation(internal.organization._checkInvitationRateLimit, {
              inviterId: session.user.id,
            });
          }
        }
        if (
          (request.path === "/organization/leave" ||
            request.path === "/organization/remove-member") &&
          canRun(ctx)
        ) {
          const session = await getSessionFromCtx(request);
          const active = (session?.session as { activeOrganizationId?: string } | undefined)
            ?.activeOrganizationId;
          const organizationId = request.body?.organizationId ?? active;
          if (session && typeof organizationId === "string") {
            const target = request.body?.memberIdOrEmail;
            await assertMemberCanGo(
              ctx,
              organizationId,
              request.path === "/organization/leave"
                ? { userId: session.user.id }
                : { memberIdOrEmail: String(target ?? "") },
            );
          }
        }
        if (
          request.path === "/passkey/delete-passkey" ||
          request.path === "/passkey/update-passkey"
        ) {
          await freshSessionMiddleware(request);
        }
        if (
          request.path === "/passkey/update-passkey" ||
          request.path === "/passkey/verify-registration"
        ) {
          const name = request.body?.name;
          if (
            name !== undefined &&
            (typeof name !== "string" || name.trim().length > 64 || /[\p{Cc}\p{Cf}]/u.test(name))
          ) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_PASSKEY_NAME",
              message: "Invalid passkey name.",
            });
          }
        }
        if (request.path === "/scim/v2/Users/:userId" && request.method === "PATCH") {
          return { context: { body: normalizeScimActive(request.body) } };
        }
      }),
      after: createAuthMiddleware(async (request) => {
        // Leaving doesn't run afterRemoveMember, but must take away the same access.
        if (request.path === "/organization/leave" && canRun(ctx)) {
          const left = request.context.returned as
            | { userId?: unknown; organizationId?: unknown }
            | undefined;
          if (typeof left?.userId === "string" && typeof left.organizationId === "string") {
            await ctx.runMutation(internal.organization._handleMemberRemoved, {
              userId: left.userId,
              organizationId: left.organizationId,
              organizationName: "",
              email: request.context.session?.user.email,
            });
          }
          return;
        }
        // Better Auth enforces the selection option when it verifies, but still offers "preferred" here.
        if (request.path !== "/passkey/generate-authenticate-options") return;
        const options = request.context.returned;
        if (options && typeof options === "object" && "challenge" in options) {
          return request.json({ ...options, userVerification: "required" });
        }
      }),
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID as string,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
        prompt: "select_account",
      },
      github: {
        clientId: process.env.GITHUB_CLIENT_ID as string,
        clientSecret: process.env.GITHUB_CLIENT_SECRET as string,
      },
    },
    plugins: [
      // Production still has EdDSA keys from before the 0.10 RS256 switch.
      // On the next token request, replace them so signing succeeds.
      convex({ authConfig, jwksRotateOnTokenGenerationError: true }),
      deviceAuthorization(),
      passkey({
        rpName: "Relic",
        rpID: relyingParty.hostname,
        origin: relyingParty.origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        registration: {
          requireSession: true,
          afterVerification({ verification }) {
            requireUserVerification(verification.registrationInfo?.userVerified);
            return {
              name: getAuthenticatorName(verification.registrationInfo?.aaguid) ?? "Passkey",
            };
          },
        },
        authentication: {
          afterVerification({ verification }) {
            requireUserVerification(verification.authenticationInfo.userVerified);
          },
        },
      }),
      // Provides the enforced `banned` state SCIM uses for `active: false`.
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
      organization({
        membershipLimit: MAX_ORGANIZATION_MEMBERS,
        invitationExpiresIn: INVITATION_TTL_SECONDS,
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: async ({ id, email, inviter, organization: invitedTo }) => {
          if (!canRun(ctx)) return;
          await ctx.runMutation(internal.organization._queueInvitationEmail, {
            inviterId: inviter.user.id,
            to: email,
            inviterName: inviter.user.name || inviter.user.email,
            organizationName: invitedTo.name,
            invitationId: id,
          });
        },
        organizationHooks: {
          beforeDeleteOrganization: async ({ organization: deleted }) => {
            if (!canRun(ctx)) return;
            const active = await ctx.runQuery(internal.organization._countActiveProjects, {
              organizationId: deleted.id,
            });
            if (active > 0) {
              throw new APIError("BAD_REQUEST", {
                code: "ORGANIZATION_HAS_PROJECTS",
                message: "Archive this organization's projects before deleting it.",
              });
            }
          },
          afterDeleteOrganization: async ({ organization: deleted }) => {
            if (!canRun(ctx)) return;
            await ctx.runMutation(internal.organization._releaseArchivedProjects, {
              organizationId: deleted.id,
            });
          },
          afterAcceptInvitation: async ({ invitation, member, user, organization: joined }) => {
            if (!canRun(ctx)) return;
            await ctx.runMutation(internal.organization._notifyInvitationAccepted, {
              inviterId: invitation.inviterId,
              memberName: user.name || user.email,
              memberEmail: user.email,
              organizationId: joined.id,
              organizationName: joined.name,
              role: member.role,
            });
          },
          afterRemoveMember: async ({ member, user, organization: removedFrom }) => {
            if (!canRun(ctx)) return;
            await ctx.runMutation(internal.organization._handleMemberRemoved, {
              userId: member.userId,
              organizationId: removedFrom.id,
              organizationName: removedFrom.name,
              email: user.email,
            });
          },
        },
      }),
      // The SSO plugin needs Node APIs, so it runs in ssoNode.ts; http.ts routes SSO requests there.
      // Pinned to 1.6: SCIM 1.7 needs interactive transactions, which the Convex adapter does not
      // support, and answers every SCIM request with 501.
      scim({
        // The token is bearer-only, so store only its SHA-256 hash at rest.
        storeSCIMToken: "hashed",
        // Org-scoped tokens only; personal tokens could provision outside an organization.
        canGenerateToken: ({ organizationId }) => Boolean(organizationId),
        // SCIM may attach to an existing Relic account only when it is already an org
        // member or its email domain is verified by an org SSO provider.
        linkExistingUsers: {
          shouldLinkUser: async ({ email, provider }) => {
            if (!provider.organizationId || !canRun(ctx)) return false;
            return await ctx.runQuery(internal.organization._canLinkScimUser, {
              organizationId: provider.organizationId,
              email,
            });
          },
        },
      }),
      lastLoginMethod(),
    ],
  }) satisfies BetterAuthOptions;

export const createAuth = (ctx: GenericCtx<DataModel>) => betterAuth(createAuthOptions(ctx));
