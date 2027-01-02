import type { PasskeyOptions } from "@better-auth/passkey";
import type { GenericCtx } from "@convex-dev/better-auth";
import { verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { convexTest, type TestConvex } from "convex-test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { DataModel } from "../convex/_generated/dataModel";
import { createAuthOptions } from "../convex/auth";
import authSchema from "../convex/betterAuth/schema";
import { getSiteUrl } from "../convex/lib/site";
import schema from "../convex/schema";
import { betterAuthModules, listEmails, modules } from "./setup";

// Only the positive test supplies device verification results. All other calls use
// the real verifiers, including invalid assertions. Never load testUtils in production.
vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(actual.verifyRegistrationResponse),
    verifyAuthenticationResponse: vi.fn(actual.verifyAuthenticationResponse),
  };
});

const RP_ID = new URL(getSiteUrl()).hostname;
const DAY_MS = 24 * 60 * 60 * 1000;

// Better Auth recommends a separate test-only instance for testUtils rather than production config.
function createTestAuth(ctx: GenericCtx<DataModel>) {
  const options = createAuthOptions(ctx);
  return betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
}
type TestAuth = ReturnType<typeof createTestAuth>;
type AuthContext = Awaited<TestAuth["$context"]>;

let t: TestConvex<typeof schema>;

function withAuth<T>(fn: (auth: TestAuth, context: AuthContext) => Promise<T>) {
  return t.run(async (ctx) => {
    const auth = createTestAuth(ctx);
    return await fn(auth, await auth.$context);
  });
}

async function signIn(email: string) {
  return await withAuth(async (_auth, context) => {
    const user = await context.internalAdapter.createUser({
      email,
      name: email,
      emailVerified: true,
    });
    const { headers, token } = await context.test.login({ userId: user.id });
    return { userId: user.id, email, token, cookie: headers.get("cookie")! };
  });
}

async function addPasskey(userId: string, credentialID: string) {
  return await withAuth(async (_auth, context) => {
    const row = await context.adapter.create<Record<string, unknown>, { id: string }>({
      model: "passkey",
      data: {
        userId,
        credentialID,
        name: "Passkey",
        publicKey: "AAAA",
        counter: 0,
        deviceType: "multiDevice",
        backedUp: true,
        transports: "internal,hybrid",
        createdAt: new Date(),
      },
    });
    return row.id;
  });
}

/** The encrypted copy with which a passkey opens the private key. */
async function addUnlockMethod(userId: string, credentialId: string) {
  await t.run((ctx) =>
    ctx.db.insert("unlockMethod", {
      userId,
      kind: "passkey",
      publicKey: "synthetic",
      salt: "synthetic",
      wrappedPrivateKey: "synthetic",
      credentialId,
      createdAt: Date.now(),
    }),
  );
}

function listUnlockMethods() {
  return t.run((ctx) => ctx.db.query("unlockMethod").collect());
}

function cookies(...values: (string | null | undefined)[]) {
  return new Headers({ cookie: values.filter(Boolean).join("; ") });
}

/** The `name=value` pair of the WebAuthn challenge cookie the endpoint set. */
function challengeCookie(headers: Headers) {
  const setCookie = headers.get("set-cookie") ?? "";
  expect(setCookie).toMatch(/better-auth-passkey=/);
  return setCookie.split(";")[0]!;
}

function challengeToken(cookie: string) {
  const signed = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
  return signed.slice(0, signed.lastIndexOf("."));
}

/** A well-formed but unsigned assertion: enough to reach credential lookup and verification. */
const assertion = (id: string) => ({
  id,
  rawId: id,
  type: "public-key" as const,
  clientExtensionResults: {},
  response: { clientDataJSON: "", authenticatorData: "", signature: "" },
});

type RegistrationInput = Parameters<
  NonNullable<NonNullable<PasskeyOptions["registration"]>["afterVerification"]>
>[0];
type AuthenticationInput = Parameters<
  NonNullable<NonNullable<PasskeyOptions["authentication"]>["afterVerification"]>
>[0];

const rejectsWith = (promise: Promise<unknown>, statusCode: number, code?: string) =>
  expect(promise).rejects.toMatchObject({ statusCode, ...(code ? { body: { code } } : {}) });

