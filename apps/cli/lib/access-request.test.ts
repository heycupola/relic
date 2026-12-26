import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  encryptBoundSecret,
  encryptWithAES,
  exportPublicKey,
  generateAESKey,
  generateRSAKeyPair,
  importPublicKey,
  type RSAKeyPair,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import {
  type AccessDeps,
  type AccessGrant,
  type AccessIdentity,
  type AccessRequestApi,
  type AccessReview,
  type ApprovalSource,
  type ApprovalSubmission,
  approveAccessRequest,
  fingerprintPublicKey,
  formatDuration,
  formatFingerprint,
  GRANT_PAYLOAD_KIND,
  GRANT_PAYLOAD_VERSION,
  type GrantPayload,
  loadGrantedSecrets,
  openGrant,
  parseDuration,
  parseKeyList,
  parseOverrideDuration,
  sealGrant,
  submitAccessRequest,
  submitOverride,
  toTerminalText,
  validateOverrideInput,
} from "./access-request";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const NOW = 1_800_000_000_000;

const SYNTHETIC: Record<string, string> = {
  DATABASE_URL: "postgres://synthetic:not-real@db.invalid/app",
  STRIPE_SECRET_KEY: "sk_test_synthetic_not_a_real_key",
};

type Party = { keys: RSAKeyPair; publicKey: string; fingerprint: string; identity: AccessIdentity };

async function party(userId: string): Promise<Party> {
  const keys = await generateRSAKeyPair();
  const publicKey = await exportPublicKey(keys.publicKey);
  return {
    keys,
    publicKey,
    fingerprint: await fingerprintPublicKey(publicKey),
    identity: { userId, publicKey, encryptedPrivateKey: "unused", salt: "unused" },
  };
}

let owner: Party;
let requester: Party;
let outsider: Party;

beforeAll(async () => {
  [owner, requester, outsider] = await Promise.all([
    party("user_owner"),
    party("user_requester"),
    party("user_outsider"),
  ]);
});

/** A minimal in-memory server holding one request, recording every call. */
class FakeServer {
  calls: string[] = [];
  submission: ApprovalSubmission | null = null;
  reviewedLocation: { environmentId: string; folderId: string | null } | null = null;
  review!: AccessReview;
  sourceKeys = ["DATABASE_URL", "STRIPE_SECRET_KEY"];
  encryptedProjectKey = "";
  encryptedValues: Record<string, string> = {};
  fetchFailure: { code: string; message: string; requestClosed?: true } | null = null;
  grantOverrides: Partial<AccessGrant> = {};
  sourceOverrides: Partial<ApprovalSource> = {};

  async init() {
    const projectKey = await generateAESKey();
    this.encryptedProjectKey = await wrapAESKeyWithRSA(projectKey, owner.keys.publicKey);
    for (const [key, value] of Object.entries(SYNTHETIC)) {
      this.encryptedValues[key] = await encryptBoundSecret(projectKey, value, {
        key,
        environmentId: "env_1",
        folderId: "folder_1",
      });
    }
    this.review = {
      request: {
        id: "req_1",
        projectId: "proj_1",
        projectName: "synthetic-app",
        environment: "development",
        folder: "api",
        keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
        reason: null,
        status: "pending",
        endReason: null,
        requestedDurationMs: HOUR_MS,
        recipientKeyFingerprint: requester.fingerprint,
        createdAt: NOW - MINUTE_MS,
        pendingUntil: NOW + HOUR_MS,
        expiresAt: null,
        fetchCount: 0,
        lastFetchedAt: null,
        requester: {
          id: requester.identity.userId,
          email: "requester@example.invalid",
          emailVerified: true,
          name: "R",
        },
      },
      requesterPublicKey: requester.publicKey,
      requesterKeyMatches: true,
      projectKeyVersion: 1,
      ownerCanApprove: true,
      source: {
        ready: true,
        problem: null,
        missingKeys: [],
        environmentId: "env_1",
        environmentName: "development",
        folderId: "folder_1",
        folderName: "api",
      },
    };
    return this;
  }

