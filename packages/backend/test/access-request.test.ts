import {
  createProjectKey,
  createUserKeys,
  decryptWithAES,
  encryptSecret,
  encryptWithAES,
  generateAESKey,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import {
  deleteAccessRequestsForProject,
  deleteAccessRequestsForRequester,
  effectiveStatus,
} from "../convex/accessRequest";
import {
  fingerprintPublicKey,
  GRANT_PURGE_BATCH_SIZE,
  MAX_PENDING_REQUESTS_PER_REQUESTER,
  MAX_REQUESTS_PER_REQUESTER_PER_DAY,
} from "../convex/lib/accessRequestSchema";
import { ErrorCode } from "../convex/lib/errors";
import { EmailKind, SecretValueType } from "../convex/lib/types";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  listEmails,
  mockBilling,
  modules,
  randomString,
  setPlan,
  type TestUser,
} from "./setup";

const accessRequest = api.accessRequest;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const SYNTHETIC = {
  DATABASE_URL: "postgres://synthetic:not-real@db.invalid:5432/app",
  STRIPE_SECRET_KEY: "sk_test_synthetic_not_a_real_key",
  UNRELATED_TOKEN: "synthetic-unrelated-token",
};

type RequestArgs = FunctionArgs<typeof api.accessRequest.create>;
type Summary = FunctionReturnType<typeof api.accessRequest.create>;
type FetchResult = FunctionReturnType<typeof api.accessRequest.fetchGrant>;
type Grant = Extract<FetchResult, { ok: true }>["grant"];
type ApprovalArgs = FunctionArgs<typeof api.accessRequest.approve>;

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

function expectNoSecretMaterial(value: unknown) {
  const json = JSON.stringify(value);
  for (const field of ["grant", "payload", "wrappedKey", "encryptedValue", "encryptedProjectKey"]) {
    expect(json).not.toContain(`"${field}"`);
  }
  for (const plaintext of Object.values(SYNTHETIC)) {
    expect(json).not.toContain(plaintext);
  }
}

async function openGrant(user: TestUser, grant: Grant) {
  const dataKey = await unwrapAESKeyWithRSA(grant.wrappedKey, user.privateKey!);
  return JSON.parse(await decryptWithAES(dataKey, grant.payload));
}

