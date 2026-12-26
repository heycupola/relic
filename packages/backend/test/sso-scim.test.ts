import type { GenericCtx } from "@convex-dev/better-auth";
import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  decryptSecret,
  encryptSecret,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { DataModel, Id } from "../convex/_generated/dataModel";
import authSchema from "../convex/betterAuth/schema";
import { betterAuthAdapter } from "../convex/lib/betterAuthStore";
import { ErrorCode } from "../convex/lib/errors";
import { createAuthOptions } from "../convex/auth";
import { getSiteUrl } from "../convex/lib/site";
import { ssoPlugin } from "../convex/ssoNode";
import schema from "../convex/schema";
import { betterAuthModules, expectConvexError, modules } from "./setup";

const PASSWORD = "sso-scim-test-master-password";

function createTestAuth(ctx: GenericCtx<DataModel>) {
  const options = createAuthOptions(ctx);
  return betterAuth({
    ...options,
    plugins: [...(options.plugins ?? []), ssoPlugin(), testUtils()],
  });
}
type TestAuth = ReturnType<typeof createTestAuth>;
type AuthContext = Awaited<TestAuth["$context"]>;

interface TestAccount {
  id: string;
  email: string;
  asUser: ReturnType<TestConvex<typeof schema>["withIdentity"]>;
}

let t: TestConvex<typeof schema>;
let userKeys: {
  publicKey: string;
  encryptedPrivateKey: string;
  salt: string;
  privateKey: CryptoKey;
};

function withAuth<T>(fn: (auth: TestAuth, context: AuthContext) => Promise<T>) {
  return t.run(async (ctx) => {
    const auth = createTestAuth(ctx);
    return await fn(auth, await auth.$context);
  });
}

async function createAccount(
  email: string,
  options: { withKeys?: boolean; hasPro?: boolean } = {},
): Promise<TestAccount> {
  const now = Date.now();
  const name = email.split("@")[0] ?? email;
  const doc = await t.run((ctx) =>
    ctx.runMutation(betterAuthAdapter.create, {
      input: {
        model: "user",
        data: {
          email,
          name,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          hasPro: options.hasPro ?? true,
          ...(options.withKeys === false
            ? {}
            : {
                publicKey: userKeys.publicKey,
                encryptedPrivateKey: userKeys.encryptedPrivateKey,
                salt: userKeys.salt,
                keysUpdatedAt: now,
              }),
        },
      },
    }),
  );
  const id = String(doc._id);
  return {
    id,
    email,
    asUser: t.withIdentity({ subject: id, email, name }),
  };
}

async function sessionCookie(userId: string): Promise<string> {
  return await withAuth(async (_auth, context) => {
    const { headers } = await context.test.login({ userId });
    const cookie = headers.get("cookie");
    if (!cookie) throw new Error("No session cookie returned");
    return cookie;
  });
}

async function createOrganization(owner: TestAccount, name = "Acme", slug = "acme") {
  const cookie = await sessionCookie(owner.id);
  return await withAuth(async (auth) => {
    return await auth.api.createOrganization({
      headers: new Headers({ cookie }),
      body: { name, slug },
    });
  });
}

async function addOrganizationMember(organizationId: string, userId: string, role = "member") {
  return await withAuth(async (auth) => {
    await auth.api.addMember({ body: { organizationId, userId, role } });
  });
}

async function registerOidcProvider(args: {
  owner: TestAccount;
  organizationId: string;
  providerId?: string;
  domain?: string;
}) {
  const cookie = await sessionCookie(args.owner.id);
  const providerId = args.providerId ?? "okta";
  const domain = args.domain ?? "acme.test";
  return await withAuth(async (auth) => {
    return await auth.api.registerSSOProvider({
      headers: new Headers({ cookie }),
      body: {
        providerId,
        issuer: "https://idp.acme.test",
        domain,
        organizationId: args.organizationId,
        oidcConfig: {
          clientId: "client-id-1234",
          clientSecret: "super-secret-client-secret",
          pkce: true,
          skipDiscovery: true,
          discoveryEndpoint: "https://idp.acme.test/.well-known/openid-configuration",
          authorizationEndpoint: "https://idp.acme.test/authorize",
          tokenEndpoint: "https://idp.acme.test/token",
          jwksEndpoint: "https://idp.acme.test/jwks",
        },
      },
    });
  });
}

