import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { canManageProject, getProjectRole } from "./lib/access";
import { betterAuthAdapter, type BetterAuthWhere } from "./lib/betterAuthStore";
import {
  findUser,
  listActiveOrganizationProjects,
  listActiveSharesByProject,
  listActiveSharesByUser,
} from "./lib/data";
import { findSuccessorShare, revokeUserProjectAccess } from "./lib/deprovisioning";
import { parseProviderDomains, verifyDomainOwnership } from "./lib/domainVerification";
import { createError, ErrorCode, permissionError } from "./lib/errors";
import { createLogger } from "./lib/logger";
import { protectedAction, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import {
  findOrganizationPlan,
  getOrganizationPlanState,
  isOrganizationAdmin as isOrgAdmin,
} from "./lib/organizations";
import { checkRateLimit } from "./lib/rateLimit";
import { getSiteUrl } from "./lib/site";
import {
  EmailKind,
  ErrorSeverity,
  type ProtectedActionCtx,
  type ProtectedQueryCtx,
} from "./lib/types";

const log = createLogger("organization");

type AdapterRow = Record<string, unknown>;

interface OrganizationRow extends AdapterRow {
  _id: string;
  name: string;
  slug: string;
}

interface MemberRow extends AdapterRow {
  _id: string;
  organizationId: string;
  userId: string;
  role: string;
  createdAt: number;
}

interface UserRow extends AdapterRow {
  _id: string;
  email: string;
  name: string;
  banned?: boolean | null;
}

interface SsoProviderRow extends AdapterRow {
  _id: string;
  issuer: string;
  oidcConfig?: string | null;
  samlConfig?: string | null;
  userId?: string | null;
  providerId: string;
  organizationId?: string | null;
  domain: string;
  domainVerified?: boolean | null;
}

interface ScimProviderRow extends AdapterRow {
  _id: string;
  providerId: string;
  scimToken: string;
  organizationId?: string | null;
}

type QueryRunner =
  | Pick<QueryCtx, "runQuery">
  | Pick<MutationCtx, "runQuery">
  | Pick<ActionCtx, "runQuery">;

async function findMany(
  ctx: QueryRunner,
  model: string,
  where?: BetterAuthWhere[],
): Promise<AdapterRow[]> {
  const result = await ctx.runQuery(betterAuthAdapter.findMany, {
    model,
    where,
    paginationOpts: { numItems: 200, cursor: null },
  });
  return result.page;
}

async function findOne(
  ctx: QueryRunner,
  model: string,
  where: BetterAuthWhere[],
): Promise<AdapterRow | null> {
  return await ctx.runQuery(betterAuthAdapter.findOne, { model, where });
}

/** Matches Better Auth's own lookup: the newest verification row wins. */
async function findLatestVerification(
  ctx: QueryRunner,
  identifier: string,
): Promise<AdapterRow | null> {
  const result = await ctx.runQuery(betterAuthAdapter.findMany, {
    model: "verification",
    where: [{ field: "identifier", value: identifier }],
    sortBy: { field: "createdAt", direction: "desc" },
    paginationOpts: { numItems: 1, cursor: null },
  });
  return result.page[0] ?? null;
}

function parseJsonObject(value: string | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseRoles(role: string): string[] {
  return role
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function maskClientId(clientId: unknown): string {
  if (typeof clientId !== "string") return "****";
  return clientId.length <= 4 ? "****" : `****${clientId.slice(-4)}`;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

interface SanitizedSsoProvider {
  providerId: string;
  type: "oidc" | "saml";
  issuer: string;
  domain: string;
  domainVerified: boolean;
  organizationId: string | null;
  redirectUri: string;
  samlAcsUrl: string;
  spMetadataUrl: string;
  oidcConfig?: {
    discoveryEndpoint?: string;
    clientIdLastFour: string;
    pkce: boolean;
    authorizationEndpoint?: string;
    tokenEndpoint?: string;
    userInfoEndpoint?: string;
    jwksEndpoint?: string;
    scopes?: string[];
    tokenEndpointAuthentication?: string;
  };
  samlConfig?: {
    entryPoint?: string;
    callbackUrl?: string;
    idpInitiatedCallbackUrl?: string;
    audience?: string;
    wantAssertionsSigned?: boolean;
    authnRequestsSigned?: boolean;
    identifierFormat?: string;
    signatureAlgorithm?: string;
    digestAlgorithm?: string;
    idpEntityId?: string;
    hasIdpMetadata: boolean;
  };
  domainVerification: { identifier: string; token: string | null } | null;
}

function sanitizeSsoProvider(
  provider: SsoProviderRow,
  baseUrl: string,
  verificationToken: string | null,
): SanitizedSsoProvider {
  const oidc = parseJsonObject(provider.oidcConfig);
  const saml = parseJsonObject(provider.samlConfig);
  const type = saml ? "saml" : "oidc";
  const idpMetadata = (
    saml?.idpMetadata && typeof saml.idpMetadata === "object" ? saml.idpMetadata : {}
  ) as Record<string, unknown>;
  const samlConfig = saml
    ? {
        entryPoint: optionalString(saml.entryPoint),
        callbackUrl: optionalString(saml.callbackUrl),
        idpInitiatedCallbackUrl: optionalString(saml.idpInitiatedCallbackUrl),
        audience: optionalString(saml.audience),
        wantAssertionsSigned: optionalBoolean(saml.wantAssertionsSigned),
        authnRequestsSigned: optionalBoolean(saml.authnRequestsSigned),
        identifierFormat: optionalString(saml.identifierFormat),
        signatureAlgorithm: optionalString(saml.signatureAlgorithm),
        digestAlgorithm: optionalString(saml.digestAlgorithm),
        idpEntityId: optionalString(idpMetadata.entityID),
        hasIdpMetadata: Boolean(optionalString(idpMetadata.metadata)),
      }
    : undefined;

  return {
    providerId: provider.providerId,
    type,
    issuer: provider.issuer,
    domain: provider.domain,
    domainVerified: Boolean(provider.domainVerified),
    organizationId: provider.organizationId ?? null,
    redirectUri: `${baseUrl}/api/auth/sso/callback/${encodeURIComponent(provider.providerId)}`,
    samlAcsUrl: `${baseUrl}/api/auth/sso/saml2/sp/acs/${encodeURIComponent(provider.providerId)}`,
    spMetadataUrl: `${baseUrl}/api/auth/sso/saml2/sp/metadata?providerId=${encodeURIComponent(provider.providerId)}`,
    oidcConfig: oidc
      ? {
          discoveryEndpoint: optionalString(oidc.discoveryEndpoint),
          clientIdLastFour: maskClientId(oidc.clientId),
          pkce: Boolean(oidc.pkce),
          authorizationEndpoint: optionalString(oidc.authorizationEndpoint),
          tokenEndpoint: optionalString(oidc.tokenEndpoint),
          userInfoEndpoint: optionalString(oidc.userInfoEndpoint),
          jwksEndpoint: optionalString(oidc.jwksEndpoint),
          scopes: Array.isArray(oidc.scopes)
            ? oidc.scopes.filter((scope): scope is string => typeof scope === "string")
            : undefined,
          tokenEndpointAuthentication: optionalString(oidc.tokenEndpointAuthentication),
        }
      : undefined,
    samlConfig,
    domainVerification: provider.domainVerified
      ? null
      : {
          identifier: `_better-auth-token-${provider.providerId}`,
          token: verificationToken,
        },
  };
}

/**
 * Returns everything the organization settings page needs: the caller's organizations,
 * the selected organization's members, and sanitized SSO/SCIM configuration. Client
 * secrets and SCIM tokens never leave the server.
 */
export const getOrganizationSettings = protectedQuery({
  args: { organizationId: v.optional(v.string()) },
  handler: async (ctx: ProtectedQueryCtx, args) => {
    const baseUrl = getSiteUrl();
    const memberships = (await findMany(ctx, "member", [
      { field: "userId", value: ctx.userId },
    ])) as MemberRow[];

    const organizations: Array<{
      id: string;
      name: string;
      slug: string;
      role: string;
      isAdmin: boolean;
      canAddProjects: boolean;
    }> = [];

    for (const membership of memberships) {
      const organization = (await findOne(ctx, "organization", [
        { field: "_id", value: membership.organizationId },
      ])) as OrganizationRow | null;
      if (!organization) continue;
      organizations.push({
        id: organization._id,
        name: organization.name,
        slug: organization.slug,
        role: membership.role,
        isAdmin: isOrgAdmin(membership.role),
        canAddProjects: !(await getOrganizationPlanState(ctx, organization._id)).isRestricted,
      });
    }

    organizations.sort((a, b) => a.name.localeCompare(b.name));

    const selectedMembership =
      (args.organizationId
        ? organizations.find((organization) => organization.id === args.organizationId)
        : undefined) ??
      organizations.find((organization) => organization.isAdmin) ??
      organizations[0];

    if (!selectedMembership) {
      return {
        baseUrl,
        scimBaseUrl: `${baseUrl}/api/auth/scim/v2`,
        organizations,
        selected: null,
      };
    }

    const selectedOrganization = (await findOne(ctx, "organization", [
      { field: "_id", value: selectedMembership.id },
    ])) as OrganizationRow | null;
    if (!selectedOrganization) {
      return {
        baseUrl,
        scimBaseUrl: `${baseUrl}/api/auth/scim/v2`,
        organizations,
        selected: null,
      };
    }

    const memberRows = (await findMany(ctx, "member", [
      { field: "organizationId", value: selectedMembership.id },
    ])) as MemberRow[];
    const members = await Promise.all(
      memberRows.map(async (member) => {
        const user = (await findOne(ctx, "user", [
          { field: "_id", value: member.userId },
        ])) as UserRow | null;
        return {
          id: member._id,
          userId: member.userId,
          email: user?.email ?? "Unknown",
          name: user?.name ?? "Unknown",
          role: member.role,
          banned: Boolean(user?.banned),
        };
      }),
    );
    members.sort((a, b) => {
      const ownerDiff =
        Number(!parseRoles(b.role).includes("owner")) -
        Number(!parseRoles(a.role).includes("owner"));
      return ownerDiff || a.email.localeCompare(b.email);
    });

    let invitations: Array<{ id: string; email: string; role: string; expiresAt: number }> = [];
    let ssoProviders: SanitizedSsoProvider[] = [];
    let scimConnections: Array<{ id: string; providerId: string }> = [];

    if (selectedMembership.isAdmin) {
      const now = Date.now();
      invitations = (
        await findMany(ctx, "invitation", [
          { field: "organizationId", value: selectedMembership.id },
          { field: "status", value: "pending" },
        ])
      )
        .map((row) => ({
          id: String(row._id),
          email: String(row.email),
          role: String(row.role ?? "member"),
          expiresAt: Number(row.expiresAt),
        }))
        .filter((invitation) => invitation.expiresAt > now)
        .sort((a, b) => a.email.localeCompare(b.email));

      const providerRows = (await findMany(ctx, "ssoProvider", [
        { field: "organizationId", value: selectedMembership.id },
      ])) as SsoProviderRow[];
      ssoProviders = await Promise.all(
        providerRows.map(async (provider) => {
          let verificationToken: string | null = null;
          if (!provider.domainVerified) {
            const verification = await findLatestVerification(
              ctx,
              `_better-auth-token-${provider.providerId}`,
            );
            const expiresAt = verification?.expiresAt;
            if (
              verification &&
              typeof verification.value === "string" &&
              (typeof expiresAt !== "number" || expiresAt > Date.now())
            ) {
              verificationToken = verification.value;
            }
          }
          return sanitizeSsoProvider(provider, baseUrl, verificationToken);
        }),
      );
      ssoProviders.sort((a, b) => String(a.providerId).localeCompare(String(b.providerId)));

      const scimRows = (await findMany(ctx, "scimProvider", [
        { field: "organizationId", value: selectedMembership.id },
      ])) as ScimProviderRow[];
      scimConnections = scimRows
        .map((row) => ({ id: row._id, providerId: row.providerId }))
        .sort((a, b) => a.providerId.localeCompare(b.providerId));
    }

    return {
      baseUrl,
      scimBaseUrl: `${baseUrl}/api/auth/scim/v2`,
      organizations,
      selected: {
        organization: {
          id: selectedOrganization._id,
          name: selectedOrganization.name,
          slug: selectedOrganization.slug,
        },
        role: selectedMembership.role,
        isAdmin: selectedMembership.isAdmin,
        members,
        invitations,
        ssoProviders,
        scimConnections,
      },
    };
  },
});

export const listPendingKeyRotations = protectedQuery({
  args: {},
  handler: async (ctx: ProtectedQueryCtx) => {
    const rows = await ctx.db
      .query("pendingKeyRotation")
      .withIndex("by_owner", (q) => q.eq("ownerId", ctx.userId))
      .collect();
    // An organization's admins can finish a rotation too, so it doesn't wait for one person.
    for (const share of await listActiveSharesByUser(ctx, ctx.userId)) {
      const project = await ctx.db.get(share.projectId);
      if (project?.organizationId === undefined) continue;
      if (!canManageProject(await getProjectRole(ctx, project, ctx.userId))) continue;
      rows.push(
        ...(await ctx.db
          .query("pendingKeyRotation")
          .withIndex("by_project", (q) => q.eq("projectId", project._id))
          .collect()),
      );
    }
    const rotations = await Promise.all(
      rows.map(async (row) => {
        const project = await ctx.db.get(row.projectId);
        return {
          id: row._id,
          projectId: row.projectId,
          projectName: project?.name ?? "Deleted project",
          revokedUserId: row.revokedUserId,
          revokedUserEmail: row.revokedUserEmail ?? null,
          reason: row.reason,
          requestedAt: row.requestedAt,
        };
      }),
    );
    rotations.sort((a, b) => b.requestedAt - a.requestedAt);
    return { rotations };
  },
});

/**
 * Allows SCIM to attach a token to an existing Relic user when that user is already
 * a member of the organization or their email domain is proven by a verified org SSO
 * provider. A bare email match is never enough.
 */
export const _canLinkScimUser = internalQuery({
  args: { organizationId: v.string(), email: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const existingUser = await findOne(ctx, "user", [{ field: "email", value: email }]);
    if (existingUser) {
      const membership = await findOne(ctx, "member", [
        { field: "organizationId", value: args.organizationId },
        { field: "userId", value: String(existingUser._id) },
      ]);
      if (membership) return true;
    }

    const domain = email.split("@")[1];
    if (!domain) return false;

    const providers = (await findMany(ctx, "ssoProvider", [
      { field: "organizationId", value: args.organizationId },
    ])) as SsoProviderRow[];
    return providers.some((provider) => {
      if (!provider.domainVerified) return false;
      return parseProviderDomains(provider.domain).some(
        (providerDomain) => domain === providerDomain || domain.endsWith(`.${providerDomain}`),
      );
    });
  },
});

/**
 * Projects that would be left without anyone who can open them if this member went. Only someone
 * who already holds a project's key can take it over.
 */
export const _listProjectsOnlyMemberHolds = internalQuery({
  args: {
    organizationId: v.string(),
    member: v.union(v.object({ userId: v.string() }), v.object({ memberIdOrEmail: v.string() })),
  },
  returns: v.array(v.string()),
  handler: async (ctx, { organizationId, member }) => {
    let userId: string | null;
    if ("userId" in member) {
      userId = member.userId;
    } else if (member.memberIdOrEmail.includes("@")) {
      const user = await findOne(ctx, "user", [
        { field: "email", value: member.memberIdOrEmail.toLowerCase() },
      ]);
      userId = user ? String(user._id) : null;
    } else {
      const row = await findOne(ctx, "member", [{ field: "_id", value: member.memberIdOrEmail }]);
      userId = row ? String(row.userId) : null;
    }
    if (!userId) return [];

    const names: string[] = [];
    for (const project of await listActiveOrganizationProjects(ctx, organizationId)) {
      if (project.ownerId !== userId) continue;
      if (!(await findSuccessorShare(ctx, project))) names.push(project.name);
    }
    return names;
  },
});

export const _countActiveProjects = internalQuery({
  args: { organizationId: v.string() },
  returns: v.number(),
  handler: async (ctx, { organizationId }) =>
    (await listActiveOrganizationProjects(ctx, organizationId)).length,
});

/** Archived projects outlive a deleted organization as their owners' personal projects. */
export const _releaseArchivedProjects = internalMutation({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    const projects = await ctx.db
      .query("project")
      .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
      .collect();
    const now = Date.now();
    for (const project of projects) {
      for (const share of await listActiveSharesByProject(ctx, project._id)) {
        await ctx.db.patch(share._id, { revokedAt: now, updatedAt: now });
      }
      await ctx.db.patch(project._id, {
        organizationId: undefined,
        organizationAccess: undefined,
        shareUsageCount: 0,
        updatedAt: now,
      });
    }
    const plan = await findOrganizationPlan(ctx, organizationId);
    if (plan?.isSubscribed) {
      await ctx.scheduler.runAfter(0, internal.organizationBilling._cancelTeam, { organizationId });
    }
    if (plan) await ctx.db.delete(plan._id);
    return null;
  },
});

/** Throws before an invitation is created or resent when this person sent too many. */
export const _checkInvitationRateLimit = internalMutation({
  args: { inviterId: v.string() },
  returns: v.null(),
  handler: async (ctx, { inviterId }) => {
    await checkRateLimit(ctx, "organizationInvite", inviterId);
    return null;
  },
});

/** Better Auth runs its invitation hook in the request; this moves the email out of it. */
export const _queueInvitationEmail = internalMutation({
  args: {
    inviterId: v.string(),
    to: v.string(),
    inviterName: v.string(),
    organizationName: v.string(),
    invitationId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.scheduler.runAfter(0, internal.emails._send, {
      userId: args.inviterId,
      to: args.to,
      data: {
        kind: EmailKind.OrganizationInvitation,
        inviterName: args.inviterName,
        organizationName: args.organizationName,
        invitationId: args.invitationId,
      },
    });
    return null;
  },
});

export const _notifyInvitationAccepted = internalMutation({
  args: {
    inviterId: v.string(),
    memberName: v.string(),
    memberEmail: v.string(),
    organizationId: v.string(),
    organizationName: v.string(),
    role: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { inviterId, ...data }) => {
    await queueEmail(ctx, await findUser(ctx, inviterId), {
      kind: EmailKind.InvitationAccepted,
      ...data,
    });
    return null;
  },
});

export const _handleMemberRemoved = internalMutation({
  args: {
    userId: v.string(),
    organizationId: v.string(),
    /** Empty when the person left on their own, who needs no email about it. */
    organizationName: v.string(),
    email: v.optional(v.string()),
  },
  returns: v.object({
    revokedShares: v.number(),
    pendingRotations: v.number(),
    revokedApiKeys: v.number(),
  }),
  handler: async (ctx, args) => {
    log.info("Organization member removed; revoking project access", {
      userId: args.userId,
      organizationId: args.organizationId,
      organizationName: args.organizationName,
    });
    if (args.organizationName) {
      await queueEmail(ctx, await findUser(ctx, args.userId), {
        kind: EmailKind.AccessRemoved,
        organizationName: args.organizationName,
      });
    }
    return await revokeUserProjectAccess(ctx, {
      userId: args.userId,
      email: args.email,
      reason: "deprovisioned",
      requestedBy: "system:organization",
      organizationId: args.organizationId,
    });
  },
});

export const _handleUserDeactivated = internalMutation({
  args: { userId: v.string(), email: v.optional(v.string()) },
  returns: v.object({
    revokedShares: v.number(),
    pendingRotations: v.number(),
    revokedApiKeys: v.number(),
  }),
  handler: async (ctx, args) => {
    log.info("User deactivated via SCIM; revoking project access", { userId: args.userId });
    return await revokeUserProjectAccess(ctx, {
      userId: args.userId,
      email: args.email,
      reason: "deactivated",
      requestedBy: "system:scim",
    });
  },
});

/**
 * Verifies ownership of an SSO provider's email domain by checking the DNS TXT record
 * the Better Auth SSO plugin expects. Uses DNS-over-HTTPS because the Convex runtime
 * has no `node:dns`.
 */
export const verifySsoDomain = protectedAction({
  args: { providerId: v.string() },
  handler: async (ctx: ProtectedActionCtx, args): Promise<{ verified: boolean }> => {
    await checkRateLimit(ctx, "write");

    const provider = (await ctx.runQuery(betterAuthAdapter.findOne, {
      model: "ssoProvider",
      where: [{ field: "providerId", value: args.providerId }],
    })) as SsoProviderRow | null;
    if (!provider) {
      createError({
        code: ErrorCode.REQUEST_NOT_FOUND,
        message: "SSO provider not found",
        severity: ErrorSeverity.Medium,
      });
    }
    if (!provider.organizationId) {
      permissionError("verify a domain for this provider");
    }
    const membership = (await ctx.runQuery(betterAuthAdapter.findOne, {
      model: "member",
      where: [
        { field: "organizationId", value: provider.organizationId },
        { field: "userId", value: ctx.userId },
      ],
    })) as MemberRow | null;
    if (!membership || !isOrgAdmin(membership.role)) {
      permissionError("verify a domain for this organization");
    }
    if (provider.domainVerified) return { verified: true };

    const identifier = `_better-auth-token-${provider.providerId}`;
    const verification = await findLatestVerification(ctx, identifier);
    const token = typeof verification?.value === "string" ? verification.value : null;
    const expiresAt = typeof verification?.expiresAt === "number" ? verification.expiresAt : 0;
    if (!token || expiresAt <= Date.now()) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "No active domain verification token. Request a new one and try again.",
        severity: ErrorSeverity.Medium,
      });
    }

    const domains = parseProviderDomains(provider.domain);
    if (domains.length === 0) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "This SSO provider has no email domain to verify",
        severity: ErrorSeverity.Medium,
      });
    }

    let result: { verified: boolean; missing: string[] };
    try {
      result = await verifyDomainOwnership(domains, identifier, token);
    } catch (error) {
      log.warn("SSO domain DNS lookup failed", {
        providerId: provider.providerId,
        error: String(error),
      });
      createError({
        code: ErrorCode.EXTERNAL_SERVICE_ERROR,
        message: "Could not look up DNS records. Check the TXT record and try again.",
        severity: ErrorSeverity.Medium,
      });
    }
    if (!result.verified) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: `No matching TXT record found for ${result.missing.join(", ")}. Add ${identifier}=${token} and try again.`,
        severity: ErrorSeverity.Medium,
      });
    }

    await ctx.runMutation(betterAuthAdapter.updateOne, {
      input: {
        model: "ssoProvider",
        where: [{ field: "providerId", value: provider.providerId }],
        update: { domainVerified: true },
      },
    });

    log.info("SSO provider domain verified", {
      providerId: provider.providerId,
      organizationId: provider.organizationId,
    });
    return { verified: true };
  },
});
