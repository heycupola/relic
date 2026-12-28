/// <reference types="vite/client" />

import { ConvexError } from "convex/values";
import type { convexTest } from "convex-test";
import { expect } from "vitest";
import { components } from "../convex/_generated/api";
import type { Id as BetterAuthId } from "../convex/betterAuth/_generated/dataModel";
import type { EmailData } from "../convex/lib/emails/data";
import type { ErrorCode } from "../convex/lib/errors";

// Re-export from setup-modules to avoid circular import / TDZ.
// setup-modules has ZERO convex imports so it initializes before any convex code runs.
export { betterAuthModules, mockBilling, modules } from "./setup-modules";

/** Puts a user on the given plan, both locally and in the mocked Autumn account. */
export async function setPlan(
  t: ReturnType<typeof convexTest>,
  userId: BetterAuthId<"user">,
  plan: "pro" | "free",
) {
  const { mockBilling } = await import("./setup-modules");
  mockBilling.setPro(userId, plan === "pro");
  await t.run(async (ctx) => {
    await ctx.runMutation(
      plan === "pro"
        ? components.betterAuth.user.upgradeToPro
        : components.betterAuth.user.downgradeToFree,
      { userId },
    );
  });
}

export type QueuedEmail = { userId: string; to: string; data: EmailData };

/** The emails that were queued so far, oldest first. */
export async function listEmails(t: Pick<ReturnType<typeof convexTest>, "run">) {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((job) => job.name.startsWith("emails"))
    .map((job) => job.args[0] as QueuedEmail);
}

export interface TestUser {
  userId: BetterAuthId<"user">;
  email: string;
  asUser: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>;
  publicKey?: string;
  privateKey?: CryptoKey;
  encryptedPrivateKey?: string;
  salt?: string;
  password?: string;
  masterKey?: CryptoKey;
}

export function randomString(length = 6) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export const createTestUser = async (
  t: ReturnType<typeof convexTest>,
  args: {
    hasKeys: boolean;
    email?: string;
  },
): Promise<TestUser> => {
  const name = "name".concat(randomString());
  const email = args.email ?? name.concat("@withrelic.com");

  const now = Date.now();
  const userId = await t.run(async (ctx) => {
    const result = await ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: "user",
        data: {
          email,
          name,
          createdAt: now,
          updatedAt: now,
          hasPro: false,
          emailVerified: true,
        },
      },
    });

    type WithId = { _id?: string; id?: string };

    const id =
      typeof result === "string"
        ? result
        : ((result as WithId)._id ?? (result as WithId).id ?? result);

    return id as BetterAuthId<"user">;
  });

  const asUser = t.withIdentity({
    subject: userId,
    email,
    name,
  });

  if (args.hasKeys) {
    const password = "password".concat(randomString());

    const { createUserKeys, decryptPrivateKeyWithPassword, deriveKeyFromPassword } =
      await import("@repo/crypto");
    const { encryptedPrivateKey, publicKey, salt } = await createUserKeys(password);

    await asUser.mutation(components.betterAuth.user.setKeysAndSalt, {
      userId,
      publicKey,
      encryptedPrivateKey,
      salt,
    });

    const masterKey = await deriveKeyFromPassword(password, salt);
    const privateKey = await decryptPrivateKeyWithPassword(encryptedPrivateKey, password, salt);

    return {
      asUser,
      email,
      userId,
      encryptedPrivateKey,
      password,
      masterKey,
      publicKey,
      salt,
      privateKey,
    };
  } else {
    return {
      asUser,
      email,
      userId,
    };
  }
};

export async function getTestUsers(
  t: ReturnType<typeof convexTest>,
  count = 10,
): Promise<TestUser[]> {
  const testUsers: TestUser[] = [];

  for (let i = 0; i < count; i++) {
    const user = await createTestUser(t, { hasKeys: true });

    testUsers.push(user);
  }

  // The suites model people who already work together, so everyone here has allowed everyone else.
  // `key-lookup.test.ts` covers accounts that haven't.
  await t.run(async (ctx) => {
    for (const { userId } of testUsers) {
      for (const other of testUsers) {
        if (other.userId === userId) continue;
        await ctx.db.insert("allowedKeyLookup", {
          userId,
          email: other.email.toLowerCase(),
          createdAt: Date.now(),
        });
      }
    }
  });

  return testUsers;
}

export const expectConvexError = async (
  fn: () => Promise<unknown>,
  expectedCode: ErrorCode,
  expectedMessage?: string,
  expectedData?: Record<string, unknown>,
) => {
  try {
    await fn();
    throw new Error("Expected ConvexError to be thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);

    if (err instanceof ConvexError) {
      // Handle double-encoded JSON from component errors
      // This can happen when errors propagate through component boundaries
      let errorData = err.data;
      while (typeof errorData === "string") {
        try {
          errorData = JSON.parse(errorData);
        } catch {
          break;
        }
      }

      expect(errorData.code).toBe(expectedCode);

      if (expectedMessage) {
        expect(errorData.message).toContain(expectedMessage);
      }
      if (expectedData) expect(errorData).toMatchObject(expectedData);
    }
  }
};
