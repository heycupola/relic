import { createUserKeys } from "@repo/crypto";
import {
  createDeviceLinkKeys,
  deviceLinkCode,
  generateRecoveryCode,
  isKeyPair,
  openFromDevice,
  sealForDevice,
  unwrapWithPasskey,
  unwrapWithRecoveryCode,
  wrapWithPasskey,
  wrapWithRecoveryCode,
} from "@repo/crypto/unlock";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import authSchema from "../convex/betterAuth/schema";
import { hashKey } from "../convex/lib/crypto";
import { ErrorCode } from "../convex/lib/errors";
import { checkRateLimit } from "../convex/lib/rateLimit";
import { EmailKind } from "../convex/lib/types";
import schema from "../convex/schema";
import {
  betterAuthModules,
  createTestUser,
  expectConvexError,
  listEmails,
  modules,
  type TestUser,
} from "./setup";

const MINUTE_MS = 60_000;

let t: TestConvex<typeof schema>;
let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.mocked(checkRateLimit).mockClear();
  t = convexTest(schema, modules);
  t.registerComponent("betterAuth", authSchema, betterAuthModules);
  alice = await createTestUser(t, { hasKeys: true });
  bob = await createTestUser(t, { hasKeys: true });
});

afterEach(() => {
  vi.useRealTimers();
});

const copies = () => t.run((ctx) => ctx.db.query("unlockMethod").collect());
const links = () => t.run((ctx) => ctx.db.query("deviceLink").collect());
const emailsOf = async (kind: EmailKind) =>
  (await listEmails(t)).filter(({ data }) => data.kind === kind);

/** What the account's activity log shows, oldest first. */
async function activityOf(user: TestUser) {
  const { page } = await user.asUser.query(api.actionLog.loadUserActionLogs, {
    paginationOpts: { numItems: 50, cursor: null },
  });
  return page.reverse().map(({ action, metadata }) => ({ action, metadata }));
}

async function addPasskey(user: TestUser, credentialID: string, name: string | null = "Laptop") {
  await t.run((ctx) =>
    ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: "passkey",
        data: {
          userId: user.userId,
          credentialID,
          name,
          publicKey: "AAAA",
          counter: 0,
          deviceType: "multiDevice",
          backedUp: true,
        },
      },
    }),
  );
}

async function recoveryCopy(user: TestUser) {
  const code = await generateRecoveryCode();
  return { code, copy: await wrapWithRecoveryCode(user.privateKey!, user.publicKey!, code) };
}

const passkeyCopy = (user: TestUser, prf = crypto.getRandomValues(new Uint8Array(32))) =>
  wrapWithPasskey(user.privateKey!, user.publicKey!, prf);

