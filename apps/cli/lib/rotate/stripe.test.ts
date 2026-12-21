import { describe, expect, test } from "bun:test";
import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { stripeRotationAdapterFactory } from "./stripe";
import { createFakeRotateDeps, type RotateFetchCall } from "./test-helpers";
import { RotationError } from "./types";

const ENV = {
  RELIC_STRIPE_ADMIN_KEY: "sk_admin_key",
  RELIC_STRIPE_CONTEXT: "acct_123",
};
const OLD_KEY = "rk_live_oldkey9876";
const OLD_KEY_ID = "mk_old";
const NEW_KEY = "rk_live_newkey1234";
const NEW_KEY_ID = "mk_new";

function encryptJwe(plaintext: string, publicKeyPem: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "RSA-OAEP-256", enc: "A256GCM" })).toString(
    "base64url",
  );
  const cek = randomBytes(32);
  const iv = randomBytes(12);
  const encryptedKey = publicEncrypt(
    { key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    cek,
  );
  const cipher = createCipheriv("aes-256-gcm", cek, iv);
  cipher.setAAD(Buffer.from(header, "ascii"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    header,
    encryptedKey.toString("base64url"),
    iv.toString("base64url"),
    ciphertext.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

function listResponse(
  keys: unknown[] = [
    {
      id: OLD_KEY_ID,
      name: "payments-key",
      status: "active",
      permissions: ["customer_read", "charge_write"],
    },
  ],
) {
  return { body: { data: keys } };
}

describe("Stripe restricted key rotation adapter", () => {
  test("finds the old key by name, creates a restricted key, and expires the old one", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({
      env: ENV,
      fetch: (call) => {
        if (call.method === "GET") return listResponse();
        if (call.url.endsWith("/expire")) return { body: { id: OLD_KEY_ID, status: "expired" } };
        return { body: { id: NEW_KEY_ID, secret_key: { token: NEW_KEY } } };
      },
    });

    const adapter = await stripeRotationAdapterFactory.create(
      {
        provider: "stripe",
        environment: "production",
        key: "STRIPE_KEY",
        stripeKeyName: "payments-key",
      },
      deps,
    );

    const created = await adapter.create(OLD_KEY);
    expect(created.value).toBe(NEW_KEY);
    expect(created.oldCredentialId).toBe(OLD_KEY_ID);
    expect(created.newCredentialId).toBe(NEW_KEY_ID);
    expect(created.oldCredentialLabel).toContain(OLD_KEY_ID);
    expect(created.oldCredentialLabel).toContain("…9876");
    expect(created.newCredentialLabel).toContain(NEW_KEY_ID);
    expect(created.newCredentialLabel).toContain("…1234");
    expect(created.oldCredentialLabel).not.toContain(OLD_KEY);
    expect(created.newCredentialLabel).not.toContain(NEW_KEY);

    const listCall = fetchCalls[0]!;
    expect(listCall.method).toBe("GET");
    expect(listCall.url).toBe("https://api.stripe.com/v2/iam/api_keys?limit=100");
    expect(listCall.headers.authorization).toBe("Bearer sk_admin_key");
    expect(listCall.headers["stripe-version"]).toBe("2026-12-16.preview");
    expect(listCall.headers["stripe-context"]).toBe("acct_123");

    const createCall = fetchCalls[1]!;
    expect(createCall.method).toBe("POST");
    expect(createCall.url).toBe("https://api.stripe.com/v2/iam/api_keys");
    expect(createCall.body).toMatchObject({
      type: "secret_key",
      name: "payments-key",
      permissions: ["customer_read", "charge_write"],
    });
    const publicKey = (
      createCall.body as {
        public_key: { pem_key: { data: string; algorithm: string } };
      }
    ).public_key.pem_key;
    expect(publicKey.algorithm).toBe("RSA");
    expect(publicKey.data).toContain("BEGIN PUBLIC KEY");

    await adapter.revoke(OLD_KEY, created);
    const revokeCall = fetchCalls[2]!;
    expect(revokeCall.method).toBe("POST");
    expect(revokeCall.url).toBe(`https://api.stripe.com/v2/iam/api_keys/${OLD_KEY_ID}/expire`);
  });

  test("accepts an explicit key ID and permissions", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({
      env: ENV,
      fetch: (call) => {
        if (call.method === "GET") return { body: { id: OLD_KEY_ID, name: "payments-key" } };
        return { body: { id: NEW_KEY_ID, secret_key: { token: NEW_KEY } } };
      },
    });

    const adapter = await stripeRotationAdapterFactory.create(
      {
        provider: "stripe",
        environment: "production",
        key: "STRIPE_KEY",
        stripeKeyId: OLD_KEY_ID,
        stripePermissions: "customer_read, charge_write",
      },
      deps,
    );

    await adapter.create(OLD_KEY);
    expect(fetchCalls[0]!.url).toBe(`https://api.stripe.com/v2/iam/api_keys/${OLD_KEY_ID}`);
    expect((fetchCalls[1]!.body as { permissions: string[] }).permissions).toEqual([
      "customer_read",
      "charge_write",
    ]);
  });

  test("decrypts a JWE-encrypted key token returned for live keys", async () => {
    const { deps } = createFakeRotateDeps({
      env: ENV,
      fetch: (call: RotateFetchCall) => {
        if (call.method === "GET") return listResponse();
        const publicKey = (call.body as { public_key: { pem_key: { data: string } } }).public_key
          .pem_key.data;
        return {
          body: {
            id: NEW_KEY_ID,
            secret_key: {
              encrypted_secret: { ciphertext: encryptJwe("rk_live_jwed1234", publicKey) },
            },
          },
        };
      },
    });

    const adapter = await stripeRotationAdapterFactory.create(
      {
        provider: "stripe",
        environment: "production",
        key: "STRIPE_KEY",
        stripeKeyName: "payments-key",
      },
      deps,
    );

    const created = await adapter.create(OLD_KEY);
    expect(created.value).toBe("rk_live_jwed1234");
  });

  test("rejects non-restricted keys before calling Stripe", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({ env: ENV });
    const adapter = await stripeRotationAdapterFactory.create(
      { provider: "stripe", environment: "production", key: "STRIPE_KEY" },
      deps,
    );

    await expect(adapter.create("sk_live_unrestricted")).rejects.toThrow(
      "expects a restricted API key",
    );
    expect(fetchCalls).toHaveLength(0);
  });

  test("reports auth failures with a permissions hint and redacts the admin key", async () => {
    const { deps } = createFakeRotateDeps({
      env: ENV,
      fetch: () => ({
        status: 403,
        body: { error: { message: "Invalid API Key provided: sk_admin_key" } },
      }),
    });
    const adapter = await stripeRotationAdapterFactory.create(
      { provider: "stripe", environment: "production", key: "STRIPE_KEY" },
      deps,
    );

    let error: unknown;
    try {
      await adapter.create(OLD_KEY);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(RotationError);
    expect((error as RotationError).code).toBe("AUTH");
    expect((error as RotationError).message).not.toContain("sk_admin_key");
    expect((error as RotationError).message).toContain("[redacted]");
    expect((error as RotationError).hint).toContain("api_key_write");
  });

  test("asks for permissions when the old key does not expose them", async () => {
    const { deps } = createFakeRotateDeps({
      env: ENV,
      fetch: () => listResponse([{ id: OLD_KEY_ID, name: "payments-key", status: "active" }]),
    });
    const adapter = await stripeRotationAdapterFactory.create(
      {
        provider: "stripe",
        environment: "production",
        key: "STRIPE_KEY",
        stripeKeyName: "payments-key",
      },
      deps,
    );

    await expect(adapter.create(OLD_KEY)).rejects.toThrow(
      "Could not determine the Stripe key permissions",
    );
  });

  test("rejects ambiguous key names and lists candidate IDs", async () => {
    const { deps } = createFakeRotateDeps({
      env: ENV,
      fetch: () =>
        listResponse([
          { id: "mk_one", name: "payments-key", status: "active", permissions: ["customer_read"] },
          { id: "mk_two", name: "payments-key", status: "active", permissions: ["customer_read"] },
        ]),
    });
    const adapter = await stripeRotationAdapterFactory.create(
      {
        provider: "stripe",
        environment: "production",
        key: "STRIPE_KEY",
        stripeKeyName: "payments-key",
      },
      deps,
    );

    await expect(adapter.create(OLD_KEY)).rejects.toThrow("More than one active Stripe API key");
    await expect(adapter.create(OLD_KEY)).rejects.toThrow("mk_one, mk_two");
  });

  test("expires a newly created key when it has to discard it", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({
      env: ENV,
      fetch: () => ({ body: { id: NEW_KEY_ID, status: "expired" } }),
    });
    const adapter = await stripeRotationAdapterFactory.create(
      { provider: "stripe", environment: "production", key: "STRIPE_KEY" },
      deps,
    );

    await adapter.discard!({
      value: NEW_KEY,
      oldCredentialLabel: "old",
      newCredentialLabel: "new",
      newCredentialId: NEW_KEY_ID,
    });
    expect(fetchCalls[0]!.method).toBe("POST");
    expect(fetchCalls[0]!.url).toBe(`https://api.stripe.com/v2/iam/api_keys/${NEW_KEY_ID}/expire`);
  });

  test("requires an admin key", async () => {
    const { deps } = createFakeRotateDeps();
    await expect(
      stripeRotationAdapterFactory.create(
        { provider: "stripe", environment: "production", key: "STRIPE_KEY" },
        deps,
      ),
    ).rejects.toThrow("Stripe admin key not found");
  });
});