describe("passkeys", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    t = convexTest(schema, modules);
    t.registerComponent("betterAuth", authSchema, betterAuthModules);
  });

  test("a verified device registers on the existing account and signs it in with a fresh session", async () => {
    const alice = await signIn("account@example.invalid");
    const origin = new URL(getSiteUrl()).origin;
    const id = "test-device";
    const device = {
      credentialDeviceType: "singleDevice" as const,
      credentialBackedUp: false,
      userVerified: true,
      origin,
      rpID: RP_ID,
    };
    await withAuth(async (auth, context) => {
      const registration = await auth.api.generatePasskeyRegistrationOptions({
        headers: cookies(alice.cookie),
        returnHeaders: true,
      });
      vi.mocked(verifyRegistrationResponse).mockResolvedValueOnce({
        verified: true,
        registrationInfo: {
          ...device,
          fmt: "none",
          aaguid: "00000000-0000-0000-0000-000000000000",
          credential: { id, counter: 0, publicKey: new Uint8Array([1, 2, 3]) },
          credentialType: "public-key",
          attestationObject: new Uint8Array(),
        },
      });
      const key = await auth.api.verifyPasskeyRegistration({
        headers: cookies(alice.cookie, challengeCookie(registration.headers)),
        body: { response: { id, response: { transports: ["internal"] } } },
      });
      expect(key).toMatchObject({ userId: alice.userId, credentialID: id, name: "Passkey" });
      expect(verifyRegistrationResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedOrigin: [origin],
          expectedRPID: RP_ID,
          expectedChallenge: registration.response.challenge,
        }),
      );
      const options = await auth.api.generatePasskeyAuthenticationOptions({
        headers: cookies(),
        returnHeaders: true,
      });
      vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
        verified: true,
        authenticationInfo: { ...device, credentialID: id, newCounter: 1 },
      });
      const signedIn = await auth.api.verifyPasskeyAuthentication({
        headers: cookies(challengeCookie(options.headers)),
        body: { response: assertion(id) },
        returnHeaders: true,
      });
      expect(verifyAuthenticationResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedOrigin: [origin],
          expectedRPID: RP_ID,
          expectedChallenge: options.response.challenge,
          credential: expect.objectContaining({ id, counter: 0 }),
        }),
      );
      expect(signedIn.response.user.id).toBe(alice.userId);
      expect(signedIn.response.session.userId).toBe(alice.userId);
      expect(signedIn.headers.get("set-cookie")).toContain("better-auth.session_token=");
      expect(signedIn.headers.get("set-cookie")).toContain("last_used_login_method=passkey");
      expect(await context.internalAdapter.listSessions(alice.userId)).toHaveLength(2);
      expect(await auth.api.listPasskeys({ headers: cookies(alice.cookie) })).toMatchObject([
        { id: key.id, counter: 1 },
      ]);
    });
  });

  test("logged-in registration options are discoverable, UV-required and exclude only own credentials", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    await addPasskey(alice.userId, "alice-cred");
    await addPasskey(bob.userId, "bob-cred");

    await withAuth(async (auth) => {
      const { response, headers } = await auth.api.generatePasskeyRegistrationOptions({
        headers: cookies(alice.cookie),
        returnHeaders: true,
      });
      expect(response).toMatchObject({
        rp: { name: "Relic", id: RP_ID },
        user: { name: alice.email, displayName: alice.email },
        attestation: "none",
        authenticatorSelection: {
          residentKey: "required",
          requireResidentKey: true,
          userVerification: "required",
        },
      });
      expect(response.challenge).toMatch(/^[\w-]{20,}$/);
      expect(response.excludeCredentials?.map((c) => c.id)).toEqual(["alice-cred"]);
      expect(headers.get("set-cookie")).toMatch(/Max-Age=300;.*HttpOnly/);
    });
  });

  test("registration requires a fresh session; authentication options are anonymous and discoverable", async () => {
    await withAuth(async (auth) => {
      await rejectsWith(auth.api.generatePasskeyRegistrationOptions({ headers: cookies() }), 401);
      await rejectsWith(
        auth.api.verifyPasskeyRegistration({ headers: cookies(), body: { response: {} } }),
        401,
      );
      await rejectsWith(auth.api.listPasskeys({ headers: cookies() }), 401);

      const { response, headers } = await auth.api.generatePasskeyAuthenticationOptions({
        headers: cookies(),
        returnHeaders: true,
      });
      expect(response).toMatchObject({ rpId: RP_ID, userVerification: "required" });
      expect(response.allowCredentials ?? []).toEqual([]);
      challengeCookie(headers);
    });

    const stale = await signIn("stale@example.com");
    const passkeyId = await addPasskey(stale.userId, "stale-cred");
    await withAuth(async (auth, context) => {
      await context.internalAdapter.updateSession(stale.token, {
        createdAt: new Date(Date.now() - 2 * DAY_MS),
      });
      const headers = cookies(stale.cookie);
      expect(await auth.api.listPasskeys({ headers })).toHaveLength(1);
      await rejectsWith(
        auth.api.generatePasskeyRegistrationOptions({ headers }),
        403,
        "SESSION_NOT_FRESH",
      );
      await rejectsWith(
        auth.api.updatePasskey({ headers, body: { id: passkeyId, name: "Renamed" } }),
        403,
        "SESSION_NOT_FRESH",
      );
      await rejectsWith(
        auth.api.deletePasskey({ headers, body: { id: passkeyId } }),
        403,
        "SESSION_NOT_FRESH",
      );
    });
  });

  test("production verification hooks require user verification", async () => {
    const plugin = createAuthOptions({} as GenericCtx<DataModel>).plugins.find(
      (p): p is { id: "passkey"; options: PasskeyOptions } & typeof p => p.id === "passkey",
    )!;
    const { registration, authentication } = plugin.options;
    const register = (userVerified: boolean | undefined, aaguid?: string) =>
      registration!.afterVerification!({
        verification: { registrationInfo: { userVerified, aaguid } },
      } as unknown as RegistrationInput);
    const authenticate = (userVerified: boolean | undefined) =>
      authentication!.afterVerification!({
        verification: { authenticationInfo: { userVerified } },
      } as unknown as AuthenticationInput);

    for (const userVerified of [false, undefined]) {
      await rejectsWith(
        Promise.resolve().then(() => register(userVerified)),
        403,
        "USER_VERIFICATION_REQUIRED",
      );
      await rejectsWith(
        Promise.resolve().then(() => authenticate(userVerified)),
        403,
        "USER_VERIFICATION_REQUIRED",
      );
    }
    expect(await register(true, "bada5566-a7aa-401f-bd96-45619a55120d")).toEqual({
      name: "1Password",
    });
    expect(await register(true, "00000000-0000-0000-0000-000000000000")).toEqual({
      name: "Passkey",
    });
    await expect(Promise.resolve(authenticate(true))).resolves.toBeUndefined();
  });

  test("challenges are single-use, ceremony-bound, account-bound and expire", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    await addPasskey(alice.userId, "alice-cred");

    await withAuth(async (auth, context) => {
      const verifyAuth = (cookie: string | undefined, id: string) =>
        auth.api.verifyPasskeyAuthentication({
          headers: cookies(cookie),
          body: { response: assertion(id) },
        });
      const authChallenge = async () =>
        challengeCookie(
          (
            await auth.api.generatePasskeyAuthenticationOptions({
              headers: cookies(),
              returnHeaders: true,
            })
          ).headers,
        );
      const aliceRegistration = async () =>
        challengeCookie(
          (
            await auth.api.generatePasskeyRegistrationOptions({
              headers: cookies(alice.cookie),
              returnHeaders: true,
            })
          ).headers,
        );

      await rejectsWith(verifyAuth(undefined, "alice-cred"), 400, "CHALLENGE_NOT_FOUND");
      await rejectsWith(
        verifyAuth(await aliceRegistration(), "alice-cred"),
        400,
        "CHALLENGE_NOT_FOUND",
      );

      const unknown = await authChallenge();
      await rejectsWith(verifyAuth(unknown, "missing-cred"), 401, "PASSKEY_NOT_FOUND");
      await rejectsWith(verifyAuth(unknown, "alice-cred"), 400, "CHALLENGE_NOT_FOUND");

      await rejectsWith(
        verifyAuth(await authChallenge(), "alice-cred"),
        400,
        "AUTHENTICATION_FAILED",
      );
      expect(await context.internalAdapter.listSessions(alice.userId)).toHaveLength(1);

      const expired = await authChallenge();
      await context.internalAdapter.updateVerificationByIdentifier(challengeToken(expired), {
        expiresAt: new Date(Date.now() - 1000),
      });
      await rejectsWith(verifyAuth(expired, "alice-cred"), 400, "CHALLENGE_NOT_FOUND");

      await rejectsWith(
        auth.api.verifyPasskeyRegistration({
          headers: cookies(bob.cookie, await aliceRegistration()),
          body: { response: { id: "bob-device" } },
        }),
        401,
        "YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY",
      );
    });
  });

  test("list, rename and removal are scoped to the signed-in account", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    const aliceKey = await addPasskey(alice.userId, "alice-cred");
    const bobKey = await addPasskey(bob.userId, "bob-cred");
    await addUnlockMethod(alice.userId, "alice-cred");
    await addUnlockMethod(alice.userId, "alice-cred-2");
    await addUnlockMethod(bob.userId, "alice-cred");

    await withAuth(async (auth) => {
      const asAlice = cookies(alice.cookie);
      const listBob = () => auth.api.listPasskeys({ headers: cookies(bob.cookie) });

      expect((await auth.api.listPasskeys({ headers: asAlice })).map((p) => p.id)).toEqual([
        aliceKey,
      ]);

      await rejectsWith(
        auth.api.updatePasskey({ headers: asAlice, body: { id: bobKey, name: "Mine" } }),
        401,
      );
      await rejectsWith(auth.api.deletePasskey({ headers: asAlice, body: { id: bobKey } }), 401);
      expect(await listBob()).toMatchObject([{ id: bobKey, name: "Passkey" }]);

      for (const name of ["x".repeat(65), "evil\u202Ename", "line\nbreak"]) {
        await rejectsWith(
          auth.api.updatePasskey({ headers: asAlice, body: { id: aliceKey, name } }),
          400,
          "INVALID_PASSKEY_NAME",
        );
        await rejectsWith(
          auth.api.verifyPasskeyRegistration({ headers: asAlice, body: { response: {}, name } }),
          400,
          "INVALID_PASSKEY_NAME",
        );
      }

      const { passkey } = await auth.api.updatePasskey({
        headers: asAlice,
        body: { id: aliceKey, name: "  Work laptop  " },
      });
      expect(passkey).toMatchObject({ id: aliceKey, name: "Work laptop", userId: alice.userId });

      expect(await auth.api.deletePasskey({ headers: asAlice, body: { id: aliceKey } })).toEqual({
        status: true,
      });
      expect(await auth.api.listPasskeys({ headers: asAlice })).toEqual([]);
      expect(await listBob()).toHaveLength(1);
    });
    // The removed passkey no longer opens secrets; other passkeys and accounts are untouched.
    expect((await listUnlockMethods()).map((row) => [row.userId, row.credentialId])).toEqual([
      [alice.userId, "alice-cred-2"],
      [bob.userId, "alice-cred"],
    ]);
    expect((await listEmails(t)).at(-1)).toMatchObject({
      to: "alice@example.com",
      data: { kind: "passkey-changed", change: "removed", name: "Work laptop" },
    });
    const logs = await t.run((ctx) => ctx.db.query("actionLog").collect());
    expect(logs).toMatchObject([
      {
        userId: alice.userId,
        action: "user.passkey_unlock_removed",
        metadata: { passkeyName: "Work laptop" },
      },
    ]);
  });

  test("account deletion removes only that account's passkeys and sessions", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    await addPasskey(alice.userId, "alice-cred");
    await addPasskey(alice.userId, "alice-cred-2");
    const bobKey = await addPasskey(bob.userId, "bob-cred");
    await addUnlockMethod(alice.userId, "alice-cred");
    await addUnlockMethod(bob.userId, "bob-cred");
    await t.run((ctx) =>
      ctx.db.insert("deviceLink", {
        userId: alice.userId,
        deviceName: "laptop",
        publicKey: "synthetic",
        status: "pending",
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      }),
    );

    const asAlice = t.withIdentity({ subject: alice.userId, email: alice.email });
    expect(await asAlice.action(api.user.deleteAccount, {})).toEqual({ success: true });
    expect((await listUnlockMethods()).map((row) => row.credentialId)).toEqual(["bob-cred"]);
    expect(await t.run((ctx) => ctx.db.query("deviceLink").collect())).toEqual([]);

    await withAuth(async (auth, context) => {
      expect(
        await context.adapter.findMany({
          model: "passkey",
          where: [{ field: "userId", value: alice.userId }],
        }),
      ).toEqual([]);
      await rejectsWith(auth.api.listPasskeys({ headers: cookies(alice.cookie) }), 401);

      const challenge = challengeCookie(
        (
          await auth.api.generatePasskeyAuthenticationOptions({
            headers: cookies(),
            returnHeaders: true,
          })
        ).headers,
      );
      await rejectsWith(
        auth.api.verifyPasskeyAuthentication({
          headers: cookies(challenge),
          body: { response: assertion("alice-cred") },
        }),
        401,
        "PASSKEY_NOT_FOUND",
      );

      expect(await auth.api.listPasskeys({ headers: cookies(bob.cookie) })).toMatchObject([
        { id: bobKey, userId: bob.userId },
      ]);
    });
  });
});