async function generateScimToken(organizationId: string, admin: TestAccount, providerId = "okta") {
  const cookie = await sessionCookie(admin.id);
  return await withAuth(async (auth) => {
    const result = await auth.api.generateSCIMToken({
      headers: new Headers({ cookie }),
      body: { providerId, organizationId },
    });
    return result.scimToken;
  });
}

/** Sends the request through the deployed HTTP routes, as an identity provider does. */
async function scimRequest(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const response = await t.fetch(`/api/auth${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/scim+json",
      Accept: "application/scim+json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function shareProjectWith(owner: TestAccount, collaborator: TestAccount) {
  const { encryptedProjectKey } = await createProjectKey(userKeys.publicKey);
  const result = await owner.asUser.action(api.project.createProject, {
    encryptedProjectKey,
    name: `project-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    confirmPayment: true,
  });
  if (result.status !== "success") {
    throw new Error(`Project creation failed: ${result.message ?? "Unknown error"}`);
  }
  const projectId = result.projectId as Id<"project">;
  const projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, userKeys.privateKey);
  const encryptedForCollaborator = await wrapAESKeyWithRSA(
    projectKey,
    await importPublicKey(userKeys.publicKey),
  );
  const share = await owner.asUser.action(api.projectShare.shareProject, {
    projectId,
    userEmail: collaborator.email,
    encryptedProjectKey: encryptedForCollaborator,
    confirmPayment: true,
  });
  if (!share.success) {
    throw new Error(`Share failed: ${share.message ?? "Unknown error"}`);
  }

  const { id: environmentId } = await owner.asUser.mutation(api.environment.createEnvironment, {
    projectId,
    name: "production",
  });
  const secretValue = "postgres://user:pass@db.internal/app";
  const { id: secretId } = await owner.asUser.mutation(api.secret.createSecret, {
    environmentId,
    folderId: undefined,
    key: "DATABASE_URL",
    encryptedValue: await encryptSecret(projectKey, secretValue),
    valueType: "string",
  });

  return {
    projectId,
    projectKey,
    environmentId,
    secretId,
    secretValue,
    shareId: share.shareId as Id<"projectShare">,
  };
}