describe("Access requests", () => {
  let t: TestConvex<typeof schema>;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let projectId: Id<"project">;
  let projectKey: CryptoKey;
  let environmentId: Id<"environment">;
  let folderId: Id<"folder">;
  let secretIds: Record<keyof typeof SYNTHETIC, Id<"secret">>;

  async function createProject(owner: TestUser, name = `project-${randomString()}`) {
    const { encryptedProjectKey } = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey,
      name,
    });
    if (result.status !== "success" || !result.projectId) {
      throw new Error(`Project creation failed: ${result.message}`);
    }
    return {
      id: result.projectId as Id<"project">,
      key: await unwrapAESKeyWithRSA(encryptedProjectKey, owner.privateKey!),
    };
  }

  function requestArgs(overrides: Partial<RequestArgs> = {}): RequestArgs {
    return {
      projectId,
      environment: "production",
      folder: "api",
      keys: ["STRIPE_SECRET_KEY", "DATABASE_URL"],
      durationMs: HOUR_MS,
      reason: "Debug the webhook handler",
      ...overrides,
    };
  }

  async function fileRequest(overrides: Partial<RequestArgs> = {}): Promise<Summary> {
    return await bob.asUser.mutation(accessRequest.create, requestArgs(overrides));
  }

  /** What the owner's client does: decrypt the selection locally and seal it for the requester. */
  async function prepareApproval(
    requestId: string,
    options: { durationMs?: number; values?: Record<string, string> } = {},
  ): Promise<ApprovalArgs> {
    const review = await alice.asUser.query(accessRequest.getForReview, { requestId });
    const source = await alice.asUser.mutation(accessRequest.getApprovalSource, { requestId });
    const ownerProjectKey = await unwrapAESKeyWithRSA(
      source.encryptedProjectKey,
      alice.privateKey!,
    );
    const values: Record<string, string> = {};
    for (const secret of source.secrets) {
      values[secret.key] = await decryptWithAES(ownerProjectKey, secret.encryptedValue);
    }
    const now = Date.now();
    const expiresAt = now + (options.durationMs ?? HOUR_MS);
    const payload = {
      v: 1,
      kind: "relic.access-grant",
      requestId,
      projectId: review.request.projectId,
      environmentId: source.environmentId,
      folderId: source.folderId,
      requesterId: review.request.requester.id,
      approverId: alice.userId,
      recipientKeyFingerprint: review.request.recipientKeyFingerprint,
      projectKeyVersion: source.projectKeyVersion,
      issuedAt: now,
      expiresAt,
      values: options.values ?? values,
    };
    const dataKey = await generateAESKey();
    return {
      requestId,
      environmentId: source.environmentId,
      folderId: source.folderId ?? undefined,
      projectKeyVersion: source.projectKeyVersion,
      sourceFingerprint: source.sourceFingerprint,
      recipientKeyFingerprint: review.request.recipientKeyFingerprint,
      expiresAt,
      wrappedKey: await wrapAESKeyWithRSA(
        dataKey,
        await importPublicKey(review.requesterPublicKey!),
      ),
      payload: await encryptWithAES(dataKey, JSON.stringify(payload)),
    };
  }

  async function approvedRequest(overrides: Partial<RequestArgs> = {}): Promise<Summary> {
    const request = await fileRequest(overrides);
    await alice.asUser.mutation(accessRequest.approve, await prepareApproval(request.id));
    return request;
  }

  async function fetchGrant(user: TestUser, requestId: string): Promise<FetchResult> {
    return await user.asUser.mutation(accessRequest.fetchGrant, { requestId });
  }

  async function loadRow(requestId: Id<"accessRequest">) {
    return await t.run(async (ctx) => await ctx.db.get(requestId));
  }

  async function patchRow(requestId: Id<"accessRequest">, patch: Partial<Doc<"accessRequest">>) {
    await t.run(async (ctx) => {
      await ctx.db.patch(requestId, patch);
    });
  }

  async function grantRows(requestId: Id<"accessRequest">) {
    return await t.run(
      async (ctx) =>
        await ctx.db
          .query("accessGrant")
          .withIndex("by_request", (q) => q.eq("requestId", requestId))
          .collect(),
    );
  }

  /** Moves every deadline of a request (and its grant) into the past, as time passing would. */
  async function expire(requestId: Id<"accessRequest">) {
    const past = Date.now() - 1;
    await t.run(async (ctx) => {
      const row = await ctx.db.get(requestId);
      await ctx.db.patch(
        requestId,
        row?.status === "pending"
          ? { pendingUntil: past, openUntil: past }
          : { expiresAt: past, openUntil: past },
      );
      const grants = await ctx.db
        .query("accessGrant")
        .withIndex("by_request", (q) => q.eq("requestId", requestId))
        .collect();
      for (const grant of grants) await ctx.db.patch(grant._id, { expiresAt: past });
    });
  }

  async function setEmailVerified(user: TestUser, emailVerified: boolean) {
    await t.run(async (ctx) => {
      await ctx.runMutation(components.betterAuth.adapter.updateOne, {
        input: {
          model: "user",
          where: [{ field: "_id", value: user.userId }],
          update: { emailVerified },
        },
      });
    });
  }

  async function rotateKeys(user: TestUser) {
    const keys = await createUserKeys(`rotated-${randomString(12)}`);
    await user.asUser.mutation(components.betterAuth.user.setKeysAndSalt, {
      userId: user.userId,
      ...keys,
    });
  }

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);

    [alice, bob, carol] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
    await setPlan(t, alice.userId, "pro");

    const project = await createProject(alice);
    projectId = project.id;
    projectKey = project.key;

    environmentId = (
      await alice.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: "production",
      })
    ).id;
    folderId = (
      await alice.asUser.mutation(api.folder.createFolder, { environmentId, name: "api" })
    ).id;

    const ids: Partial<Record<keyof typeof SYNTHETIC, Id<"secret">>> = {};
    for (const [key, value] of Object.entries(SYNTHETIC) as [keyof typeof SYNTHETIC, string][]) {
      const { id } = await alice.asUser.mutation(api.secret.createSecret, {
        environmentId,
        folderId,
        key,
        encryptedValue: await encryptSecret(projectKey, value),
        valueType: SecretValueType.String,
      });
      ids[key] = id;
    }
    secretIds = ids as typeof secretIds;
  });

  afterEach(() => {
    vi.useRealTimers();
    mockBilling.reset();
  });

  describe("happy path", () => {
    test("delivers exactly the approved selection to the requester and nobody else", async () => {
      const request = await fileRequest();
      expect(request.status).toBe("pending");
      expect(request.keys).toEqual(["DATABASE_URL", "STRIPE_SECRET_KEY"]);
      expect(request.recipientKeyFingerprint).toBe(await fingerprintPublicKey(bob.publicKey!));

      const incoming = await alice.asUser.query(accessRequest.listForOwner, {});
      expect(incoming).toHaveLength(1);
      expect(incoming[0]!.requester.email).toBe(bob.email);
      expectNoSecretMaterial(incoming);

      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.requesterPublicKey).toBe(bob.publicKey);
      expect(review.requesterKeyMatches).toBe(true);
      expect(review.ownerCanApprove).toBe(true);
      expect(review.request.requester.emailVerified).toBe(true);
      expect(review.source).toEqual({
        ready: true,
        problem: null,
        missingKeys: [],
        environmentId,
        environmentName: "production",
        folderId,
        folderName: "api",
      });

      const source = await alice.asUser.mutation(accessRequest.getApprovalSource, {
        requestId: request.id,
      });
      expect(source.secrets.map((s: { key: string }) => s.key)).toEqual([
        "DATABASE_URL",
        "STRIPE_SECRET_KEY",
      ]);
      expect(source).toMatchObject({
        requestId: request.id,
        projectId,
        requesterId: bob.userId,
        recipientKeyFingerprint: request.recipientKeyFingerprint,
        environmentId,
        environmentName: "production",
        folderId,
        folderName: "api",
      });

      const { expiresAt } = await alice.asUser.mutation(
        accessRequest.approve,
        await prepareApproval(request.id),
      );
      expect(expiresAt).toBeGreaterThan(Date.now());
      expect(expiresAt).toBeLessThanOrEqual(Date.now() + HOUR_MS);

      const mine = await bob.asUser.query(accessRequest.listMine, {});
      expect(mine[0]!.status).toBe("approved");
      expectNoSecretMaterial(mine);
      expect(await grantRows(request.id)).toHaveLength(1);
      expectNoSecretMaterial(await loadRow(request.id));
      expectNoSecretMaterial(await alice.asUser.query(accessRequest.listForOwner, {}));

      const result = await fetchGrant(bob, request.id);
      if (!result.ok) throw new Error(result.message);
      expect(result.grant.requesterId).toBe(bob.userId);
      expect(result.grant.approverId).toBe(alice.userId);
      const payload = await openGrant(bob, result.grant);
      expect(payload.requestId).toBe(request.id);
      expect(payload.recipientKeyFingerprint).toBe(result.grant.recipientKeyFingerprint);
      expect(payload.values).toEqual({
        DATABASE_URL: SYNTHETIC.DATABASE_URL,
        STRIPE_SECRET_KEY: SYNTHETIC.STRIPE_SECRET_KEY,
      });

      await expect(openGrant(carol, result.grant)).rejects.toThrow();
      await expectConvexError(() => fetchGrant(carol, request.id), ErrorCode.REQUEST_NOT_FOUND);

      expect((await loadRow(request.id))?.fetchCount).toBe(1);
    });

    test("a grant is not project membership", async () => {
      const request = await approvedRequest();
      expect((await fetchGrant(bob, request.id)).ok).toBe(true);

      await expectConvexError(
        () => bob.asUser.query(api.project.getProject, { projectId }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => bob.asUser.query(api.environment.getEnvironmentData, { environmentId }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => bob.asUser.query(api.secret.getSecret, { secretId: secretIds.DATABASE_URL }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      const shared = await bob.asUser.query(
        api.projectShare.listActiveSharedProjectsForCurrentUser,
        {},
      );
      expect(shared.shares).toHaveLength(0);
    });
  });

  describe("filing requests", () => {
    test("outsiders get one answer for missing, archived and non-accepting projects", async () => {
      const archived = await createProject(alice);
      await alice.asUser.action(api.project.archiveProject, { projectId: archived.id });
      const freeOwned = await createProject(carol);

      const answers = await Promise.all(
        [archived.id, freeOwned.id, environmentId, "not-an-id"].map((id) =>
          errorData(() => fileRequest({ projectId: id })),
        ),
      );
      for (const answer of answers) {
        expect(answer.code).toBe(ErrorCode.PROJECT_NOT_FOUND);
        expect(answer.message).toBe(answers[0]!.message);
      }
    });

    test("the location IDs of a request appear once it is approved", async () => {
      const request = await fileRequest();
      expect(request).toMatchObject({ environmentId: null, folderId: null });
      const [waiting] = await alice.asUser.query(accessRequest.listForOwner, {});
      expect(waiting).toMatchObject({ environmentId: null, folderId: null });

      await alice.asUser.mutation(accessRequest.approve, await prepareApproval(request.id));
      const [incoming] = await alice.asUser.query(accessRequest.listForOwner, {});
      expect(incoming).toMatchObject({ environmentId, folderId });
      const [mine] = await bob.asUser.query(accessRequest.listMine, {});
      expect(mine).toMatchObject({ environmentId, folderId });
    });

    test("names are resolved only by the owner, never for the requester", async () => {
      const request = await fileRequest({ environment: "no-such-env", keys: ["NOPE"] });
      expect(request.status).toBe("pending");
      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.source).toMatchObject({ ready: false, environmentId: null, folderId: null });
      expect(review.source.problem).toContain("no-such-env");

      const missing = await fileRequest({ keys: ["DATABASE_URL", "NOT_THERE"] });
      const missingReview = await alice.asUser.query(accessRequest.getForReview, {
        requestId: missing.id,
      });
      expect(missingReview.source.missingKeys).toEqual(["NOT_THERE"]);
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.getApprovalSource, { requestId: missing.id }),
        ErrorCode.INVALID_RESOURCE_STATE,
        "NOT_THERE",
      );
    });

    test("owners and collaborators cannot file requests", async () => {
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.create, requestArgs()),
        ErrorCode.INVALID_OPERATION,
        "own this project",
      );

      const collaboratorKey = await wrapAESKeyWithRSA(
        projectKey,
        await importPublicKey(carol.publicKey!),
      );
      await alice.asUser.action(api.projectShare.shareProject, {
        projectId,
        userEmail: carol.email,
        encryptedProjectKey: collaboratorKey,
      });
      await expectConvexError(
        () => carol.asUser.mutation(accessRequest.create, requestArgs()),
        ErrorCode.INVALID_OPERATION,
        "already have access",
      );
    });

    test("requesters need encryption keys", async () => {
      await t.run(async (ctx) => {
        await ctx.runMutation(components.betterAuth.adapter.updateOne, {
          input: {
            model: "user",
            where: [{ field: "_id", value: bob.userId }],
            update: { publicKey: null },
          },
        });
      });
      await expectConvexError(() => fileRequest(), ErrorCode.INVALID_RESOURCE_STATE, "keys", {
        noKeys: true,
      });
    });

    test.each([
      ["no keys", { keys: [] }],
      ["too many keys", { keys: Array.from({ length: 51 }, (_, i) => `KEY_${i}`) }],
      ["wildcards", { keys: ["DB_*"] }],
      ["duplicates", { keys: ["DATABASE_URL", "DATABASE_URL"] }],
      ["PATH", { keys: ["PATH"] }],
      ["loader variables", { keys: ["ld_preload"] }],
      ["runtime options", { keys: ["NODE_OPTIONS"] }],
      ["relic variables", { keys: ["RELIC_PASSWORD"] }],
      ["prototype names", { keys: ["__proto__"] }],
      ["over 24 hours", { durationMs: DAY_MS + 1 }],
      ["under 5 minutes", { durationMs: MINUTE_MS }],
      ["fractional durations", { durationMs: HOUR_MS + 0.5 }],
      ["long reasons", { reason: "x".repeat(201) }],
      ["bidi overrides", { reason: "approve \u202Eevil" }],
      ["terminal escapes", { folder: "a\u001b[2Jpi" }],
      ["empty environments", { environment: "  " }],
      ["long environments", { environment: "e".repeat(65) }],
    ])("rejects %s", async (_label, overrides) => {
      await expectConvexError(() => fileRequest(overrides), ErrorCode.INVALID_ARGUMENTS);
      const rows = await t.run(async (ctx) => await ctx.db.query("accessRequest").collect());
      expect(rows).toHaveLength(0);
    });

    test("bounds duplicate, pending and daily requests", async () => {
      const first = await fileRequest();
      await expectConvexError(() => fileRequest(), ErrorCode.RESOURCE_ALREADY_EXISTS, first.id, {
        requestId: first.id,
      });

      const filed = [first];
      for (let i = 1; i < MAX_PENDING_REQUESTS_PER_REQUESTER; i++) {
        filed.push(await fileRequest({ keys: [`KEY_${i}`] }));
      }
      await expectConvexError(
        () => fileRequest({ keys: ["ONE_TOO_MANY"] }),
        ErrorCode.INVALID_OPERATION,
        "pending",
      );

      // Expired requests free their pending slot, including for an identical selection.
      await expire(filed[0]!.id);
      filed.push(await fileRequest({ keys: ["AFTER_EXPIRY"] }));
      await expire(filed[1]!.id);
      filed.push(await fileRequest());

      for (const request of filed) {
        const row = await loadRow(request.id);
        if (row && effectiveStatus(row, Date.now()) === "pending") {
          await bob.asUser.mutation(accessRequest.revoke, { requestId: request.id });
        }
      }
      for (let i = filed.length; i < MAX_REQUESTS_PER_REQUESTER_PER_DAY; i++) {
        await fileRequest({ keys: [`DAY_${i}`] });
      }
      await expectConvexError(
        () => fileRequest({ keys: ["OVER_DAILY"] }),
        ErrorCode.RATE_LIMIT_EXCEEDED,
      );
    });
  });

  describe("review and approval", () => {
    test("only the owner can review or decide", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);

      await expectConvexError(
        () => bob.asUser.query(accessRequest.getForReview, { requestId: request.id }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => bob.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => bob.asUser.mutation(accessRequest.deny, { requestId: request.id }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );

      for (const call of [
        () => carol.asUser.query(accessRequest.getForReview, { requestId: request.id }),
        () => carol.asUser.mutation(accessRequest.getApprovalSource, { requestId: request.id }),
        () => carol.asUser.mutation(accessRequest.approve, approval),
        () => carol.asUser.mutation(accessRequest.deny, { requestId: request.id }),
        () => carol.asUser.mutation(accessRequest.revoke, { requestId: request.id }),
        () => alice.asUser.query(accessRequest.getForReview, { requestId: "not-an-id" }),
      ]) {
        await expectConvexError(call, ErrorCode.REQUEST_NOT_FOUND);
      }
      await expectConvexError(
        () => carol.asUser.query(accessRequest.listForOwner, { projectId }),
        ErrorCode.PROJECT_NOT_FOUND,
      );
      expect(await carol.asUser.query(accessRequest.listMine, {})).toEqual([]);
      expect((await loadRow(request.id))?.status).toBe("pending");
    });

    test("approval requires the owner to be on Pro", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      await setPlan(t, alice.userId, "free");

      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.ownerCanApprove).toBe(false);
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.getApprovalSource, { requestId: request.id }),
        ErrorCode.PRO_PLAN_REQUIRED,
      );
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.PRO_PLAN_REQUIRED,
      );
    });

    test("rejects malformed envelopes and expiries outside 24 hours", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      for (const overrides of [
        { expiresAt: Date.now() + DAY_MS + 10 * MINUTE_MS },
        { expiresAt: Date.now() + MINUTE_MS },
        { expiresAt: Date.now() - 1 },
        { wrappedKey: "not-a-wrapped-key" },
        { payload: "short" },
        { payload: "A".repeat(262_148) },
        { payload: `${approval.payload.slice(0, -4)}!!!!` },
        { sourceFingerprint: "abc" },
      ]) {
        await expectConvexError(
          () => alice.asUser.mutation(accessRequest.approve, { ...approval, ...overrides }),
          ErrorCode.INVALID_ARGUMENTS,
        );
      }
      expect((await loadRow(request.id))?.status).toBe("pending");
    });

    test("caps the stored expiry at 24 hours despite client clock skew", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id, { durationMs: DAY_MS + MINUTE_MS });
      const before = Date.now();
      const { expiresAt } = await alice.asUser.mutation(accessRequest.approve, approval);
      expect(expiresAt).toBeLessThanOrEqual(Date.now() + DAY_MS);
      expect(expiresAt).toBeGreaterThanOrEqual(before + DAY_MS - MINUTE_MS);
    });

    test("rejects approvals bound to another recipient, location or source version", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      const otherEnvironment = await alice.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: "staging",
      });

      for (const overrides of [
        { recipientKeyFingerprint: await fingerprintPublicKey(carol.publicKey!) },
        { environmentId: otherEnvironment.id },
        { folderId: undefined },
        { projectKeyVersion: approval.projectKeyVersion + 1 },
        { sourceFingerprint: "0".repeat(64) },
      ]) {
        await expectConvexError(
          () => alice.asUser.mutation(accessRequest.approve, { ...approval, ...overrides }),
          ErrorCode.INVALID_RESOURCE_STATE,
        );
      }

      await alice.asUser.mutation(api.secret.updateSecret, {
        secretId: secretIds.DATABASE_URL,
        updates: {
          encryptedValue: await encryptSecret(
            projectKey,
            "postgres://synthetic:changed@db.invalid/app",
          ),
          valueType: SecretValueType.String,
        },
      });
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed during review",
        { reviewChanged: true },
      );

      await alice.asUser.mutation(accessRequest.approve, await prepareApproval(request.id));
      expect((await loadRow(request.id))?.status).toBe("approved");
    });

    test("refuses when the requester's key changed after filing", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      await rotateKeys(bob);

      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.requesterKeyMatches).toBe(false);
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INVALID_RESOURCE_STATE,
        "key changed",
      );
    });

    test("transitions happen once, and only from pending", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      await alice.asUser.mutation(accessRequest.approve, approval);
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INVALID_OPERATION,
        "This request is already approved",
        { requestClosed: true },
      );
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.deny, { requestId: request.id }),
        ErrorCode.INVALID_OPERATION,
        "This request is already approved",
        { requestClosed: true },
      );

      const denied = await fileRequest({ keys: ["UNRELATED_TOKEN"] });
      const deniedApproval = await prepareApproval(denied.id);
      await alice.asUser.mutation(accessRequest.deny, { requestId: denied.id });
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, deniedApproval),
        ErrorCode.INVALID_OPERATION,
      );
      const result = await fetchGrant(bob, denied.id);
      expect(result).toMatchObject({
        ok: false,
        code: ErrorCode.INVALID_RESOURCE_STATE,
        requestClosed: true,
      });

      const row = await loadRow(denied.id);
      expect(row?.events.map((event) => event.type)).toEqual(["requested", "denied"]);

      // One email for each step, to the person who has to know about it.
      const emails = await listEmails(t);
      expect(emails.map(({ to, data }) => ({ to, kind: data.kind }))).toEqual([
        { to: alice.email, kind: EmailKind.AccessRequested },
        { to: bob.email, kind: EmailKind.AccessDecided },
        { to: alice.email, kind: EmailKind.AccessRequested },
        { to: bob.email, kind: EmailKind.AccessDecided },
      ]);
      expect(emails[1]?.data).toMatchObject({ decision: "approved", isProtectedRead: false });
      expect(emails[3]?.data).toMatchObject({ decision: "denied" });
    });

    test("pending requests expire", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      await expire(request.id);

      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INVALID_RESOURCE_STATE,
        "expired",
        { requestClosed: true },
      );
      const [mine] = await bob.asUser.query(accessRequest.listMine, { includeClosed: true });
      expect(mine!.status).toBe("expired");
      expect(await bob.asUser.query(accessRequest.listMine, {})).toEqual([]);
      expect(await alice.asUser.query(accessRequest.listForOwner, {})).toEqual([]);
    });
  });

  describe("fetching grants", () => {
    test("nothing is delivered before approval", async () => {
      const request = await fileRequest();
      const result = await fetchGrant(bob, request.id);
      expect(result).toMatchObject({
        ok: false,
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: expect.stringContaining("not been approved"),
      });
      expect(result).not.toHaveProperty("requestClosed");
    });

    test("expiry is checked server-side and drops the ciphertext", async () => {
      const request = await approvedRequest();
      await patchRow(request.id, { expiresAt: Date.now() - 1 });

      expect(await fetchGrant(bob, request.id)).toMatchObject({
        ok: false,
        message: expect.stringContaining("expired"),
      });
      expect(await grantRows(request.id)).toEqual([]);
      const [mine] = await bob.asUser.query(accessRequest.listMine, { includeClosed: true });
      expect(mine!.status).toBe("expired");
    });

    test("owner revocation ends delivery immediately", async () => {
      const request = await approvedRequest();
      expect(await alice.asUser.mutation(accessRequest.revoke, { requestId: request.id })).toEqual({
        status: "revoked",
      });

      const row = await loadRow(request.id);
      expect(await grantRows(request.id)).toEqual([]);
      expect(row?.endReason).toBe("revoked_by_owner");
      expect(await fetchGrant(bob, request.id)).toMatchObject({
        ok: false,
        message: expect.stringContaining("revoked"),
      });
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.revoke, { requestId: request.id }),
        ErrorCode.INVALID_OPERATION,
        "This request is already revoked",
        { requestClosed: true },
      );
    });

    test("requesters can withdraw requests and give up grants", async () => {
      const pending = await fileRequest({ keys: ["UNRELATED_TOKEN"] });
      expect(await bob.asUser.mutation(accessRequest.revoke, { requestId: pending.id })).toEqual({
        status: "cancelled",
      });

      const granted = await approvedRequest();
      await bob.asUser.mutation(accessRequest.revoke, { requestId: granted.id });
      const row = await loadRow(granted.id);
      expect(row?.status).toBe("cancelled");
      expect(row?.endReason).toBe("withdrawn");
      expect(await grantRows(granted.id)).toEqual([]);
      expect((await fetchGrant(bob, granted.id)).ok).toBe(false);
    });

    test("owner revoking a pending request denies it", async () => {
      const request = await fileRequest();
      expect(await alice.asUser.mutation(accessRequest.revoke, { requestId: request.id })).toEqual({
        status: "denied",
      });
    });

    test.each([
      [
        "the recipient key changed",
        "recipient_key_changed",
        async () => {
          await rotateKeys(bob);
        },
      ],
      [
        "a granted value changed",
        "source_changed",
        async () => {
          await alice.asUser.mutation(api.secret.updateSecret, {
            secretId: secretIds.STRIPE_SECRET_KEY,
            updates: {
              encryptedValue: await encryptSecret(projectKey, "sk_test_synthetic_rotated"),
              valueType: SecretValueType.String,
            },
          });
        },
      ],
      [
        "a granted secret was deleted",
        "source_changed",
        async () => {
          await alice.asUser.mutation(api.secret.deleteSecret, {
            secretId: secretIds.DATABASE_URL,
          });
        },
      ],
      [
        "the project key was rotated",
        "project_key_rotated",
        async () => {
          await t.run(async (ctx) => {
            const project = await ctx.db.get(projectId);
            await ctx.db.patch(projectId, { keyVersion: project!.keyVersion + 1 });
          });
        },
      ],
    ])("invalidates stale grants when %s", async (_label, reason, change) => {
      const request = await approvedRequest();
      expect((await fetchGrant(bob, request.id)).ok).toBe(true);
      await change();

      expect(await fetchGrant(bob, request.id)).toMatchObject({ ok: false });
      const row = await loadRow(request.id);
      expect(row?.status).toBe("invalidated");
      expect(row?.endReason).toBe(reason);
      expect(await grantRows(request.id)).toEqual([]);
      expect(row?.events.at(-1)?.type).toBe("invalidated");
      expect(await fetchGrant(bob, request.id)).toMatchObject({ ok: false });
    });

    test("unrelated edits keep the grant valid", async () => {
      const request = await approvedRequest();
      await alice.asUser.mutation(api.secret.updateSecret, {
        secretId: secretIds.UNRELATED_TOKEN,
        updates: {
          encryptedValue: await encryptSecret(projectKey, "synthetic-unrelated-rotated"),
          valueType: SecretValueType.String,
        },
      });
      expect((await fetchGrant(bob, request.id)).ok).toBe(true);
    });

    test("archived projects stop delivery without consuming the grant", async () => {
      const request = await approvedRequest();
      await alice.asUser.action(api.project.archiveProject, { projectId });
      expect(await fetchGrant(bob, request.id)).toMatchObject({
        ok: false,
        code: ErrorCode.PROJECT_INACCESSIBLE,
      });
      expect((await loadRow(request.id))?.status).toBe("approved");

      await alice.asUser.action(api.project.unarchiveProject, { projectId });
      expect((await fetchGrant(bob, request.id)).ok).toBe(true);
    });

    test("delivery stops once the owner's downgrade grace period ends", async () => {
      const request = await approvedRequest();
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() - 8 * DAY_MS);
      await setPlan(t, alice.userId, "free");
      vi.useRealTimers();

      expect(await fetchGrant(bob, request.id)).toMatchObject({
        ok: false,
        code: ErrorCode.PROJECT_INACCESSIBLE,
      });
    });
  });

  describe("verified requesters", () => {
    test("unverified accounts cannot file requests", async () => {
      await setEmailVerified(bob, false);
      await expectConvexError(
        () => fileRequest(),
        ErrorCode.INSUFFICIENT_PERMISSION,
        "Verify your email",
      );
      const rows = await t.run(async (ctx) => await ctx.db.query("accessRequest").collect());
      expect(rows).toHaveLength(0);
    });

    test("review flags an unverified requester and approval refuses them", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      await setEmailVerified(bob, false);

      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.request.requester).toMatchObject({ email: bob.email, emailVerified: false });
      const [listed] = await alice.asUser.query(accessRequest.listForOwner, {});
      expect(listed!.requester.emailVerified).toBe(false);

      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.getApprovalSource, { requestId: request.id }),
        ErrorCode.INVALID_RESOURCE_STATE,
        "verified",
      );
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INVALID_RESOURCE_STATE,
        "verified",
      );
      expect((await loadRow(request.id))?.status).toBe("pending");
    });

    test("grants stop delivering while the requester is unverified", async () => {
      const request = await approvedRequest();
      await setEmailVerified(bob, false);
      expect(await fetchGrant(bob, request.id)).toMatchObject({
        ok: false,
        code: ErrorCode.INSUFFICIENT_PERMISSION,
      });
      expect((await loadRow(request.id))?.status).toBe("approved");
      expect(await grantRows(request.id)).toHaveLength(1);

      await setEmailVerified(bob, true);
      expect((await fetchGrant(bob, request.id)).ok).toBe(true);
    });
  });

  describe("source names", () => {
    test("exact names resolve regardless of case, and review shows the canonical ones", async () => {
      const request = await fileRequest({ environment: "PRODUCTION", folder: "API" });
      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.request).toMatchObject({ environment: "PRODUCTION", folder: "API" });
      expect(review.source).toMatchObject({
        ready: true,
        environmentId,
        environmentName: "production",
        folderId,
        folderName: "api",
      });
      await alice.asUser.mutation(accessRequest.approve, await prepareApproval(request.id));
      expect((await fetchGrant(bob, request.id)).ok).toBe(true);
    });

    test.each([
      ["production!", "api"],
      ["(production)", "api"],
      ["production", "a.p.i"],
      ["production", "api?"],
    ])("never redirects %p / %p through a lossy slug", async (environment, folder) => {
      const request = await fileRequest({ environment, folder });
      const review = await alice.asUser.query(accessRequest.getForReview, {
        requestId: request.id,
      });
      expect(review.source.ready).toBe(false);
      expect(review.source.problem).toContain("exactly");
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.getApprovalSource, { requestId: request.id }),
        ErrorCode.INVALID_RESOURCE_STATE,
        "exactly",
      );
    });

    test("renaming the source between review and sealing refuses the approval", async () => {
      const request = await fileRequest();
      const approval = await prepareApproval(request.id);
      await alice.asUser.mutation(api.environment.updateEnvironment, {
        environmentId,
        name: "production-old",
      });
      await expectConvexError(
        () => alice.asUser.mutation(accessRequest.approve, approval),
        ErrorCode.INVALID_RESOURCE_STATE,
        "exactly",
      );
      expect((await loadRow(request.id))?.status).toBe("pending");
    });
  });

  describe("owner lists", () => {
    test("span owned projects through one index and leave out archived ones", async () => {
      const other = await createProject(alice);
      const archived = await createProject(alice);
      await fileRequest();
      const otherRequest = await fileRequest({ projectId: other.id });
      await fileRequest({ projectId: archived.id });
      await alice.asUser.action(api.project.archiveProject, { projectId: archived.id });
      const carolProject = await createProject(carol);
      await setPlan(t, carol.userId, "pro");
      await fileRequest({ projectId: carolProject.id });

      const incoming = await alice.asUser.query(accessRequest.listForOwner, {});
      expect(incoming.map((r) => r.projectId).sort()).toEqual([projectId, other.id].sort());
      const scoped = await alice.asUser.query(accessRequest.listForOwner, { projectId: other.id });
      expect(scoped.map((r) => r.id)).toEqual([otherRequest.id]);
      const archivedList = await alice.asUser.query(accessRequest.listForOwner, {
        projectId: archived.id,
      });
      expect(archivedList).toHaveLength(1);
    });
  });

  describe("cleanup", () => {
    test("cascade helpers delete requests with their grants", async () => {
      await approvedRequest();
      await fileRequest({ keys: ["UNRELATED_TOKEN"] });
      const other = await createProject(alice);
      await fileRequest({ projectId: other.id });

      expect(await t.run((ctx) => deleteAccessRequestsForProject(ctx, projectId))).toBe(3);
      expect(await t.run((ctx) => deleteAccessRequestsForRequester(ctx, bob.userId))).toBe(1);
      const rows = await t.run(async (ctx) => ({
        requests: await ctx.db.query("accessRequest").collect(),
        grants: await ctx.db.query("accessGrant").collect(),
      }));
      expect(rows).toEqual({ requests: [], grants: [] });
    });

    test("a cascade batch reports at least its limit whenever rows remain", async () => {
      await approvedRequest();
      await approvedRequest({ keys: ["UNRELATED_TOKEN"] });
      await approvedRequest({ keys: ["DATABASE_URL"] });
      const remaining = () =>
        t.run(async (ctx) => ({
          requests: (await ctx.db.query("accessRequest").collect()).length,
          grants: (await ctx.db.query("accessGrant").collect()).length,
        }));

      expect(await t.run((ctx) => deleteAccessRequestsForProject(ctx, projectId, 3))).toBe(4);
      expect(await remaining()).toEqual({ requests: 1, grants: 1 });
      expect(await t.run((ctx) => deleteAccessRequestsForProject(ctx, projectId, 3))).toBe(2);
      expect(await remaining()).toEqual({ requests: 0, grants: 0 });
    });

    test("the purge job deletes expired grants only", async () => {
      const expired = await approvedRequest();
      const live = await approvedRequest({ keys: ["UNRELATED_TOKEN"] });
      await expire(expired.id);

      const result = await t.mutation(internal.accessRequest._purgeExpiredGrants, {});
      expect(result).toEqual({ cleared: 1, done: true });
      expect(await grantRows(expired.id)).toEqual([]);
      expect(await grantRows(live.id)).toHaveLength(1);
      expect((await loadRow(expired.id))?.status).toBe("approved");

      expect(await t.mutation(internal.accessRequest._purgeExpiredGrants, {})).toEqual({
        cleared: 0,
        done: true,
      });
    });

    test("the purge job works in small indexed pages", async () => {
      const live = await approvedRequest();
      const expiredCount = GRANT_PURGE_BATCH_SIZE * 2 + 3;
      await t.run(async (ctx) => {
        const now = Date.now();
        for (let i = 0; i < expiredCount; i++) {
          await ctx.db.insert("accessGrant", {
            requestId: live.id,
            wrappedKey: "synthetic-wrapped-key",
            payload: "c3ludGhldGlj",
            expiresAt: now - i - 1,
          });
        }
      });

      vi.useFakeTimers();
      const first = await t.mutation(internal.accessRequest._purgeExpiredGrants, {});
      expect(first).toEqual({ cleared: GRANT_PURGE_BATCH_SIZE, done: false });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      const remaining = await t.run(async (ctx) => await ctx.db.query("accessGrant").collect());
      expect(remaining).toHaveLength(1);
      expect(remaining[0]!.expiresAt).toBeGreaterThan(Date.now());
      const runs = await t.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) =>
          job.name.includes("_purgeExpiredGrants"),
        ),
      );
      expect(runs).toHaveLength(2);
      expect(runs.every((job) => job.state.kind === "success")).toBe(true);
    });
  });
});