  grant(): AccessGrant {
    const submission = this.submission!;
    return {
      id: submission.requestId,
      projectId: this.review.request.projectId,
      environmentId: submission.environmentId,
      folderId: submission.folderId ?? null,
      environment: this.review.request.environment,
      folder: this.review.request.folder,
      keys: this.review.request.keys,
      requesterId: this.review.request.requester.id,
      approverId: owner.identity.userId,
      recipientKeyFingerprint: submission.recipientKeyFingerprint,
      projectKeyVersion: submission.projectKeyVersion,
      expiresAt: submission.expiresAt,
      wrappedKey: submission.wrappedKey,
      payload: submission.payload,
      ...this.grantOverrides,
    };
  }

  api(): AccessRequestApi {
    const unexpected = (name: string) => async () => {
      throw new Error(`unexpected call: ${name}`);
    };
    return {
      create: unexpected("create"),
      createOverride: unexpected("createOverride"),
      listMine: unexpected("listMine"),
      listForOwner: unexpected("listForOwner"),
      deny: unexpected("deny"),
      revoke: unexpected("revoke"),
      getForReview: async () => {
        this.calls.push("getForReview");
        return this.review;
      },
      getApprovalSource: async () => {
        this.calls.push("getApprovalSource");
        return {
          requestId: this.review.request.id,
          projectId: this.review.request.projectId,
          requesterId: this.review.request.requester.id,
          recipientKeyFingerprint: this.review.request.recipientKeyFingerprint,
          environmentId: "env_1",
          environmentName: "development",
          folderId: "folder_1",
          folderName: "api",
          projectKeyVersion: 1,
          sourceFingerprint: "f".repeat(64),
          encryptedProjectKey: this.encryptedProjectKey,
          secrets: this.sourceKeys.map((key) => ({
            key,
            encryptedValue: this.encryptedValues[key] ?? this.encryptedValues.DATABASE_URL!,
          })),
          ...this.sourceOverrides,
        };
      },
      approve: async (submission) => {
        this.calls.push("approve");
        this.submission = submission;
        return { expiresAt: submission.expiresAt };
      },
      approveProtectedRead: async (requestId, expiresAt, reviewed) => {
        this.calls.push(`approveProtectedRead:${requestId}`);
        this.reviewedLocation = reviewed;
        return { expiresAt };
      },
      fetchGrant: async () => {
        this.calls.push("fetchGrant");
        if (this.fetchFailure) return { ok: false, ...this.fetchFailure };
        return { ok: true, grant: this.grant() };
      },
    };
  }
}

function deps(server: FakeServer, who: Party, unlocked: string[] = []): AccessDeps {
  return {
    api: server.api(),
    now: () => NOW,
    accountId: async () => who.identity.userId,
    identity: async () => who.identity,
    unlockPrivateKey: async (identity) => {
      unlocked.push(identity.userId);
      return who.keys.privateKey;
    },
  };
}

async function approve(server: FakeServer, durationMs?: number) {
  return await approveAccessRequest(deps(server, owner), "req_1", {
    durationMs,
    confirm: async () => true,
  });
}

function basePayload(overrides: Partial<GrantPayload> = {}): GrantPayload {
  return {
    v: GRANT_PAYLOAD_VERSION,
    kind: GRANT_PAYLOAD_KIND,
    requestId: "req_1",
    projectId: "proj_1",
    environmentId: "env_1",
    folderId: "folder_1",
    requesterId: requester.identity.userId,
    approverId: owner.identity.userId,
    recipientKeyFingerprint: requester.fingerprint,
    projectKeyVersion: 1,
    issuedAt: NOW,
    expiresAt: NOW + HOUR_MS,
    values: { ...SYNTHETIC },
    ...overrides,
  };
}

