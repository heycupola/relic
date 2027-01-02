import { beforeAll, describe, expect, test } from "bun:test";
import type { AccountKeys } from "@repo/auth";
import {
  createUserKeys,
  decryptPrivateKeyWithPassword,
  generateAESKey,
  importPublicKey,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import type { ConvexHttpClient } from "convex/browser";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { ProtectedApi as ProtectedApiClass } from "./api";

const PASSWORD = "synthetic password";
const CIPHERTEXT = "c3ludGhldGljLWNpcGhlcnRleHQ=";

let ProtectedApi: typeof ProtectedApiClass;

beforeAll(async () => {
  // Keep the shared logger silent and offline before api.ts creates it.
  process.env.RELIC_LOG = "off";
  process.env.RELIC_TELEMETRY = "false";
  ({ ProtectedApi } = await import("./api"));
});

type Call = { kind: "query" | "mutation"; name: string; args: unknown; auth: string | null };

class FakeClient {
  auth: string | null = null;
  calls: Call[] = [];

  constructor(private handlers: Record<string, (args: any) => unknown>) {}

  setAuth(token: string) {
    this.auth = token;
  }

  clearAuth() {
    this.auth = null;
  }

  async query(ref: FunctionReference<"query">, args: unknown) {
    return this.run("query", ref, args);
  }

  async mutation(ref: FunctionReference<"mutation">, args: unknown) {
    return this.run("mutation", ref, args);
  }

  private run(kind: Call["kind"], ref: FunctionReference<any>, args: unknown) {
    const name = getFunctionName(ref);
    this.calls.push({ kind, name, args, auth: this.auth });
    const handler = this.handlers[name];
    if (!handler) throw new Error(`unexpected call ${name}`);
    return handler(args);
  }

  names() {
    return this.calls.map((c) => c.name);
  }
}

const JWT = "header.payload.signature";

async function setup(pageSizes: number[]) {
  const [oldKeys, newKeys] = await Promise.all([
    createUserKeys(PASSWORD),
    createUserKeys("next synthetic password"),
  ]);
  const oldPublic = await importPublicKey(oldKeys.publicKey);
  const pages = await Promise.all(
    pageSizes.map(async (size, index) => ({
      items: await Promise.all(
        Array.from({ length: size }, async (_, i) => ({
          ref: crypto.randomUUID(),
          revision: i + 1,
          updatedAt: 1,
          ciphertext: CIPHERTEXT,
          wrappedKey: await wrapAESKeyWithRSA(await generateAESKey(), oldPublic),
        })),
      ),
      cursor: index < pageSizes.length - 1 ? `page-${index + 1}` : null,
    })),
  );

  const client = new FakeClient({
    "vault:list": ({ cursor }: { cursor: string | null }) =>
      pages[cursor === null ? 0 : Number(cursor.slice("page-".length))],
    "user:getCurrentUser": () => ({
      id: "user-1",
      email: "user@example.com",
      publicKey: oldKeys.publicKey,
      encryptedPrivateKey: oldKeys.encryptedPrivateKey,
      salt: oldKeys.salt,
    }),
    "userKey:rotateUserKeys": () => ({ success: true }),
  });

  const unlocks: AccountKeys[] = [];
  // What a device has that got the key from another one, and no password.
  const deviceKey = await decryptPrivateKeyWithPassword(
    oldKeys.encryptedPrivateKey,
    PASSWORD,
    oldKeys.salt,
  );
  const api = new ProtectedApi({
    client: client as unknown as ConvexHttpClient,
    getJwt: async () => JWT,
    unlock: async (keys) => {
      unlocks.push(keys);
      return deviceKey;
    },
  });

  const rotateArgs = {
    newPublicKey: newKeys.publicKey,
    newEncryptedPrivateKey: newKeys.encryptedPrivateKey,
    newSalt: newKeys.salt,
    rewrappedShares: [{ shareId: "share-1", newEncryptedProjectKey: "share-key" }],
    rewrappedOwnedProjects: [{ projectId: "project-1", newEncryptedProjectKey: "project-key" }],
  };

  return { client, api, pages, rotateArgs, oldKeys, unlocks };
}

function rotateCall(client: FakeClient) {
  return client.calls.find((c) => c.name === "userKey:rotateUserKeys");
}

describe("ProtectedApi.rotateUserKeys", () => {
  test("loads two authenticated pages and sends a rewrapped key for every item", async () => {
    const { client, api, pages, rotateArgs, oldKeys, unlocks } = await setup([2, 1]);

    await api.rotateUserKeys(rotateArgs);

    expect(client.names()).toEqual([
      "vault:list",
      "vault:list",
      "user:getCurrentUser",
      "userKey:rotateUserKeys",
    ]);
    expect(client.calls.map((c) => c.auth)).toEqual([JWT, JWT, JWT, JWT]);
    expect(client.calls.slice(0, 2).map((c) => c.args)).toEqual([
      { cursor: null },
      { cursor: "page-1" },
    ]);

    // The public key shows that a key saved on the device is an old one.
    expect(unlocks).toEqual([
      {
        encryptedPrivateKey: oldKeys.encryptedPrivateKey,
        salt: oldKeys.salt,
        publicKey: oldKeys.publicKey,
      },
    ]);

    const args = rotateCall(client)!.args as {
      rewrappedVaultItems: Array<{ ref: string; revision: number; wrappedKey: string }>;
    };
    const original = pages.flatMap((p) => p.items);
    expect(args.rewrappedVaultItems.map(({ ref, revision }) => ({ ref, revision }))).toEqual(
      original.map(({ ref, revision }) => ({ ref, revision })),
    );
    for (const [index, item] of args.rewrappedVaultItems.entries()) {
      expect(item.wrappedKey).toMatch(/^[A-Za-z0-9+/]{342}==$/);
      expect(item.wrappedKey).not.toBe(original[index]!.wrappedKey);
    }
    expect(JSON.stringify(args)).not.toContain(CIPHERTEXT);
    expect(args).toMatchObject({
      newPublicKey: rotateArgs.newPublicKey,
      rewrappedShares: [{ shareId: "share-1", newEncryptedProjectKey: "share-key" }],
      rewrappedOwnedProjects: [{ projectId: "project-1", newEncryptedProjectKey: "project-key" }],
    });
  });

  test("keeps the old request shape for an empty vault and never opens the private key", async () => {
    const { client, api, rotateArgs, unlocks } = await setup([0]);

    await api.rotateUserKeys(rotateArgs);

    expect(client.names()).toEqual(["vault:list", "userKey:rotateUserKeys"]);
    expect(unlocks).toEqual([]);
    expect(rotateCall(client)!.args).toEqual({
      newPublicKey: rotateArgs.newPublicKey,
      newEncryptedPrivateKey: rotateArgs.newEncryptedPrivateKey,
      newSalt: rotateArgs.newSalt,
      rewrappedShares: rotateArgs.rewrappedShares,
      rewrappedOwnedProjects: rotateArgs.rewrappedOwnedProjects,
    });
  });

  test("aborts before the mutation when this device has neither the key nor the password", async () => {
    const { client, rotateArgs } = await setup([1]);
    const api = new ProtectedApi({
      client: client as unknown as ConvexHttpClient,
      getJwt: async () => JWT,
      unlock: async () => null,
    });

    await expect(api.rotateUserKeys(rotateArgs)).rejects.toMatchObject({ code: "LOCKED" });
    expect(rotateCall(client)).toBeUndefined();
  });

  test("aborts before the mutation when a later page fails to load", async () => {
    const { client, api, rotateArgs } = await setup([1, 1]);
    const original = client["handlers"]["vault:list"]!;
    client["handlers"]["vault:list"] = (args: { cursor: string | null }) => {
      if (args.cursor !== null) throw new Error("network down");
      return original(args);
    };

    await expect(api.rotateUserKeys(rotateArgs)).rejects.toThrow("network down");
    expect(rotateCall(client)).toBeUndefined();
  });

  test("aborts before any call when authentication fails", async () => {
    const { client, rotateArgs } = await setup([1]);
    const api = new ProtectedApi({
      client: client as unknown as ConvexHttpClient,
      getJwt: async () => {
        throw new Error("session expired");
      },
      unlock: async () => null,
    });

    await expect(api.rotateUserKeys(rotateArgs)).rejects.toThrow("session expired");
    expect(client.calls).toEqual([]);
  });
});
