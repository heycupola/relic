import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import authSchema from "../convex/betterAuth/schema";
import { betterAuthAdapter } from "../convex/lib/betterAuthStore";
import { getSiteUrl } from "../convex/lib/site";
import schema from "../convex/schema";
import { betterAuthModules, modules } from "./setup";

// These tests go through the HTTP routes the website and the CLI call. Only Google's and
// GitHub's own servers are replaced.

const SITE = getSiteUrl();
const CONVEX_SITE = "https://relic-test.convex.site";
const IDP = "https://idp.example.com";
const DAY_MS = 24 * 60 * 60 * 1000;

let t: TestConvex<typeof schema>;

type Row = Record<string, unknown> & { _id: string };
type Profile = { id: string; email: string; name: string };

async function create(model: string, data: Record<string, unknown>) {
  return (await t.run((ctx) =>
    ctx.runMutation(betterAuthAdapter.create, { input: { model, data } }),
  )) as Row;
}

async function rows(model: string) {
  const result = await t.run((ctx) =>
    ctx.runQuery(betterAuthAdapter.findMany, {
      model,
      paginationOpts: { numItems: 100, cursor: null },
    }),
  );
  return result.page as Row[];
}

function request(path: string, init: { method?: string; headers?: HeadersInit; body?: unknown }) {
  return t.fetch(`/api/auth${path}`, {
    method: init.method ?? "GET",
    headers: {
      origin: SITE,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers as Record<string, string>),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
}

function cookieHeader(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .filter((cookie) => !cookie?.endsWith("="))
    .join("; ");
}

/** Answers the provider requests Better Auth makes while it handles the OAuth callback. */
async function mockProviders(profile: Profile) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const idToken = await new SignJWT({
    email: profile.email,
    email_verified: true,
    name: profile.name,
  })
    .setProtectedHeader({ alg: "RS256", kid: "google-test" })
    .setSubject(profile.id)
    .setIssuer("https://accounts.google.com")
    .setAudience("google-client")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
  const answers: Record<string, unknown> = {
    "https://oauth2.googleapis.com/token": {
      access_token: "google-access",
      id_token: idToken,
      token_type: "Bearer",
      expires_in: 3600,
    },
    "https://www.googleapis.com/oauth2/v3/certs": {
      keys: [{ ...(await exportJWK(publicKey)), kid: "google-test", alg: "RS256", use: "sig" }],
    },
    "https://github.com/login/oauth/access_token": {
      access_token: "github-access",
      token_type: "bearer",
      scope: "read:user,user:email",
    },
    "https://api.github.com/user": {
      id: Number(profile.id),
      login: "alice",
      name: profile.name,
      email: profile.email,
      avatar_url: "https://avatars.example/alice",
    },
    "https://api.github.com/user/emails": [
      { email: profile.email, primary: true, verified: true, visibility: "private" },
    ],
  };
  mockFetch(answers);
}

function mockFetch(answers: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      const answer = answers[url.split("?")[0] ?? ""];
      if (!answer) throw new Error(`Unexpected request to ${url}`);
      return Response.json(answer);
    }),
  );
}