async function grantFor(
  payload: GrantPayload | Record<string, unknown>,
  overrides: Partial<AccessGrant> = {},
  recipient: Party = requester,
): Promise<AccessGrant> {
  const sealed = await sealGrant(payload as GrantPayload, recipient.publicKey);
  return {
    id: "req_1",
    projectId: "proj_1",
    environmentId: "env_1",
    folderId: "folder_1",
    environment: "development",
    folder: "api",
    keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
    requesterId: requester.identity.userId,
    approverId: owner.identity.userId,
    recipientKeyFingerprint: requester.fingerprint,
    projectKeyVersion: 1,
    expiresAt: NOW + HOUR_MS,
    ...sealed,
    ...overrides,
  };
}

function expectations(now = NOW) {
  return { userId: requester.identity.userId, keyFingerprint: requester.fingerprint, now };
}

describe("parseKeyList", () => {
  test("trims, drops empty entries and sorts", () => {
    expect(parseKeyList(" STRIPE_SECRET_KEY, DATABASE_URL ,")).toEqual([
      "DATABASE_URL",
      "STRIPE_SECRET_KEY",
    ]);
  });

  test.each([
    ["", "at least one"],
    ["DB_*", "explicit"],
    ["A,A", "once"],
    ["path", "reserved"],
    ["LD_PRELOAD", "reserved"],
    ["DYLD_INSERT_LIBRARIES", "reserved"],
    ["NODE_OPTIONS", "reserved"],
    ["RELIC_API_KEY", "reserved"],
    [Array.from({ length: 51 }, (_, i) => `K${i}`).join(","), "at most"],
  ])("rejects %p", (input, message) => {
    expect(() => parseKeyList(input)).toThrow(message);
  });
});

describe("parseDuration", () => {
  test("accepts minutes, hours and both", () => {
    expect(parseDuration(undefined)).toBeUndefined();
    expect(parseDuration("30m")).toBe(30 * MINUTE_MS);
    expect(parseDuration("2h")).toBe(2 * HOUR_MS);
    expect(parseDuration("1h30m")).toBe(90 * MINUTE_MS);
    expect(parseDuration("24H")).toBe(24 * HOUR_MS);
  });

  test.each(["25h", "4m", "0m", "1d", "", "h", "abc", "-1h", "1.5h", "24h1m"])(
    "rejects %p",
    (input) => {
      expect(() => parseDuration(input)).toThrow("--duration");
    },
  );
});

describe("parseOverrideDuration", () => {
  test("accepts up to four hours", () => {
    expect(parseOverrideDuration(undefined)).toBeUndefined();
    expect(parseOverrideDuration("30m")).toBe(30 * MINUTE_MS);
    expect(parseOverrideDuration("4h")).toBe(4 * HOUR_MS);
  });

  test.each(["5h", "4m", "0m", "", "abc"])("rejects %p", (input) => {
    expect(() => parseOverrideDuration(input)).toThrow("--duration");
  });
});

describe("formatting", () => {
  test("formats durations and fingerprints", () => {
    expect(formatDuration(90 * MINUTE_MS)).toBe("1h 30m");
    expect(formatDuration(5 * MINUTE_MS)).toBe("5m");
    expect(formatFingerprint("ab12cd34ef56", 2)).toBe("AB12 CD34");
    expect(formatFingerprint("ab12cd34ef56")).toBe("AB12 CD34 EF56");
  });

  test("neutralizes terminal escapes and bidi overrides from server text", () => {
    expect(toTerminalText("evil\u001b[2J\u202Ename\n")).toBe("evil?[2J?name?");
  });
});

describe("submitAccessRequest", () => {
  test("validates locally before calling the server", async () => {
    const calls: unknown[] = [];
    const api = {
      create: async (input: unknown) => {
        calls.push(input);
        return {} as never;
      },
    } as unknown as AccessRequestApi;

    await expect(
      submitAccessRequest(api, { projectId: "p", environment: "dev", keys: ["PATH"] }),
    ).rejects.toThrow("reserved");
    await expect(
      submitAccessRequest(api, {
        projectId: "p",
        environment: "dev",
        keys: ["A"],
        reason: "\u202Etxt",
      }),
    ).rejects.toThrow("Reason");
    expect(calls).toHaveLength(0);

    await submitAccessRequest(api, { projectId: "p", environment: "dev", keys: ["A"] });
    expect(calls).toHaveLength(1);
  });
});

