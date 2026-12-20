import {
  createUserKeys,
  decryptWithAES,
  encryptWithAES,
  generateAESKey,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components } from "../convex/_generated/api";
import { ErrorCode } from "../convex/lib/errors";
import { checkRateLimit } from "../convex/lib/rateLimit";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  mockBilling,
  modules,
  type TestUser,
} from "./setup";

const vault = api.vault;

const MAX_CIPHERTEXT_LENGTH = 262_144;
const PAGE_SIZE = 25;

type Envelope = { ciphertext: string; wrappedKey: string };
type VaultPage = FunctionReturnType<typeof api.vault.list>;
type VaultItem = VaultPage["items"][number];

async function sealSynthetic(user: TestUser, payload: Record<string, string>): Promise<Envelope> {
  const dataKey = await generateAESKey();
  const ciphertext = await encryptWithAES(dataKey, JSON.stringify(payload));
  const wrappedKey = await wrapAESKeyWithRSA(dataKey, await importPublicKey(user.publicKey!));
  return { ciphertext, wrappedKey };
}

async function openSynthetic(user: TestUser, item: Envelope) {
  const dataKey = await unwrapAESKeyWithRSA(item.wrappedKey, user.privateKey!);
  return JSON.parse(await decryptWithAES(dataKey, item.ciphertext));
}

async function errorData(fn: () => Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    let data: unknown = (err as ConvexError<string>).data;
    while (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        break;
      }
    }
    return data as Record<string, unknown>;
  }
  throw new Error("Expected ConvexError to be thrown");
}