describe("recovery code", () => {
  test("opens the account from what the server stores, and a new one replaces it", async () => {
    const first = await recoveryCopy(alice);
    const saved = await alice.asUser.mutation(api.unlockMethod.saveRecoveryCode, first.copy);
    expect(saved.replaced).toBe(false);

    const second = await recoveryCopy(alice);
    const again = await alice.asUser.mutation(api.unlockMethod.saveRecoveryCode, second.copy);
    expect(again.replaced).toBe(true);

    const listed = await alice.asUser.query(api.unlockMethod.list, {});
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: again.id, kind: "recovery_code" });
    const opened = await unwrapWithRecoveryCode(listed[0]!, alice.publicKey!, second.code);
    expect(await isKeyPair(opened, alice.publicKey!)).toBe(true);
    await expect(
      unwrapWithRecoveryCode(listed[0]!, alice.publicKey!, first.code),
    ).rejects.toMatchObject({ code: "WRONG_KEY" });
  });

  test("each change is logged and emailed to the owner", async () => {
    await alice.asUser.mutation(
      api.unlockMethod.saveRecoveryCode,
      (await recoveryCopy(alice)).copy,
    );
    const { id } = await alice.asUser.mutation(
      api.unlockMethod.saveRecoveryCode,
      (await recoveryCopy(alice)).copy,
    );
    await alice.asUser.mutation(api.unlockMethod.remove, { id });

    expect((await activityOf(alice)).map((entry) => entry.action)).toEqual([
      "user.recovery_code_created",
      "user.recovery_code_replaced",
      "user.recovery_code_removed",
    ]);
    expect(await emailsOf(EmailKind.RecoveryCodeChanged)).toMatchObject(
      ["created", "replaced", "removed"].map((change) => ({ to: alice.email, data: { change } })),
    );
    expect(await activityOf(bob)).toEqual([]);
    expect(await copies()).toEqual([]);
  });

  test("a copy of other keys, or of something else, is refused", async () => {
    const { copy } = await recoveryCopy(alice);
    const save = (args: typeof copy, user = alice) =>
      user.asUser.mutation(api.unlockMethod.saveRecoveryCode, args);
    await expectConvexError(() => save(copy, bob), ErrorCode.INVALID_OPERATION);
    await expectConvexError(
      () => save({ ...copy, wrappedPrivateKey: "x" }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expectConvexError(
      () => save({ ...copy, wrappedPrivateKey: "A".repeat(500_000) }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expectConvexError(() => save({ ...copy, salt: "short" }), ErrorCode.INVALID_ARGUMENTS);
    const keyless = await createTestUser(t, { hasKeys: false });
    await expectConvexError(() => save(copy, keyless), ErrorCode.INVALID_OPERATION);
    expect(await copies()).toEqual([]);
    expect(await listEmails(t)).toEqual([]);
  });
});

describe("passkey", () => {
  test("opens the account once it is one of the caller's sign-in passkeys", async () => {
    const prf = crypto.getRandomValues(new Uint8Array(32));
    const copy = await passkeyCopy(alice, prf);
    const save = (credentialId: string) =>
      alice.asUser.mutation(api.unlockMethod.savePasskey, { ...copy, credentialId });

    await addPasskey(bob, "bob-cred");
    for (const credentialId of ["unknown", "bob-cred", "", "x".repeat(1401)]) {
      await expectConvexError(() => save(credentialId), ErrorCode.INVALID_ARGUMENTS);
    }
    expect(await copies()).toEqual([]);

    await addPasskey(alice, "alice-cred");
    await save("alice-cred");
    const [listed] = await alice.asUser.query(api.unlockMethod.list, {});
    expect(listed).toMatchObject({ kind: "passkey", credentialId: "alice-cred" });
    const opened = await unwrapWithPasskey(listed!, alice.publicKey!, prf);
    expect(await isKeyPair(opened, alice.publicKey!)).toBe(true);
  });

  test("is logged by name, emailed when added, and saved once per credential", async () => {
    await addPasskey(alice, "named", "Work laptop");
    await addPasskey(alice, "unnamed", null);
    const save = async (credentialId: string) =>
      await alice.asUser.mutation(api.unlockMethod.savePasskey, {
        ...(await passkeyCopy(alice)),
        credentialId,
      });
    await save("named");
    const { id } = await save("named");
    expect(await copies()).toHaveLength(1);
    await save("unnamed");
    await alice.asUser.mutation(api.unlockMethod.remove, { id });

    expect(await activityOf(alice)).toEqual([
      { action: "user.passkey_unlock_added", metadata: { passkeyName: "Work laptop" } },
      { action: "user.passkey_unlock_added", metadata: { passkeyName: "Work laptop" } },
      { action: "user.passkey_unlock_added", metadata: { passkeyName: "Passkey" } },
      { action: "user.passkey_unlock_removed", metadata: { passkeyName: "Work laptop" } },
    ]);
    expect((await emailsOf(EmailKind.PasskeyUnlockAdded)).map(({ to }) => to)).toEqual(
      Array(3).fill(alice.email),
    );
  });

  test("twenty of them still leave room for a recovery code, and list shows them all", async () => {
    const copy = await passkeyCopy(alice);
    await addPasskey(alice, "one-more");
    await t.run(async (ctx) => {
      for (let i = 0; i < 20; i++) {
        await ctx.db.insert("unlockMethod", {
          ...copy,
          userId: alice.userId,
          kind: "passkey",
          credentialId: `cred-${i}`,
          createdAt: Date.now(),
        });
      }
    });
    await alice.asUser.mutation(
      api.unlockMethod.saveRecoveryCode,
      (await recoveryCopy(alice)).copy,
    );
    const listed = await alice.asUser.query(api.unlockMethod.list, {});
    expect(listed).toHaveLength(21);
    expect(listed.some((row) => row.kind === "recovery_code")).toBe(true);
    await expectConvexError(
      () =>
        alice.asUser.mutation(api.unlockMethod.savePasskey, { ...copy, credentialId: "one-more" }),
      ErrorCode.INVALID_ARGUMENTS,
    );
  });
});

describe("another device", () => {
  const ask = async (user = alice, deviceName = "new laptop") => {
    const keys = await createDeviceLinkKeys(user.publicKey!);
    const link = await user.asUser.mutation(api.deviceLink.request, {
      publicKey: keys.publicKey,
      deviceName,
    });
    return { keys, ...link };
  };
  const seal = (user: TestUser, publicKey: string) =>
    sealForDevice(user.privateKey!, user.publicKey!, publicKey);

  test("gets the key end to end, and the request is gone afterwards", async () => {
    const { keys, id } = await ask();
    const [pending] = await alice.asUser.query(api.deviceLink.listPending, {});
    expect(pending).toMatchObject({ id, deviceName: "new laptop" });
    expect(await deviceLinkCode(pending!.publicKey, alice.publicKey!)).toBe(keys.code);
    expect(await alice.asUser.query(api.deviceLink.get, { id })).toEqual({ status: "pending" });

    await alice.asUser.mutation(api.deviceLink.approve, {
      id,
      sealedPrivateKey: await seal(alice, pending!.publicKey),
    });
    const answer = await alice.asUser.query(api.deviceLink.get, { id });
    expect(answer?.status).toBe("approved");
    const opened = await openFromDevice(answer!.sealedPrivateKey!, alice.publicKey!, keys);
    expect(await isKeyPair(opened, alice.publicKey!)).toBe(true);
    expect(await alice.asUser.query(api.deviceLink.listPending, {})).toEqual([]);

    await alice.asUser.mutation(api.deviceLink.finish, { id });
    await alice.asUser.mutation(api.deviceLink.finish, { id });
    expect(await links()).toEqual([]);
    expect(await activityOf(alice)).toEqual([
      { action: "user.device_unlocked", metadata: { deviceName: "new laptop" } },
    ]);
    expect(await emailsOf(EmailKind.DeviceUnlocked)).toMatchObject([
      { to: alice.email, data: { deviceName: "new laptop" } },
    ]);
  });

  test("is answered once, and a denial sends no key and no email", async () => {
    const { keys, id } = await ask();
    const sealedPrivateKey = await seal(alice, keys.publicKey);
    await expectConvexError(
      () => alice.asUser.mutation(api.deviceLink.approve, { id, sealedPrivateKey: "x.y" }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await alice.asUser.mutation(api.deviceLink.deny, { id });
    await expectConvexError(
      () => alice.asUser.mutation(api.deviceLink.approve, { id, sealedPrivateKey }),
      ErrorCode.INVALID_OPERATION,
    );
    expect(await alice.asUser.query(api.deviceLink.get, { id })).toEqual({ status: "denied" });
    expect(await listEmails(t)).toEqual([]);
    expect(await activityOf(alice)).toEqual([]);
  });

  test("can't be approved, denied or read after ten minutes", async () => {
    const { keys, id, expiresAt } = await ask();
    const answered = await ask();
    await alice.asUser.mutation(api.deviceLink.approve, {
      id: answered.id,
      sealedPrivateKey: await seal(alice, answered.keys.publicKey),
    });
    expect(expiresAt).toBe(Date.now() + 10 * MINUTE_MS);
    vi.setSystemTime(expiresAt);

    expect(await alice.asUser.query(api.deviceLink.get, { id: answered.id })).toBeNull();
    expect(await alice.asUser.query(api.deviceLink.listPending, {})).toEqual([]);
    const sealedPrivateKey = await seal(alice, keys.publicKey);
    await expectConvexError(
      () => alice.asUser.mutation(api.deviceLink.approve, { id, sealedPrivateKey }),
      ErrorCode.REQUEST_NOT_FOUND,
    );
    await expectConvexError(
      () => alice.asUser.mutation(api.deviceLink.deny, { id }),
      ErrorCode.REQUEST_NOT_FOUND,
    );
  });

  test("a request is deleted at its expiry, which also refreshes cached queries", async () => {
    const { id, expiresAt } = await ask();
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter((job) => job.name.includes("_expire"))).toMatchObject([
      { scheduledTime: expiresAt, args: [{ id }] },
    ]);
    await t.mutation(internal.deviceLink._expire, { id });
    await t.mutation(internal.deviceLink._expire, { id });
    expect(await links()).toEqual([]);

    await ask();
    vi.setSystemTime(expiresAt - 1);
    expect(await t.mutation(internal.deviceLink._purgeExpired, {})).toEqual({ deleted: 0 });
    vi.setSystemTime(expiresAt);
    expect(await t.mutation(internal.deviceLink._purgeExpired, {})).toEqual({ deleted: 1 });
  });

  test("abandoned requests make room for new ones", async () => {
    const first = await ask();
    for (let i = 0; i < 5; i++) await ask();
    const pending = await alice.asUser.query(api.deviceLink.listPending, {});
    expect(pending).toHaveLength(5);
    expect(pending.map((row) => row.id)).not.toContain(first.id);
    expect(await alice.asUser.query(api.deviceLink.get, { id: first.id })).toBeNull();
  });

  test("a device name is one short line of whole characters", async () => {
    await ask(alice, `  \u202Eevil\nname ${"😀".repeat(80)}`);
    await ask(alice, " \u200B ");
    const names = (await alice.asUser.query(api.deviceLink.listPending, {})).map(
      (row) => row.deviceName,
    );
    expect(names[0]).toBe("Unknown device");
    expect(names[1]).toMatch(/^evilname 😀+$/u);
    expect([...names[1]!]).toHaveLength(64);
  });

  test("a malformed key, or an account without keys, can't ask", async () => {
    await expectConvexError(
      () =>
        alice.asUser.mutation(api.deviceLink.request, { publicKey: "AAAA", deviceName: "laptop" }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    const keyless = await createTestUser(t, { hasKeys: false });
    await expectConvexError(() => ask(keyless), ErrorCode.INVALID_OPERATION);
    expect(await links()).toEqual([]);
  });

  test("every call that writes is rate limited", async () => {
    const { id } = await ask();
    await alice.asUser.mutation(api.deviceLink.deny, { id });
    await alice.asUser.mutation(api.deviceLink.finish, { id });
    expect(vi.mocked(checkRateLimit).mock.calls.map(([, type]) => type)).toEqual([
      "write",
      "write",
      "write",
    ]);
  });
});

describe("who can reach the copies", () => {
  async function seedAlice() {
    const { publicKey } = await createDeviceLinkKeys(alice.publicKey!);
    const { id: linkId } = await alice.asUser.mutation(api.deviceLink.request, {
      publicKey,
      deviceName: "laptop",
    });
    const { id: copyId } = await alice.asUser.mutation(
      api.unlockMethod.saveRecoveryCode,
      (await recoveryCopy(alice)).copy,
    );
    return { linkId, copyId, publicKey };
  }

  test("another account can't read, answer or delete them", async () => {
    const { linkId, copyId, publicKey } = await seedAlice();
    expect(await bob.asUser.query(api.unlockMethod.list, {})).toEqual([]);
    expect(await bob.asUser.query(api.deviceLink.listPending, {})).toEqual([]);
    expect(await bob.asUser.query(api.deviceLink.get, { id: linkId })).toBeNull();
    const sealedPrivateKey = await sealForDevice(bob.privateKey!, bob.publicKey!, publicKey);
    await expectConvexError(
      () => bob.asUser.mutation(api.deviceLink.approve, { id: linkId, sealedPrivateKey }),
      ErrorCode.REQUEST_NOT_FOUND,
    );
    await expectConvexError(
      () => bob.asUser.mutation(api.deviceLink.deny, { id: linkId }),
      ErrorCode.REQUEST_NOT_FOUND,
    );
    await expectConvexError(
      () => bob.asUser.mutation(api.unlockMethod.remove, { id: copyId }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await bob.asUser.mutation(api.deviceLink.finish, { id: linkId });
    expect(await copies()).toHaveLength(1);
    expect(await links()).toMatchObject([{ _id: linkId, status: "pending" }]);
  });

  test("nobody gets in without a session", async () => {
    const { linkId, copyId, publicKey } = await seedAlice();
    const { copy } = await recoveryCopy(alice);
    const sealedPrivateKey = await sealForDevice(alice.privateKey!, alice.publicKey!, publicKey);
    const calls: (() => Promise<unknown>)[] = [
      () => t.query(api.unlockMethod.list, {}),
      () => t.mutation(api.unlockMethod.saveRecoveryCode, copy),
      () => t.mutation(api.unlockMethod.savePasskey, { ...copy, credentialId: "c" }),
      () => t.mutation(api.unlockMethod.remove, { id: copyId }),
      () => t.mutation(api.deviceLink.request, { publicKey, deviceName: "x" }),
      () => t.query(api.deviceLink.get, { id: linkId }),
      () => t.query(api.deviceLink.listPending, {}),
      () => t.mutation(api.deviceLink.approve, { id: linkId, sealedPrivateKey }),
      () => t.mutation(api.deviceLink.deny, { id: linkId }),
      () => t.mutation(api.deviceLink.finish, { id: linkId }),
    ];
    for (const call of calls) await expectConvexError(call, ErrorCode.UNAUTHORIZED);
  });

  test("an API key with every scope gets the password copy only", async () => {
    await seedAlice();
    const token = "relic_synthetic";
    await t.run(async (ctx) => {
      await ctx.db.insert("apiKey", {
        userId: alice.userId,
        name: "CI",
        prefix: "relic_syn",
        hashedKey: await hashKey(token),
        scopes: ["secrets.read", "user.keys.read"],
        createdAt: Date.now(),
      });
      await ctx.runMutation(components.betterAuth.user.upgradeToPro, { userId: alice.userId });
    });
    const response = await t.fetch("/api/user/keys", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect(Object.keys(await response.json()).sort()).toEqual([
      "encryptedPrivateKey",
      "publicKey",
      "salt",
    ]);
  });
});

describe("a new master password", () => {
  const reset = (args: {
    resetWith?: "recovery_code" | "passkey" | "device";
    publicKey?: string;
  }) =>
    alice.asUser.mutation(api.userKey.updatePassword, {
      newEncryptedPrivateKey: "next",
      newSalt: "next",
      ...args,
    });

  test("the log and the email say how it was set, and the copies stay valid", async () => {
    const { code, copy } = await recoveryCopy(alice);
    await alice.asUser.mutation(api.unlockMethod.saveRecoveryCode, copy);
    await reset({});
    await reset({ resetWith: "recovery_code", publicKey: alice.publicKey });
    await reset({ resetWith: "device" });

    const changes = (await activityOf(alice)).filter(
      (entry) => entry.action === "user.password_changed",
    );
    expect(changes.map((entry) => entry.metadata?.resetWith)).toEqual([
      undefined,
      "recovery_code",
      "device",
    ]);
    expect(
      (await emailsOf(EmailKind.PasswordChanged)).map(
        ({ data }) => (data as { resetWith?: string }).resetWith,
      ),
    ).toEqual([undefined, "recovery_code", "device"]);
    const [listed] = await alice.asUser.query(api.unlockMethod.list, {});
    const opened = await unwrapWithRecoveryCode(listed!, alice.publicKey!, code);
    expect(await isKeyPair(opened, alice.publicKey!)).toBe(true);
  });

  test("a client with the key from before a rotation can't overwrite the new one", async () => {
    await expectConvexError(
      () => reset({ resetWith: "device", publicKey: bob.publicKey }),
      ErrorCode.INVALID_OPERATION,
    );
    const user = await alice.asUser.query(api.user.getCurrentUser, {});
    expect(user.encryptedPrivateKey).toBe(alice.encryptedPrivateKey);
    expect(await listEmails(t)).toEqual([]);
  });
});

test("a key rotation deletes the copies, and says so", async () => {
  await addPasskey(alice, "alice-cred");
  await alice.asUser.mutation(api.unlockMethod.saveRecoveryCode, (await recoveryCopy(alice)).copy);
  await alice.asUser.mutation(api.unlockMethod.savePasskey, {
    ...(await passkeyCopy(alice)),
    credentialId: "alice-cred",
  });
  await bob.asUser.mutation(api.unlockMethod.saveRecoveryCode, (await recoveryCopy(bob)).copy);

  const rotate = async () => {
    const next = await createUserKeys("synthetic password");
    return await alice.asUser.mutation(api.userKey.rotateUserKeys, {
      newPublicKey: next.publicKey,
      newEncryptedPrivateKey: next.encryptedPrivateKey,
      newSalt: next.salt,
      rewrappedShares: [],
      rewrappedOwnedProjects: [],
    });
  };
  expect(await rotate()).toMatchObject({ success: true, removedCopies: 2 });
  expect(await rotate()).toMatchObject({ success: true, removedCopies: 0 });

  expect((await copies()).map((row) => row.userId)).toEqual([bob.userId]);
  expect(
    (await activityOf(alice))
      .filter((entry) => entry.action === "user.keys_rotated")
      .map((entry) => entry.metadata?.removedCopies),
  ).toEqual([2, 0]);
  expect((await emailsOf(EmailKind.PasswordChanged)).map(({ data }) => data)).toMatchObject([
    { removed: ["recovery_code", "passkey"] },
    { removed: [] },
  ]);
  // The old copy can't come back.
  const { copy } = await recoveryCopy(alice);
  await expectConvexError(
    () => alice.asUser.mutation(api.unlockMethod.saveRecoveryCode, copy),
    ErrorCode.INVALID_OPERATION,
  );
});

test("account deletion takes the copies, the requests and the device names along", async () => {
  const requestFor = async (user: TestUser): Promise<Id<"deviceLink">> => {
    const { publicKey } = await createDeviceLinkKeys(user.publicKey!);
    const { id } = await user.asUser.mutation(api.deviceLink.request, {
      publicKey,
      deviceName: "Alice's laptop",
    });
    return id;
  };
  const answered = await requestFor(alice);
  const [pending] = await alice.asUser.query(api.deviceLink.listPending, {});
  await alice.asUser.mutation(api.deviceLink.approve, {
    id: answered,
    sealedPrivateKey: await sealForDevice(alice.privateKey!, alice.publicKey!, pending!.publicKey),
  });
  await alice.asUser.mutation(api.unlockMethod.saveRecoveryCode, (await recoveryCopy(alice)).copy);
  const kept = await requestFor(bob);
  await bob.asUser.mutation(api.unlockMethod.saveRecoveryCode, (await recoveryCopy(bob)).copy);

  expect(await alice.asUser.action(api.user.deleteAccount, {})).toEqual({ success: true });

  expect((await copies()).map((row) => row.userId)).toEqual([bob.userId]);
  expect((await links()).map((row) => row._id)).toEqual([kept]);
  const logs = await t.run((ctx) => ctx.db.query("actionLog").collect());
  expect(logs.some((log) => log.action === "user.device_unlocked")).toBe(true);
  expect(JSON.stringify(logs)).not.toContain("laptop");
});