async function createSharedProject(owner: TestAccount, collaborators: TestAccount[]) {
  const { encryptedProjectKey } = await createProjectKey(userKeys.publicKey);
  const result = await owner.asUser.action(api.project.createProject, {
    encryptedProjectKey,
    name: `project-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    confirmPayment: true,
  });
  if (result.status !== "success") {
    throw new Error(`Project creation failed: ${result.message ?? "Unknown error"}`);
  }
  const projectId = result.projectId as Id<"project">;
  const projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, userKeys.privateKey);
  const encryptedForCollaborator = await wrapAESKeyWithRSA(
    projectKey,
    await importPublicKey(userKeys.publicKey),
  );
  for (const collaborator of collaborators) {
    // The two aren't always in one organization.
    await collaborator.asUser.mutation(api.user.allowKeyLookup, { email: owner.email });
    const share = await owner.asUser.action(api.projectShare.shareProject, {
      projectId,
      userEmail: collaborator.email,
      encryptedProjectKey: encryptedForCollaborator,
      confirmPayment: true,
    });
    if (!share.success) {
      throw new Error(`Share failed: ${share.message ?? "Unknown error"}`);
    }
  }
  const { id: environmentId } = await owner.asUser.mutation(api.environment.createEnvironment, {
    projectId,
    name: "production",
  });
  const secretValue = "postgres://user:pass@db.internal/app";
  const { id: secretId } = await owner.asUser.mutation(api.secret.createSecret, {
    environmentId,
    folderId: undefined,
    key: "DATABASE_URL",
    encryptedValue: await encryptSecret(projectKey, secretValue),
    valueType: "string",
  });
  return { projectId, projectKey, environmentId, secretId, secretValue };
}

async function setUserKeys(userId: string) {
  await t.run((ctx) =>
    ctx.runMutation(betterAuthAdapter.updateOne, {
      input: {
        model: "user",
        where: [{ field: "_id", value: userId }],
        update: {
          hasPro: true,
          publicKey: userKeys.publicKey,
          encryptedPrivateKey: userKeys.encryptedPrivateKey,
          salt: userKeys.salt,
          keysUpdatedAt: Date.now(),
        },
      },
    }),
  );
}

function scimUserBody(email: string) {
  const [givenName = "Scim", familyName = "User"] = email.split("@")[0]?.split(".") ?? [];
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    userName: email,
    name: { givenName, familyName },
    emails: [{ value: email, primary: true }],
    active: true,
  };
}

beforeAll(async () => {
  const keys = await createUserKeys(PASSWORD);
  const privateKey = await decryptPrivateKeyWithPassword(
    keys.encryptedPrivateKey,
    PASSWORD,
    keys.salt,
  );
  userKeys = { ...keys, privateKey };
});

beforeEach(() => {
  t = convexTest(schema, modules);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function setupComponent() {
  t.registerComponent("betterAuth", authSchema, betterAuthModules);
}

describe("organization SSO", () => {
  test("configuring SSO or SCIM requires active Pro", async () => {
    await setupComponent();
    const owner = await createAccount("free-owner@acme.test", { hasPro: false });
    const org = await createOrganization(owner, "Free Co", "free-co");
    const organizationId = String(org.id);

    await expect(registerOidcProvider({ owner, organizationId })).rejects.toMatchObject({
      body: { code: "PRO_PLAN_REQUIRED" },
    });
    await expect(generateScimToken(organizationId, owner, "free-scim")).rejects.toMatchObject({
      body: { code: "PRO_PLAN_REQUIRED" },
    });
  });

  test("registers OIDC and SAML providers, hides secrets, verifies DNS, and enables SSO sign-in", async () => {
    await setupComponent();
    const owner = await createAccount("owner@acme.test");
    const admin = await createAccount("admin@acme.test");
    const member = await createAccount("member@acme.test");

    const org = await createOrganization(owner, "Acme", "acme");
    const organizationId = String(org.id);
    await addOrganizationMember(organizationId, admin.id, "admin");
    await addOrganizationMember(organizationId, member.id, "member");

    const registered = await registerOidcProvider({ owner, organizationId });
    expect(registered.providerId).toBe("okta");
    expect(registered.domainVerified).toBe(false);
    expect(typeof registered.domainVerificationToken).toBe("string");
    expect(registered.redirectURI).toBe(`${getSiteUrl()}/api/auth/sso/callback/okta`);

    // A non-admin member cannot register providers for the organization.
    const memberCookie = await sessionCookie(member.id);
    await expect(
      withAuth(async (auth) =>
        auth.api.registerSSOProvider({
          headers: new Headers({ cookie: memberCookie }),
          body: {
            providerId: "member-provider",
            issuer: "https://idp.acme.test",
            domain: "acme.test",
            organizationId,
            oidcConfig: {
              clientId: "client",
              clientSecret: "secret",
              pkce: true,
              skipDiscovery: true,
              discoveryEndpoint: "https://idp.acme.test/.well-known/openid-configuration",
              authorizationEndpoint: "https://idp.acme.test/authorize",
              tokenEndpoint: "https://idp.acme.test/token",
              jwksEndpoint: "https://idp.acme.test/jwks",
            },
          },
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // SAML providers are stored with the SP callback and metadata URLs.
    const ownerCookie = await sessionCookie(owner.id);
    const samlProvider = await withAuth(async (auth) =>
      auth.api.registerSSOProvider({
        headers: new Headers({ cookie: ownerCookie }),
        body: {
          providerId: "entra",
          issuer: `${getSiteUrl()}/api/auth/sso/saml2/sp/metadata?providerId=entra`,
          domain: "acme.test",
          organizationId,
          samlConfig: {
            entryPoint: "https://login.microsoftonline.com/tenant/saml2",
            cert: "MIICdummycertificate",
            callbackUrl: `${getSiteUrl()}/api/auth/sso/saml2/sp/acs/entra`,
            spMetadata: {
              entityID: `${getSiteUrl()}/api/auth/sso/saml2/sp/metadata?providerId=entra`,
            },
            idpMetadata: { entityID: "https://sts.windows.net/tenant/" },
            mapping: { email: "email", name: "displayName" },
          },
        },
      }),
    );
    expect(samlProvider.providerId).toBe("entra");

    // The settings query sanitizes secrets and shows DNS instructions only to admins.
    const settings = await owner.asUser.query(api.organization.getOrganizationSettings, {
      organizationId,
    });
    expect(settings.selected?.organization).toMatchObject({ id: organizationId, name: "Acme" });
    expect(settings.selected?.isAdmin).toBe(true);
    expect(settings.selected?.members).toHaveLength(3);
    expect(settings.selected?.ssoProviders).toHaveLength(2);
    const serialized = JSON.stringify(settings);
    expect(serialized).not.toContain("super-secret-client-secret");
    expect(serialized).not.toContain("clientSecret");
    const oktaSettings = settings.selected?.ssoProviders.find(
      (provider) => provider.providerId === "okta",
    ) as Record<string, unknown>;
    expect(oktaSettings.type).toBe("oidc");
    expect(oktaSettings.domainVerified).toBe(false);
    expect(oktaSettings.domainVerification).toMatchObject({
      identifier: "_better-auth-token-okta",
      token: registered.domainVerificationToken,
    });
    const entraSettings = settings.selected?.ssoProviders.find(
      (provider) => provider.providerId === "entra",
    ) as Record<string, unknown>;
    expect(entraSettings.type).toBe("saml");
    expect(entraSettings.samlConfig).toMatchObject({
      idpEntityId: "https://sts.windows.net/tenant/",
      hasIdpMetadata: false,
    });
    expect(entraSettings.samlAcsUrl).toContain("/api/auth/sso/saml2/sp/acs/entra");
    expect(entraSettings.spMetadataUrl).toContain(
      "/api/auth/sso/saml2/sp/metadata?providerId=entra",
    );

    const memberSettings = await member.asUser.query(api.organization.getOrganizationSettings, {
      organizationId,
    });
    expect(memberSettings.selected?.isAdmin).toBe(false);
    expect(memberSettings.selected?.ssoProviders).toEqual([]);
    expect(memberSettings.selected?.scimConnections).toEqual([]);

    // Sign-in is blocked until the provider's email domain is verified.
    await expect(
      withAuth(async (auth) =>
        auth.api.signInSSO({
          body: { email: "someone@acme.test", callbackURL: "/dashboard" },
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 401 });

    const token = registered.domainVerificationToken as string;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        return new Response(
          JSON.stringify({
            Status: 0,
            Answer: [
              {
                type: 16,
                data: JSON.stringify(`_better-auth-token-okta=${token}`),
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const verified = await owner.asUser.action(api.organization.verifySsoDomain, {
      providerId: "okta",
    });
    expect(verified.verified).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("_better-auth-token-okta.acme.test"),
      expect.anything(),
    );

    // Non-admins cannot verify domains.
    await expectConvexError(
      () =>
        member.asUser.action(api.organization.verifySsoDomain, {
          providerId: "okta",
        }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );

    // Sign-in now resolves the provider and returns the IdP authorization URL.
    const userBefore = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "user",
        where: [{ field: "_id", value: owner.id }],
      }),
    );
    const signIn = await withAuth(async (auth) =>
      auth.api.signInSSO({
        body: { email: "someone@acme.test", callbackURL: "/dashboard" },
      }),
    );
    expect(signIn.redirect).toBe(true);
    expect(signIn.url).toContain("https://idp.acme.test/authorize");
    expect(signIn.url).toContain("client_id=client-id-1234");
    expect(signIn.url).toContain(encodeURIComponent(`${getSiteUrl()}/api/auth/sso/callback/okta`));

    // A SAML provider entered without metadata XML starts sign-in at its own URL.
    await t.run((ctx) =>
      ctx.runMutation(betterAuthAdapter.updateOne, {
        input: {
          model: "ssoProvider",
          where: [{ field: "providerId", value: "entra" }],
          update: { domainVerified: true },
        },
      }),
    );
    const samlSignIn = await withAuth(async (auth) =>
      auth.api.signInSSO({ body: { providerId: "entra", callbackURL: "/dashboard" } }),
    );
    expect(samlSignIn.url).toContain("https://login.microsoftonline.com/tenant/saml2?SAMLRequest=");

    // SSO only signs in; it never touches the user's encrypted private key.
    const userAfter = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "user",
        where: [{ field: "_id", value: owner.id }],
      }),
    );
    expect(userAfter?.publicKey).toBe(userBefore?.publicKey);
    expect(userAfter?.encryptedPrivateKey).toBe(userBefore?.encryptedPrivateKey);
    expect(userAfter?.salt).toBe(userBefore?.salt);
  });
});

describe("SCIM provisioning and deprovisioning", () => {
  test("provisions users without keys and deprovisioning revokes access, queues rotation, and completes it", async () => {
    await setupComponent();
    const owner = await createAccount("owner@acme.test");
    const collaborator = await createAccount("collaborator@acme.test");
    const org = await createOrganization(owner, "Acme", "acme");
    const organizationId = String(org.id);
    await addOrganizationMember(organizationId, collaborator.id, "member");

    // Only org admins can generate org-scoped SCIM tokens.
    const memberCookie = await sessionCookie(collaborator.id);
    await expect(
      withAuth(async (auth) =>
        auth.api.generateSCIMToken({
          headers: new Headers({ cookie: memberCookie }),
          body: { providerId: "okta", organizationId },
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    const ownerCookie = await sessionCookie(owner.id);
    await expect(
      withAuth(async (auth) =>
        auth.api.generateSCIMToken({
          headers: new Headers({ cookie: ownerCookie }),
          body: { providerId: "okta" },
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    const scimToken = await generateScimToken(organizationId, owner);

    // Provision a user through SCIM.
    const created = await scimRequest(scimToken, "POST", "/scim/v2/Users", {
      ...scimUserBody("scim.user@acme.test"),
      externalId: "00u1",
    });
    expect(created.status).toBe(201);
    const scimUserId = String(created.json?.id);
    expect(scimUserId).toBeTruthy();

    const scimUser = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "user",
        where: [{ field: "_id", value: scimUserId }],
      }),
    );
    expect(scimUser?.email).toBe("scim.user@acme.test");
    // SSO/SCIM never creates or replaces the user's master-password-protected keys.
    expect(scimUser?.publicKey).toBeUndefined();
    expect(scimUser?.encryptedPrivateKey).toBeUndefined();
    expect(scimUser?.salt).toBeUndefined();

    const membership = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "member",
        where: [
          { field: "organizationId", value: organizationId },
          { field: "userId", value: scimUserId },
        ],
      }),
    );
    expect(membership).toBeTruthy();
    // Give the provisioned user keys so they can be a collaborator, and an API key + session.
    await setUserKeys(scimUserId);
    const scimAccount: TestAccount = {
      id: scimUserId,
      email: "scim.user@acme.test",
      asUser: t.withIdentity({
        subject: scimUserId,
        email: "scim.user@acme.test",
        name: "Scim User",
      }),
    };
    await scimAccount.asUser.mutation(api.apiKey.createApiKey, {
      name: "scim-user-key",
      scopes: ["secrets.read"],
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    await sessionCookie(scimUserId);
    const project = await createSharedProject(owner, [scimAccount, collaborator]);

    const shareBefore = await t.run((ctx) =>
      ctx.db
        .query("projectShare")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(shareBefore.filter((share) => share.revokedAt === undefined)).toHaveLength(2);
    // Unrelated to the organization: a project owned by someone outside it, and two API keys.
    const friend = await createAccount("friend@elsewhere.test");
    const unrelated = await createSharedProject(friend, [scimAccount]);
    for (const [name, projectId] of [
      ["acme-project-key", project.projectId],
      ["friend-project-key", unrelated.projectId],
    ] as const) {
      await scimAccount.asUser.mutation(api.apiKey.createApiKey, {
        name,
        scopes: ["secrets.read"],
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        projectId,
      });
    }

    // Deprovisioning via SCIM DELETE removes the member, revokes the access that came from the
    // organization, and queues the same key rotation as removing a collaborator.
    const deleted = await scimRequest(scimToken, "DELETE", `/scim/v2/Users/${scimUserId}`);
    expect(deleted.status).toBe(204);
    const membershipAfter = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "member",
        where: [
          { field: "organizationId", value: organizationId },
          { field: "userId", value: scimUserId },
        ],
      }),
    );
    expect(membershipAfter).toBeNull();

    const sharesAfter = await t.run((ctx) =>
      ctx.db
        .query("projectShare")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    const revokedShare = sharesAfter.find((share) => share.userId === scimUserId);
    expect(revokedShare?.revokedAt).toBeDefined();
    const remainingShare = sharesAfter.find((share) => share.userId === collaborator.id);
    expect(remainingShare?.revokedAt).toBeUndefined();

    const projectAfter = await t.run((ctx) => ctx.db.get(project.projectId));
    expect(projectAfter?.shareUsageCount).toBe(1);

    const pending = await t.run((ctx) =>
      ctx.db
        .query("pendingKeyRotation")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      ownerId: owner.id,
      revokedUserId: scimUserId,
      revokedUserEmail: "scim.user@acme.test",
      reason: "deprovisioned",
    });

    const logs = await t.run((ctx) =>
      ctx.db
        .query("actionLog")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(
      logs.some(
        (entry) =>
          entry.action === "share.revoked" &&
          entry.metadata?.sharedUserId === scimUserId &&
          entry.metadata?.reason === "deprovisioned" &&
          entry.metadata?.keyRotated === false,
      ),
    ).toBe(true);

    const apiKeys = await t.run((ctx) =>
      ctx.db
        .query("apiKey")
        .withIndex("by_user", (q) => q.eq("userId", scimUserId))
        .collect(),
    );
    const revokedKeys = apiKeys.filter((key) => key.revokedAt !== undefined);
    expect(revokedKeys.map((key) => key.name)).toEqual(["acme-project-key"]);

    const unrelatedShares = await t.run((ctx) =>
      ctx.db
        .query("projectShare")
        .withIndex("by_project", (q) => q.eq("projectId", unrelated.projectId))
        .collect(),
    );
    expect(unrelatedShares.map((share) => share.revokedAt)).toEqual([undefined]);
    expect(
      (await friend.asUser.query(api.organization.listPendingKeyRotations, {})).rotations,
    ).toHaveLength(0);

    const sessions = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findMany, {
        model: "session",
        where: [{ field: "userId", value: scimUserId }],
        paginationOpts: { numItems: 50, cursor: null },
      }),
    );
    expect(sessions.page).toHaveLength(1);
    // The owner sees the queued rotation and completes it with device-side crypto.
    const rotations = await owner.asUser.query(api.organization.listPendingKeyRotations, {});
    expect(rotations.rotations).toHaveLength(1);
    expect(rotations.rotations[0]).toMatchObject({
      projectId: project.projectId,
      revokedUserId: scimUserId,
      reason: "deprovisioned",
    });
    const pendingRotationId = rotations.rotations[0]!.id;

    const currentProject = await t.run((ctx) => ctx.db.get(project.projectId));
    const currentProjectKey = await unwrapAESKeyWithRSA(
      currentProject!.encryptedProjectKey,
      userKeys.privateKey,
    );
    const remainingShares = await owner.asUser.query(
      api.projectShare.listActiveProjectSharesByProject,
      { projectId: project.projectId },
    );
    const liveSecrets = await t.run((ctx) =>
      ctx.db
        .query("secret")
        .withIndex("by_project_deleted", (q) =>
          q.eq("projectId", project.projectId).eq("isDeleted", false),
        )
        .collect(),
    );

    const { encryptedProjectKey: newEncryptedProjectKey, projectKey: newProjectKey } =
      await createProjectKey(userKeys.publicKey);
    const reEncryptedSecrets = await Promise.all(
      liveSecrets.map(async (secret) => ({
        secretId: secret._id,
        newEncryptedValue: await encryptSecret(
          newProjectKey,
          await decryptSecret(currentProjectKey, secret.encryptedValue),
        ),
      })),
    );
    const rewrappedShares = await Promise.all(
      remainingShares.shares.map(async (share) => ({
        shareId: share.id as Id<"projectShare">,
        newEncryptedProjectKey: await wrapAESKeyWithRSA(
          newProjectKey,
          await importPublicKey(share.userPublicKey!),
        ),
      })),
    );

    // Only the project owner may complete the rotation.
    await expectConvexError(
      () =>
        collaborator.asUser.action(api.projectShare.completePendingKeyRotation, {
          pendingRotationId,
          newEncryptedProjectKey,
          rewrappedShares,
          reEncryptedSecrets,
        }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    const completed = await owner.asUser.action(api.projectShare.completePendingKeyRotation, {
      pendingRotationId,
      newEncryptedProjectKey,
      rewrappedShares,
      reEncryptedSecrets,
    });
    expect(completed.success).toBe(true);
    const rotatedProject = await t.run((ctx) => ctx.db.get(project.projectId));
    expect(rotatedProject?.keyVersion).toBe(2);
    const rotatedSecrets = await t.run((ctx) =>
      ctx.db
        .query("secret")
        .withIndex("by_project_deleted", (q) =>
          q.eq("projectId", project.projectId).eq("isDeleted", false),
        )
        .collect(),
    );
    expect(rotatedSecrets).toHaveLength(1);
    expect(await decryptSecret(newProjectKey, rotatedSecrets[0]!.encryptedValue)).toBe(
      project.secretValue,
    );
    await expect(
      decryptSecret(currentProjectKey, rotatedSecrets[0]!.encryptedValue),
    ).rejects.toThrow();

    const rewrappedShare = await t.run((ctx) => ctx.db.get(remainingShare!._id));
    const unwrappedShareKey = await unwrapAESKeyWithRSA(
      rewrappedShare!.encryptedProjectKey,
      userKeys.privateKey,
    );
    expect(await decryptSecret(unwrappedShareKey, rotatedSecrets[0]!.encryptedValue)).toBe(
      project.secretValue,
    );

    const pendingAfter = await t.run((ctx) =>
      ctx.db
        .query("pendingKeyRotation")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(pendingAfter).toHaveLength(0);

    const keyRotations = await t.run((ctx) =>
      ctx.db
        .query("keyRotation")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(keyRotations).toHaveLength(1);
    expect(keyRotations[0]).toMatchObject({
      oldKeyVersion: 1,
      newKeyVersion: 2,
      reason: "deprovisioned",
      rotatedBy: owner.id,
      secretsReEncrypted: 1,
      sharesUpdated: 1,
    });
    const logsAfter = await t.run((ctx) =>
      ctx.db
        .query("actionLog")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(
      logsAfter.some(
        (entry) =>
          entry.action === "project.key_rotated" && entry.metadata?.reason === "deprovisioned",
      ),
    ).toBe(true);
    // Revoking the SCIM connection invalidates its token.
    await withAuth(async (auth) =>
      auth.api.deleteSCIMProviderConnection({
        headers: new Headers({ cookie: ownerCookie }),
        body: { providerId: "okta" },
      }),
    );
    const afterRevoke = await scimRequest(scimToken, "GET", "/scim/v2/Users");
    expect(afterRevoke.status).toBe(401);
  });

  test("SCIM active:false deactivation revokes project access and queues rotation", async () => {
    await setupComponent();
    const owner = await createAccount("owner@acme.test");
    const org = await createOrganization(owner, "Acme", "acme");
    const organizationId = String(org.id);
    const scimToken = await generateScimToken(organizationId, owner);

    const created = await scimRequest(scimToken, "POST", "/scim/v2/Users", {
      ...scimUserBody("deactivated@acme.test"),
      externalId: "00u2",
    });
    expect(created.status).toBe(201);
    const userId = String(created.json?.id);
    await setUserKeys(userId);
    const userAccount: TestAccount = {
      id: userId,
      email: "deactivated@acme.test",
      asUser: t.withIdentity({
        subject: userId,
        email: "deactivated@acme.test",
        name: "Deactivated User",
      }),
    };
    const project = await shareProjectWith(owner, userAccount);

    const patched = await scimRequest(scimToken, "PATCH", `/scim/v2/Users/${userId}`, {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
      Operations: [{ op: "replace", path: "active", value: false }],
    });
    expect(patched.status).toBe(204);

    const userRow = await t.run((ctx) =>
      ctx.runQuery(betterAuthAdapter.findOne, {
        model: "user",
        where: [{ field: "_id", value: userId }],
      }),
    );
    expect(userRow?.banned).toBe(true);

    const share = await t.run((ctx) =>
      ctx.db
        .query("projectShare")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(share[0]?.revokedAt).toBeDefined();

    const pending = await t.run((ctx) =>
      ctx.db
        .query("pendingKeyRotation")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(pending).toHaveLength(1);
    expect(pending[0]?.reason).toBe("deactivated");

    const logs = await t.run((ctx) =>
      ctx.db
        .query("actionLog")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(
      logs.some(
        (entry) => entry.action === "share.revoked" && entry.metadata?.reason === "deactivated",
      ),
    ).toBe(true);
  });

  test.each([
    {
      client: "Okta PUT",
      method: "PUT",
      body: (email: string, active: boolean) => ({ ...scimUserBody(email), active }),
    },
    {
      client: "Okta PATCH",
      method: "PATCH",
      body: (_email: string, active: boolean) => ({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "replace", value: { active } }],
      }),
    },
    {
      client: "Entra ID PATCH",
      method: "PATCH",
      body: (_email: string, active: boolean) => ({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "Replace", path: "active", value: active ? "True" : "False" }],
      }),
    },
    {
      client: "Entra ID PATCH without a path",
      method: "PATCH",
      body: (_email: string, active: boolean) => ({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "Replace", value: { active: active ? "True" : "False" } }],
      }),
    },
  ])("$client deactivates a user, ends their sessions, and can reactivate them", async (idp) => {
    await setupComponent();
    const owner = await createAccount("owner@acme.test");
    const org = await createOrganization(owner, "Acme", "acme");
    const scimToken = await generateScimToken(String(org.id), owner);
    const email = "leaver@acme.test";
    const created = await scimRequest(scimToken, "POST", "/scim/v2/Users", scimUserBody(email));
    const userId = String(created.json?.id);
    await sessionCookie(userId);
    const path = `/scim/v2/Users/${userId}`;
    const state = () =>
      withAuth(async (_auth, context) => ({
        banned: ((await context.internalAdapter.findUserById(userId)) as { banned?: boolean })
          .banned,
        sessions: (await context.internalAdapter.listSessions(userId)).length,
      }));
    expect(await state()).toMatchObject({ sessions: 1 });

    const rejected = await scimRequest("wrong", idp.method, path, idp.body(email, false));
    expect(rejected.status).toBe(401);
    expect(await state()).toMatchObject({ sessions: 1 });

    const deactivated = await scimRequest(scimToken, idp.method, path, idp.body(email, false));
    expect(deactivated.status).toBeLessThan(300);
    expect(await state()).toEqual({ banned: true, sessions: 0 });

    const reactivated = await scimRequest(scimToken, idp.method, path, idp.body(email, true));
    expect(reactivated.status).toBeLessThan(300);
    expect(await state()).toMatchObject({ banned: false });
  });

  test("SCIM links existing users only when they are members or match a verified SSO domain", async () => {
    await setupComponent();
    const owner = await createAccount("owner@acme.test");
    const existing = await createAccount("existing@acme.test");
    const outsider = await createAccount("outsider@other.test");
    const colleague = await createAccount("colleague@acme.test");
    const org = await createOrganization(owner, "Acme", "acme");
    const organizationId = String(org.id);
    await addOrganizationMember(organizationId, existing.id, "member");
    const scimToken = await generateScimToken(organizationId, owner, "okta-scim");

    const linked = await scimRequest(scimToken, "POST", "/scim/v2/Users", {
      ...scimUserBody(existing.email),
      externalId: "00u3",
    });
    expect(linked.status).toBe(201);
    expect(String(linked.json?.id)).toBe(existing.id);

    // A user who is not a member and has no verified SSO domain is not linked by email.
    const rejected = await scimRequest(scimToken, "POST", "/scim/v2/Users", {
      ...scimUserBody(outsider.email),
      externalId: "00u4",
    });
    expect(rejected.status).toBe(409);

    // An unverified provider domain does not unlock linking either.
    const provider = await registerOidcProvider({ owner, organizationId });
    const colleagueBeforeVerify = await scimRequest(scimToken, "POST", "/scim/v2/Users", {
      ...scimUserBody(colleague.email),
      externalId: "00u5",
    });
    expect(colleagueBeforeVerify.status).toBe(409);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              Status: 0,
              Answer: [
                {
                  type: 16,
                  data: JSON.stringify(
                    `_better-auth-token-okta=${provider.domainVerificationToken as string}`,
                  ),
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    await owner.asUser.action(api.organization.verifySsoDomain, { providerId: "okta" });

    const colleagueLinked = await scimRequest(scimToken, "POST", "/scim/v2/Users", {
      ...scimUserBody(colleague.email),
      externalId: "00u5",
    });
    expect(colleagueLinked.status).toBe(201);
    expect(String(colleagueLinked.json?.id)).toBe(colleague.id);
  });

  test("removing an organization member revokes project access and queues rotation", async () => {
    await setupComponent();
    const owner = await createAccount("owner@acme.test");
    const member = await createAccount("member@acme.test");
    const org = await createOrganization(owner, "Acme", "acme");
    const organizationId = String(org.id);
    await addOrganizationMember(organizationId, member.id, "member");
    const project = await shareProjectWith(owner, member);

    const ownerCookie = await sessionCookie(owner.id);
    await withAuth(async (auth) =>
      auth.api.removeMember({
        headers: new Headers({ cookie: ownerCookie }),
        body: { organizationId, memberIdOrEmail: member.email },
      }),
    );

    const shares = await t.run((ctx) =>
      ctx.db
        .query("projectShare")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(shares[0]?.revokedAt).toBeDefined();
    const pending = await t.run((ctx) =>
      ctx.db
        .query("pendingKeyRotation")
        .withIndex("by_project", (q) => q.eq("projectId", project.projectId))
        .collect(),
    );
    expect(pending).toHaveLength(1);
    expect(pending[0]?.reason).toBe("deprovisioned");
  });
});