describe("Private vault", () => {
  let t: TestConvex<typeof schema>;
  let alice: TestUser;
  let bob: TestUser;
  let envelope: Envelope;

  function putArgs(
    user: TestUser,
    overrides: Partial<{
      ref: string;
      expectedRevision: number;
      ownerId: string;
      publicKey: string;
      ciphertext: string;
      wrappedKey: string;
    }> = {},
  ) {
    return {
      ref: crypto.randomUUID(),
      expectedRevision: 0,
      ownerId: user.userId as string,
      publicKey: user.publicKey!,
      ...envelope,
      ...overrides,
    };
  }

  async function getItem(user: TestUser, ref: string): Promise<VaultItem> {
    const item = await user.asUser.query(vault.get, { ref });
    if (!item) throw new Error(`no vault item for ${ref}`);
    return item;
  }

  async function listAll(user: TestUser): Promise<{ items: VaultItem[]; pages: number[] }> {
    const items: VaultItem[] = [];
    const pages: number[] = [];
    let cursor: string | null = null;
    do {
      const page: VaultPage = await user.asUser.query(vault.list, { cursor });
      items.push(...page.items);
      pages.push(page.items.length);
      cursor = page.cursor;
    } while (cursor !== null);
    return { items, pages };
  }

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);

    [alice, bob] = (await getTestUsers(t, 2)) as [TestUser, TestUser];
    envelope = await sealSynthetic(alice, { kind: "api", token: "synthetic-token-not-real" });
    vi.mocked(checkRateLimit).mockClear();
  });

  afterEach(() => {
    mockBilling.reset();
  });

  describe("authentication", () => {
    test("rejects anonymous callers on every function", async () => {
      const ref = crypto.randomUUID();
      await expectConvexError(() => t.query(vault.list, { cursor: null }), ErrorCode.UNAUTHORIZED);
      await expectConvexError(() => t.query(vault.get, { ref }), ErrorCode.UNAUTHORIZED);
      await expectConvexError(
        () => t.mutation(vault.put, putArgs(alice, { ref })),
        ErrorCode.UNAUTHORIZED,
      );
      await expectConvexError(
        () => t.mutation(vault.remove, { ref, expectedRevision: 1 }),
        ErrorCode.UNAUTHORIZED,
      );
    });
  });

  describe("create, read, update, delete", () => {
    test("an empty vault lists nothing and get returns null", async () => {
      expect(await alice.asUser.query(vault.list, { cursor: null })).toEqual({
        items: [],
        cursor: null,
      });
      expect(await alice.asUser.query(vault.get, { ref: crypto.randomUUID() })).toBeNull();
    });

    test("creates at revision 1 and round-trips the envelope opaquely", async () => {
      const args = putArgs(alice);
      const created = await alice.asUser.mutation(vault.put, args);

      expect(created.revision).toBe(1);
      expect(typeof created.updatedAt).toBe("number");

      const item = await getItem(alice, args.ref);
      expect(item).toEqual({
        ref: args.ref,
        revision: 1,
        updatedAt: created.updatedAt,
        ciphertext: envelope.ciphertext,
        wrappedKey: envelope.wrappedKey,
      });
      expect(item).not.toHaveProperty("ownerId");
      expect(await openSynthetic(alice, item)).toEqual({
        kind: "api",
        token: "synthetic-token-not-real",
      });
    });

    test("updates increment the revision and keep the reference", async () => {
      const args = putArgs(alice);
      await alice.asUser.mutation(vault.put, args);

      const next = await sealSynthetic(alice, { kind: "api", token: "synthetic-token-v2" });
      const updated = await alice.asUser.mutation(vault.put, {
        ...args,
        ...next,
        expectedRevision: 1,
      });
      expect(updated.revision).toBe(2);

      const item = await getItem(alice, args.ref);
      expect(item.ref).toBe(args.ref);
      expect(item.revision).toBe(2);
      expect(await openSynthetic(alice, item)).toEqual({
        kind: "api",
        token: "synthetic-token-v2",
      });

      const { items } = await listAll(alice);
      expect(items.map((i) => i.ref)).toEqual([args.ref]);
    });

    test("remove deletes the item at the expected revision", async () => {
      const args = putArgs(alice);
      await alice.asUser.mutation(vault.put, args);

      expect(
        await alice.asUser.mutation(vault.remove, { ref: args.ref, expectedRevision: 1 }),
      ).toEqual({ success: true });
      expect(await alice.asUser.query(vault.get, { ref: args.ref })).toBeNull();
      await expectConvexError(
        () => alice.asUser.mutation(vault.remove, { ref: args.ref, expectedRevision: 1 }),
        ErrorCode.SECRET_NOT_FOUND,
      );
    });

    test("rate limits writes and deletes", async () => {
      const args = putArgs(alice);
      await alice.asUser.mutation(vault.put, args);
      await alice.asUser.mutation(vault.remove, { ref: args.ref, expectedRevision: 1 });

      const types = vi.mocked(checkRateLimit).mock.calls.map((call) => call[1]);
      expect(types).toEqual(["write", "delete"]);
    });

    test("a rate-limited write stores nothing", async () => {
      vi.mocked(checkRateLimit).mockRejectedValueOnce(
        new ConvexError({ code: ErrorCode.RATE_LIMIT_EXCEEDED, message: "Too many requests" }),
      );
      const args = putArgs(alice);

      await expectConvexError(
        () => alice.asUser.mutation(vault.put, args),
        ErrorCode.RATE_LIMIT_EXCEEDED,
      );
      expect(await alice.asUser.query(vault.get, { ref: args.ref })).toBeNull();
    });
  });

  describe("optimistic concurrency", () => {
    test("rejects a second create for the same reference", async () => {
      const args = putArgs(alice);
      await alice.asUser.mutation(vault.put, args);

      const data = await errorData(() => alice.asUser.mutation(vault.put, args));
      expect(data.code).toBe(ErrorCode.INVALID_RESOURCE_STATE);
      expect(data.currentRevision).toBe(1);
    });

    test("rejects stale and future revisions without changing the item", async () => {
      const args = putArgs(alice);
      await alice.asUser.mutation(vault.put, args);
      await alice.asUser.mutation(vault.put, { ...args, expectedRevision: 1 });

      for (const expectedRevision of [1, 3, 99]) {
        await expectConvexError(
          () => alice.asUser.mutation(vault.put, { ...args, expectedRevision }),
          ErrorCode.INVALID_RESOURCE_STATE,
        );
        await expectConvexError(
          () => alice.asUser.mutation(vault.remove, { ref: args.ref, expectedRevision }),
          ErrorCode.INVALID_RESOURCE_STATE,
        );
      }

      expect((await getItem(alice, args.ref)).revision).toBe(2);
    });

    test("an update for a missing reference is not found", async () => {
      await expectConvexError(
        () => alice.asUser.mutation(vault.put, putArgs(alice, { expectedRevision: 1 })),
        ErrorCode.SECRET_NOT_FOUND,
      );
    });

    test("a writer that lost a race with a delete cannot resurrect the item", async () => {
      const args = putArgs(alice);
      await alice.asUser.mutation(vault.put, args);
      await alice.asUser.mutation(vault.remove, { ref: args.ref, expectedRevision: 1 });

      await expectConvexError(
        () => alice.asUser.mutation(vault.put, { ...args, expectedRevision: 1 }),
        ErrorCode.SECRET_NOT_FOUND,
      );
      expect(await alice.asUser.query(vault.get, { ref: args.ref })).toBeNull();
    });
  });

  describe("cross-user isolation", () => {
    let aliceArgs: ReturnType<typeof putArgs>;

    beforeEach(async () => {
      aliceArgs = putArgs(alice);
      await alice.asUser.mutation(vault.put, aliceArgs);
    });

    test("Bob cannot read or list Alice's items", async () => {
      expect(await bob.asUser.query(vault.get, { ref: aliceArgs.ref })).toBeNull();
      expect(await bob.asUser.query(vault.list, { cursor: null })).toEqual({
        items: [],
        cursor: null,
      });
    });

    test("Bob cannot write into Alice's vault by naming her as owner", async () => {
      await expectConvexError(
        () =>
          bob.asUser.mutation(vault.put, {
            ...aliceArgs,
            expectedRevision: 1,
            ownerId: alice.userId,
            publicKey: alice.publicKey!,
          }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () =>
          bob.asUser.mutation(vault.put, {
            ...putArgs(bob),
            ownerId: alice.userId,
          }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });

    test("Bob cannot update or remove Alice's item through its reference", async () => {
      await expectConvexError(
        () =>
          bob.asUser.mutation(vault.put, {
            ...putArgs(bob),
            ref: aliceArgs.ref,
            expectedRevision: 1,
          }),
        ErrorCode.SECRET_NOT_FOUND,
      );
      await expectConvexError(
        () => bob.asUser.mutation(vault.remove, { ref: aliceArgs.ref, expectedRevision: 1 }),
        ErrorCode.SECRET_NOT_FOUND,
      );

      const item = await getItem(alice, aliceArgs.ref);
      expect(item.revision).toBe(1);
      expect(item.ciphertext).toBe(envelope.ciphertext);
    });

    test("references are scoped per owner", async () => {
      const bobEnvelope = await sealSynthetic(bob, { kind: "note", body: "synthetic-bob" });
      await bob.asUser.mutation(vault.put, {
        ...putArgs(bob),
        ...bobEnvelope,
        ref: aliceArgs.ref,
      });

      const aliceItem = await getItem(alice, aliceArgs.ref);
      const bobItem = await getItem(bob, aliceArgs.ref);
      expect(aliceItem.ciphertext).toBe(envelope.ciphertext);
      expect(bobItem.ciphertext).toBe(bobEnvelope.ciphertext);
      expect(await openSynthetic(bob, bobItem)).toEqual({ kind: "note", body: "synthetic-bob" });
    });
  });

  describe("key binding", () => {
    test("rejects another user's public key", async () => {
      await expectConvexError(
        () => alice.asUser.mutation(vault.put, putArgs(alice, { publicKey: bob.publicKey! })),
        ErrorCode.INVALID_OPERATION,
      );
    });

    test("rejects a rotated-out public key", async () => {
      const oldPublicKey = alice.publicKey!;
      const rotated = await createUserKeys("synthetic-rotation-password");
      await alice.asUser.mutation(api.userKey.rotateUserKeys, {
        newPublicKey: rotated.publicKey,
        newEncryptedPrivateKey: rotated.encryptedPrivateKey,
        newSalt: rotated.salt,
        rewrappedShares: [],
        rewrappedOwnedProjects: [],
      });

      const args = putArgs(alice, { publicKey: oldPublicKey });
      await expectConvexError(
        () => alice.asUser.mutation(vault.put, args),
        ErrorCode.INVALID_OPERATION,
      );
      expect(await alice.asUser.query(vault.get, { ref: args.ref })).toBeNull();

      const created = await alice.asUser.mutation(vault.put, {
        ...args,
        publicKey: rotated.publicKey,
      });
      expect(created.revision).toBe(1);
    });

    test("rejects users without keys", async () => {
      const now = Date.now();
      const created = await t.run(async (ctx) =>
        ctx.runMutation(components.betterAuth.adapter.create, {
          input: {
            model: "user",
            data: {
              email: "keyless@withrelic.com",
              name: "keyless",
              createdAt: now,
              updatedAt: now,
              hasPro: false,
              emailVerified: true,
            },
          },
        }),
      );
      const keylessId = (
        typeof created === "string" ? created : (created as { _id: string })._id
      ) as string;
      const keyless = t.withIdentity({ subject: keylessId });

      await expectConvexError(
        () => keyless.mutation(vault.put, putArgs(alice, { ownerId: keylessId, publicKey: "" })),
        ErrorCode.INVALID_OPERATION,
      );
    });
  });

  describe("input validation", () => {
    test("accepts ciphertext at the size limit and rejects anything larger", async () => {
      const atLimit = "A".repeat(MAX_CIPHERTEXT_LENGTH);
      await alice.asUser.mutation(vault.put, putArgs(alice, { ciphertext: atLimit }));

      await expectConvexError(
        () =>
          alice.asUser.mutation(
            vault.put,
            putArgs(alice, { ciphertext: "A".repeat(MAX_CIPHERTEXT_LENGTH + 4) }),
          ),
        ErrorCode.INVALID_ARGUMENTS,
        "ciphertext",
      );
    });

    test.each([
      ["empty", ""],
      ["not base64", "synthetic plaintext!"],
      ["bad padding length", "QUJD="],
      ["padding in the middle", "QQ==QUJD"],
    ])("rejects ciphertext that is %s", async (_label, ciphertext) => {
      await expectConvexError(
        () => alice.asUser.mutation(vault.put, putArgs(alice, { ciphertext })),
        ErrorCode.INVALID_ARGUMENTS,
        "ciphertext",
      );
    });

    test("rejects wrapped keys that do not match an RSA-2048 wrapped AES key", async () => {
      const bad = [
        "",
        envelope.wrappedKey.slice(0, -4),
        `${envelope.wrappedKey}AAAA`,
        `${envelope.wrappedKey.slice(0, -3)}!==`,
        "A".repeat(344),
      ];
      for (const wrappedKey of bad) {
        await expectConvexError(
          () => alice.asUser.mutation(vault.put, putArgs(alice, { wrappedKey })),
          ErrorCode.INVALID_ARGUMENTS,
          "wrapped key",
        );
      }
    });

    test("rejects references that are not lowercase UUID v4", async () => {
      const bad = [
        "",
        "my-credential",
        "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
        crypto.randomUUID().toUpperCase(),
        `${crypto.randomUUID()} `,
      ];
      for (const ref of bad) {
        await expectConvexError(
          () => alice.asUser.mutation(vault.put, putArgs(alice, { ref })),
          ErrorCode.INVALID_ARGUMENTS,
          "reference",
        );
        await expectConvexError(
          () => alice.asUser.query(vault.get, { ref }),
          ErrorCode.INVALID_ARGUMENTS,
        );
        await expectConvexError(
          () => alice.asUser.mutation(vault.remove, { ref, expectedRevision: 1 }),
          ErrorCode.INVALID_ARGUMENTS,
        );
      }
    });

    test("rejects negative, fractional and non-finite revisions", async () => {
      for (const expectedRevision of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        await expectConvexError(
          () => alice.asUser.mutation(vault.put, putArgs(alice, { expectedRevision })),
          ErrorCode.INVALID_ARGUMENTS,
          "revision",
        );
      }
    });

    test("errors never echo submitted values", async () => {
      const marker = "c3ludGhldGljLXNlY3JldA";
      const cases = [
        putArgs(alice, { ciphertext: `${marker}!!` }),
        putArgs(alice, { wrappedKey: marker }),
        putArgs(alice, { ref: marker }),
        putArgs(alice, { publicKey: marker }),
        putArgs(alice, { ownerId: marker }),
      ];
      for (const args of cases) {
        const data = await errorData(() => alice.asUser.mutation(vault.put, args));
        expect(JSON.stringify(data)).not.toContain(marker);
        expect(JSON.stringify(data)).not.toContain(envelope.ciphertext);
      }
    });
  });

  describe("pagination", () => {
    test("pages are bounded and cover every item exactly once", async () => {
      const total = PAGE_SIZE * 2 + 7;
      const refs = new Set<string>();
      for (let i = 0; i < total; i++) {
        const args = putArgs(alice);
        refs.add(args.ref);
        await alice.asUser.mutation(vault.put, args);
      }
      await bob.asUser.mutation(vault.put, putArgs(bob));

      const { items, pages } = await listAll(alice);
      expect(pages).toEqual([PAGE_SIZE, PAGE_SIZE, 7]);
      expect(items).toHaveLength(total);
      expect(new Set(items.map((i) => i.ref))).toEqual(refs);
    });
  });
});