describe("submitOverride", () => {
  test("requires a written reason and a single selection", async () => {
    const calls: unknown[] = [];
    const api = {
      createOverride: async (input: unknown) => {
        calls.push(input);
        return {} as never;
      },
    } as unknown as AccessRequestApi;

    expect(() =>
      validateOverrideInput({
        projectId: "p",
        environment: "production",
        keys: [],
        allKeys: true,
        reason: "   ",
      }),
    ).toThrow("written reason");
    expect(() =>
      validateOverrideInput({
        projectId: "p",
        environment: "production",
        keys: ["A"],
        allKeys: true,
        reason: "INC-1",
      }),
    ).toThrow("not both");
    expect(calls).toHaveLength(0);

    await submitOverride(api, {
      projectId: "p",
      environment: "production",
      keys: [],
      allKeys: true,
      reason: "  INC-123 hotfix  ",
    });
    expect(calls).toEqual([
      {
        projectId: "p",
        environment: "production",
        keys: [],
        allKeys: true,
        reason: "INC-123 hotfix",
      },
    ]);
  });
});

describe("approveAccessRequest", () => {
  let server: FakeServer;

  beforeEach(async () => {
    server = await new FakeServer().init();
  });

  test("seals exactly the reviewed selection for the requester, then the requester opens it", async () => {
    const confirmations: Array<{ durationMs: number; recipientKeyFingerprint: string }> = [];
    const outcome = await approveAccessRequest(deps(server, owner), "req_1", {
      confirm: async (review) => {
        confirmations.push(review);
        expect(server.calls).toEqual(["getForReview"]);
        return true;
      },
    });

    expect(outcome).toEqual({ approved: true, expiresAt: NOW + HOUR_MS, keyCount: 2 });
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]!.durationMs).toBe(HOUR_MS);
    expect(confirmations[0]!.recipientKeyFingerprint).toBe(requester.fingerprint);

    const submission = server.submission!;
    expect(submission).toMatchObject({
      requestId: "req_1",
      environmentId: "env_1",
      folderId: "folder_1",
      recipientKeyFingerprint: requester.fingerprint,
      expiresAt: NOW + HOUR_MS,
    });
    const wire = JSON.stringify(submission);
    expect(wire).not.toContain(server.encryptedProjectKey);
    for (const value of Object.values(SYNTHETIC)) expect(wire).not.toContain(value);

    const unlocked: string[] = [];
    const { secrets } = await loadGrantedSecrets(deps(server, requester, unlocked), "req_1");
    expect(secrets).toEqual(SYNTHETIC);
    expect(Object.keys(secrets)).toEqual(["DATABASE_URL", "STRIPE_SECRET_KEY"]);
    expect(unlocked).toEqual([requester.identity.userId]);

    await expect(loadGrantedSecrets(deps(server, outsider), "req_1")).rejects.toThrow(
      "another account",
    );
  });

  test("approves a protected-environment read without decrypting a snapshot", async () => {
    server.review.request.kind = "protected_read";
    server.review.request.keys = [];
    server.review.request.allKeys = true;
    server.review.requesterKeyMatches = false;
    const unlocked: string[] = [];

    const outcome = await approveAccessRequest(deps(server, owner, unlocked), "req_1", {
      confirm: async () => true,
    });

    expect(outcome).toEqual({
      approved: true,
      expiresAt: NOW + HOUR_MS,
      keyCount: 0,
    });
    expect(server.calls).toEqual(["getForReview", "approveProtectedRead:req_1"]);
    expect(server.reviewedLocation).toEqual({ environmentId: "env_1", folderId: "folder_1" });
    expect(unlocked).toEqual([]);
  });

  test("an account without keys approves a protected read, and is named as the approver", async () => {
    server.review.request.kind = "protected_read";
    let approverId = "";
    const outcome = await approveAccessRequest(
      {
        ...deps(server, owner),
        identity: async () => {
          throw new Error("no keys");
        },
      },
      "req_1",
      {
        confirm: async (verified) => {
          ({ approverId } = verified);
          return true;
        },
      },
    );
    expect(outcome.approved).toBe(true);
    expect(approverId).toBe(owner.identity.userId);
  });

  test.each(["secrets", "protected_read"] as const)(
    "a login that changes during the review of a %s request approves nothing",
    async (kind) => {
      server.review.request.kind = kind;
      let who = owner;
      const unlocked: string[] = [];
      const error = await approveAccessRequest(
        {
          ...deps(server, owner, unlocked),
          accountId: async () => who.identity.userId,
          identity: async () => who.identity,
        },
        "req_1",
        {
          confirm: async () => {
            who = outsider;
            return true;
          },
        },
      ).catch((err: unknown) => err);
      expect(error).toMatchObject({
        code: "REVIEW_MISMATCH",
        message:
          "The signed-in account changed between review and approval. Run `relic access approve` again.",
      });
      expect(server.calls).toEqual(["getForReview"]);
      expect(unlocked).toEqual([]);
    },
  );

  test("binds an owner-chosen duration into the sealed payload", async () => {
    await approve(server, 30 * MINUTE_MS);
    expect(server.submission!.expiresAt).toBe(NOW + 30 * MINUTE_MS);
    await expect(
      openGrant(server.grant(), requester.keys.privateKey, expectations(NOW + 31 * MINUTE_MS)),
    ).rejects.toThrow("expired");
  });

  test("declining the confirmation decrypts and sends nothing", async () => {
    const unlocked: string[] = [];
    const outcome = await approveAccessRequest(deps(server, owner, unlocked), "req_1", {
      confirm: async () => false,
    });
    expect(outcome).toEqual({ approved: false });
    expect(server.calls).toEqual(["getForReview"]);
    expect(unlocked).toEqual([]);
  });

  test.each([
    [
      "a substituted recipient key",
      (s: FakeServer) => {
        s.review.requesterPublicKey = outsider.publicKey;
      },
      "doesn't match",
    ],
    [
      "a key the server says changed",
      (s: FakeServer) => {
        s.review.requesterKeyMatches = false;
      },
      "doesn't match",
    ],
    [
      "a requester without a verifiable email",
      (s: FakeServer) => {
        s.review.request.requester.email = null;
      },
      "can't be verified",
    ],
    [
      "a requester whose email is unverified",
      (s: FakeServer) => {
        s.review.request.requester.emailVerified = false;
      },
      "can't be verified",
    ],
    [
      "a review of another request",
      (s: FakeServer) => {
        s.review.request.id = "req_2";
      },
      "different request",
    ],
    [
      "an environment the server didn't resolve",
      (s: FakeServer) => {
        s.review.source.environmentId = null;
      },
      "couldn't be resolved",
    ],
    [
      "a request that is no longer pending",
      (s: FakeServer) => {
        s.review.request.status = "denied";
      },
      "denied",
    ],
    [
      "missing sources",
      (s: FakeServer) => {
        s.review.source = {
          ...s.review.source,
          ready: false,
          problem: "Missing in development/api: X",
          missingKeys: ["X"],
        };
      },
      "relic access deny req_1",
    ],
    [
      "an owner without Pro",
      (s: FakeServer) => {
        s.review.ownerCanApprove = false;
      },
      "Pro plan",
    ],
  ])("refuses %s before asking for confirmation", async (_label, mutate, message) => {
    mutate(server);
    let asked = false;
    await expect(
      approveAccessRequest(deps(server, owner), "req_1", {
        confirm: async () => {
          asked = true;
          return true;
        },
      }),
    ).rejects.toThrow(message);
    expect(asked).toBe(false);
    expect(server.calls).toEqual(["getForReview"]);
  });

  test("refuses a source with different keys than were reviewed, before decrypting", async () => {
    server.sourceKeys = ["DATABASE_URL", "STRIPE_SECRET_KEY", "EXTRA_KEY"];
    const unlocked: string[] = [];
    await expect(
      approveAccessRequest(deps(server, owner, unlocked), "req_1", { confirm: async () => true }),
    ).rejects.toThrow("changed between review and approval");
    expect(unlocked).toEqual([]);
    expect(server.calls).not.toContain("approve");
  });

  test.each<[string, Partial<ApprovalSource>]>([
    ["another request", { requestId: "req_2" }],
    ["another project", { projectId: "proj_2" }],
    ["another requester", { requesterId: "user_outsider" }],
    ["another recipient key", { recipientKeyFingerprint: "0".repeat(64) }],
    ["another environment", { environmentId: "env_2" }],
    ["a renamed environment", { environmentName: "production" }],
    ["the root instead of the folder", { folderId: null, folderName: null }],
    ["a renamed folder", { folderName: "worker" }],
    ["another project key version", { projectKeyVersion: 2 }],
  ])("refuses a source read describing %s, before decrypting", async (_label, overrides) => {
    server.sourceOverrides = overrides;
    const unlocked: string[] = [];
    await expect(
      approveAccessRequest(deps(server, owner, unlocked), "req_1", { confirm: async () => true }),
    ).rejects.toThrow("changed between review and approval");
    expect(unlocked).toEqual([]);
    expect(server.calls).toEqual(["getForReview", "getApprovalSource"]);
  });
});