async function signInWith(provider: "google" | "github", profile: Profile) {
  await mockProviders(profile);
  const start = await request("/sign-in/social", {
    method: "POST",
    body: { provider, callbackURL: "/dashboard" },
  });
  expect(start.status).toBe(200);
  const authorize = new URL(((await start.json()) as { url: string }).url);
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/callback/${provider}`);
  const callback = await request(
    `/callback/${provider}?code=provider-code&state=${authorize.searchParams.get("state")}`,
    { headers: { cookie: cookieHeader(start) } },
  );
  return { authorize, callback, cookie: cookieHeader(callback) };
}

async function signInWithSso() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const start = await request("/sign-in/sso", {
    method: "POST",
    body: { email: "alice@example.com", callbackURL: "/dashboard" },
  });
  expect(start.status).toBe(200);
  const authorize = new URL(((await start.json()) as { url: string }).url);
  const nonce = authorize.searchParams.get("nonce");
  const idToken = await new SignJWT({
    email: "alice@example.com",
    email_verified: true,
    name: "Alice",
    ...(nonce ? { nonce } : {}),
  })
    .setProtectedHeader({ alg: "RS256", kid: "okta-test" })
    .setSubject("okta-subject")
    .setIssuer(IDP)
    .setAudience("okta-client")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
  mockFetch({
    [`${IDP}/token`]: { access_token: "okta-access", id_token: idToken, token_type: "Bearer" },
    [`${IDP}/jwks`]: {
      keys: [{ ...(await exportJWK(publicKey)), kid: "okta-test", alg: "RS256", use: "sig" }],
    },
  });
  const callback = await request(
    `/sso/callback/okta?code=okta-code&state=${authorize.searchParams.get("state")}`,
    { headers: { cookie: cookieHeader(start) } },
  );
  return { callback, cookie: cookieHeader(callback) };
}

async function getSession(headers: Record<string, string>) {
  const response = await request("/get-session", { headers });
  expect(response.status).toBe(200);
  return (await response.json()) as { user: { id: string; email: string } } | null;
}

async function convexToken(headers: Record<string, string>) {
  const response = await request("/convex/token", { headers });
  if (response.status !== 200) return { status: response.status };
  const { token } = (await response.json()) as { token: string };
  const jwks = await (await request("/convex/jwks", {})).json();
  const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(jwks), {
    issuer: CONVEX_SITE,
    audience: "convex",
  });
  return { status: 200, subject: payload.sub, algorithm: protectedHeader.alg };
}

/** A user, linked account and session with only the fields Better Auth 1.6 stored. */
async function seedExistingUser(accountId: string, providerId: "google" | "github") {
  const now = Date.now();
  const user = await create("user", {
    email: "alice@example.com",
    name: "Alice",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
    hasPro: false,
  });
  await create("account", {
    accountId,
    providerId,
    userId: user._id,
    accessToken: "old-access",
    createdAt: now,
    updatedAt: now,
  });
  const session = await create("session", {
    token: "existing-session-token",
    userId: user._id,
    expiresAt: now + 7 * DAY_MS,
    createdAt: now,
    updatedAt: now,
  });
  return { userId: user._id, token: String(session.token) };
}

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_SECRET", "sign-in-test-secret-with-enough-length");
  vi.stubEnv("CONVEX_SITE_URL", CONVEX_SITE);
  vi.stubEnv("GOOGLE_CLIENT_ID", "google-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "google-secret");
  vi.stubEnv("GITHUB_CLIENT_ID", "github-client");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "github-secret");
  t = convexTest(schema, modules);
  t.registerComponent("betterAuth", authSchema, betterAuthModules);
});

afterEach(async () => {
  await t.finishInProgressScheduledFunctions();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(["google", "github"] as const)("%s sign-in", (provider) => {
  const profile = { id: "4242", email: "alice@example.com", name: "Alice" };

  test("creates an account and a session that can call Convex", async () => {
    const { callback, cookie } = await signInWith(provider, profile);

    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/dashboard");
    expect(cookie).toContain("better-auth.session_token=");
    const session = await getSession({ cookie });
    expect(session?.user.email).toBe(profile.email);
    expect(await convexToken({ cookie })).toEqual({
      status: 200,
      subject: session?.user.id,
      algorithm: "RS256",
    });
    expect(await rows("account")).toMatchObject([{ providerId: provider, accountId: "4242" }]);
  });

  test("signs an existing user in to the same account", async () => {
    const { userId } = await seedExistingUser("4242", provider);

    const { callback, cookie } = await signInWith(provider, profile);

    expect(callback.headers.get("location")).toBe("/dashboard");
    expect((await getSession({ cookie }))?.user.id).toBe(userId);
    expect(await rows("user")).toHaveLength(1);
    expect(await rows("account")).toHaveLength(1);
  });

  test("rejects a callback from a browser that did not start the sign-in", async () => {
    const { authorize } = await signInWith(provider, profile);
    const before = (await rows("session")).length;

    const replay = await request(
      `/callback/${provider}?code=provider-code&state=${authorize.searchParams.get("state")}`,
      {},
    );

    expect(replay.headers.get("location")).toContain("error=");
    expect(cookieHeader(replay)).not.toContain("session_token");
    expect(await rows("session")).toHaveLength(before);
  });
});

describe("OIDC single sign-on", () => {
  test("links an existing member by verified domain and keeps the link on the next sign-in", async () => {
    const { userId } = await seedExistingUser("4242", "github");
    await create("ssoProvider", {
      providerId: "okta",
      issuer: IDP,
      domain: "example.com",
      domainVerified: true,
      userId,
      // Saved by Better Auth 1.6.
      oidcConfig: JSON.stringify({
        issuer: IDP,
        clientId: "okta-client",
        clientSecret: "okta-secret",
        pkce: true,
        discoveryEndpoint: `${IDP}/.well-known/openid-configuration`,
        authorizationEndpoint: `${IDP}/authorize`,
        tokenEndpoint: `${IDP}/token`,
        jwksEndpoint: `${IDP}/jwks`,
      }),
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      const { callback, cookie } = await signInWithSso();
      expect(callback.headers.get("location")).toBe("/dashboard");
      expect((await getSession({ cookie }))?.user.id).toBe(userId);
    }
    expect(await rows("user")).toHaveLength(1);
    expect(await rows("account")).toMatchObject([
      { providerId: "github" },
      { providerId: "okta", accountId: "okta-subject", userId },
    ]);
  });
});

describe("existing sessions", () => {
  test("an installed CLI keeps exchanging its session token", async () => {
    const { userId, token } = await seedExistingUser("4242", "github");

    expect(await convexToken({ authorization: `Bearer ${token}` })).toEqual({
      status: 200,
      subject: userId,
      algorithm: "RS256",
    });
    expect(await convexToken({ authorization: "Bearer unknown-token" })).toEqual({ status: 401 });
  });

  test("a CLI signed in with the device flow gets a Convex token", async () => {
    const { userId } = await seedExistingUser("4242", "github");
    const code = await t.mutation(api.deviceAuth.requestDeviceCode, {});
    await t
      .withIdentity({ subject: userId, email: "alice@example.com", name: "Alice" })
      .mutation(api.deviceAuth.approveDeviceCode, { user_code: code.user_code });
    const { session_token } = await t.mutation(api.deviceAuth.pollDeviceToken, {
      device_code: code.device_code,
    });

    expect(await convexToken({ authorization: `Bearer ${session_token}` })).toEqual({
      status: 200,
      subject: userId,
      algorithm: "RS256",
    });
  });

  test("signing keys stored without an algorithm keep working", async () => {
    const { token } = await seedExistingUser("4242", "github");
    await convexToken({ authorization: `Bearer ${token}` });
    const [key] = await rows("jwks");
    await t.run((ctx) =>
      ctx.runMutation(betterAuthAdapter.updateOne, {
        input: {
          model: "jwks",
          where: [{ field: "_id", value: key!._id }],
          update: { alg: null, crv: null },
        },
      }),
    );

    expect(await convexToken({ authorization: `Bearer ${token}` })).toMatchObject({ status: 200 });
    expect(await rows("jwks")).toHaveLength(1);
  });

  test("signing out ends the session", async () => {
    const { cookie } = await signInWith("github", {
      id: "4242",
      email: "alice@example.com",
      name: "Alice",
    });

    const response = await request("/sign-out", { method: "POST", headers: { cookie } });

    expect(response.status).toBe(200);
    expect(await getSession({ cookie })).toBeNull();
    expect(await convexToken({ cookie })).toEqual({ status: 401 });
  });
});