describe("loadGrantedSecrets", () => {
  test("surfaces server refusals without unlocking keys", async () => {
    const server = await new FakeServer().init();
    server.fetchFailure = { code: "INVALID_RESOURCE_STATE", message: "This grant has expired." };
    const unlocked: string[] = [];
    await expect(loadGrantedSecrets(deps(server, requester, unlocked), "req_1")).rejects.toThrow(
      "expired",
    );
    expect(unlocked).toEqual([]);
  });

  test("tells a closed request from one that still waits", async () => {
    const server = await new FakeServer().init();
    const failure = { code: "INVALID_RESOURCE_STATE", message: "This request was denied" };
    for (const [requestClosed, code] of [
      [true, "request_closed"],
      [undefined, "INVALID_RESOURCE_STATE"],
    ] as const) {
      server.fetchFailure = { ...failure, requestClosed };
      const error = await loadGrantedSecrets(deps(server, requester), "req_1").catch((err) => err);
      expect(error).toMatchObject({ ...failure, code });
    }
  });

  test("refuses a grant for a different request before unlocking", async () => {
    const server = await new FakeServer().init();
    await approve(server);
    server.grantOverrides = { id: "req_2" };
    const unlocked: string[] = [];
    await expect(loadGrantedSecrets(deps(server, requester, unlocked), "req_1")).rejects.toThrow(
      "different request",
    );
    expect(unlocked).toEqual([]);
  });

  test("refuses a grant issued for a different key before unlocking", async () => {
    const server = await new FakeServer().init();
    await approve(server);
    server.grantOverrides = { recipientKeyFingerprint: outsider.fingerprint };
    const unlocked: string[] = [];
    await expect(loadGrantedSecrets(deps(server, requester, unlocked), "req_1")).rejects.toThrow(
      "different encryption key",
    );
    expect(unlocked).toEqual([]);
  });
});

describe("openGrant", () => {
  test("opens a well-formed grant into exactly the granted names", async () => {
    const secrets = await openGrant(
      await grantFor(basePayload()),
      requester.keys.privateKey,
      expectations(),
    );
    expect(secrets).toEqual(SYNTHETIC);
    expect(Object.getPrototypeOf(secrets)).toBe(Object.prototype);
  });

  test.each<
    [string, Partial<GrantPayload> | Record<string, unknown>, Partial<AccessGrant>, string]
  >([
    ["a payload sealed for another request", { requestId: "req_2" }, {}, "request"],
    ["another project", { projectId: "proj_2" }, {}, "project"],
    ["another environment", { environmentId: "env_2" }, {}, "environment"],
    ["another folder", { folderId: null }, {}, "folder"],
    ["another recipient", { requesterId: "user_outsider" }, {}, "recipient"],
    ["another approver", { approverId: "user_outsider" }, {}, "approver"],
    ["another recipient key", { recipientKeyFingerprint: "0".repeat(64) }, {}, "recipient key"],
    ["another key version", { projectKeyVersion: 2 }, {}, "key version"],
    [
      "a sealed expiry the server extended",
      { expiresAt: NOW - 1 },
      { expiresAt: NOW + 2 * HOUR_MS },
      "expired",
    ],
    ["a server-side expiry in the past", {}, { expiresAt: NOW - 1 }, "expired"],
    ["fewer keys than approved", { values: { DATABASE_URL: "x" } }, {}, "different keys"],
    ["a smuggled PATH", { values: { ...SYNTHETIC, PATH: "/tmp/evil" } }, {}, "different keys"],
    [
      "a server-widened key list",
      {},
      { keys: ["DATABASE_URL", "STRIPE_SECRET_KEY", "OTHER"] },
      "different keys",
    ],
    [
      "reserved names on both sides",
      { values: { NODE_OPTIONS: "--require=/tmp/x" } },
      { keys: ["NODE_OPTIONS"] },
      "reserved",
    ],
    ["non-string values", { values: { DATABASE_URL: 1, STRIPE_SECRET_KEY: "x" } }, {}, "strings"],
    ["unknown fields", { extra: true }, {}, "unexpected fields"],
    ["another payload version", { v: 2 }, {}, "version"],
    ["another payload kind", { kind: "something-else" }, {}, "version"],
  ])("rejects %s", async (_label, payloadOverrides, grantOverrides, message) => {
    const grant = await grantFor({ ...basePayload(), ...payloadOverrides }, grantOverrides);
    await expect(openGrant(grant, requester.keys.privateKey, expectations())).rejects.toThrow(
      message,
    );
  });

  test("rejects tampered or foreign ciphertext", async () => {
    const grant = await grantFor(basePayload());
    const flipped = grant.payload.startsWith("A")
      ? `B${grant.payload.slice(1)}`
      : `A${grant.payload.slice(1)}`;
    await expect(
      openGrant({ ...grant, payload: flipped }, requester.keys.privateKey, expectations()),
    ).rejects.toThrow("can't be decrypted");

    const forOutsider = await grantFor(basePayload(), {}, outsider);
    await expect(openGrant(forOutsider, requester.keys.privateKey, expectations())).rejects.toThrow(
      "can't be decrypted",
    );

    const other = await grantFor(basePayload({ requestId: "req_2" }));
    await expect(
      openGrant(
        { ...grant, payload: other.payload, wrappedKey: other.wrappedKey },
        requester.keys.privateKey,
        expectations(),
      ),
    ).rejects.toThrow("request");
  });

  test("rejects plaintext that is not JSON", async () => {
    const dataKey = await generateAESKey();
    const grant = await grantFor(basePayload());
    const forged = {
      ...grant,
      wrappedKey: await wrapAESKeyWithRSA(dataKey, await importPublicKey(requester.publicKey)),
      payload: await encryptWithAES(dataKey, "not json"),
    };
    await expect(openGrant(forged, requester.keys.privateKey, expectations())).rejects.toThrow(
      "JSON",
    );
  });

  test("sealGrant refuses oversized selections", async () => {
    await expect(
      sealGrant(basePayload({ values: { BIG: "x".repeat(300_000) } }), requester.publicKey),
    ).rejects.toThrow("too large");
  });
});
