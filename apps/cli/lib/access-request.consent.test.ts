import { describe, expect, test } from "bun:test";
import { toApproveAction } from "./access-request";

type Input = Parameters<typeof toApproveAction>[0];

function input(): Input {
  return {
    review: {
      request: {
        id: "req_1",
        projectId: "proj_1",
        projectName: "Shop",
        environment: "Dev",
        folder: "API",
        keys: ["b", "STRIPE_KEY", "A_KEY"],
        kind: "secrets",
        allKeys: false,
        reason: "INC-123",
        status: "pending",
        endReason: null,
        requestedDurationMs: 3_600_000,
        recipientKeyFingerprint: "claimed",
        createdAt: 0,
        pendingUntil: 1,
        expiresAt: null,
        fetchCount: 0,
        lastFetchedAt: null,
        requester: { id: "user_1", email: "r@example.invalid", emailVerified: true, name: "R" },
      },
      requesterPublicKey: "public-key",
      requesterKeyMatches: true,
      projectKeyVersion: 3,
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
    },
    recipientPublicKey: "public-key",
    recipientKeyFingerprint: "verified",
    durationMs: 1_800_000,
    approverId: "user_owner",
  };
}

describe("toApproveAction", () => {
  test("holds the reviewed facts of a secrets request in the agreed order, and nothing else", () => {
    const given = input();
    const before = structuredClone(given);
    // As text, so that the order of the fields and any extra field count too.
    expect(JSON.stringify(toApproveAction(given))).toBe(
      JSON.stringify({
        kind: "access.approve",
        requestId: "req_1",
        requestKind: "secrets",
        projectId: "proj_1",
        projectName: "Shop",
        requesterId: "user_1",
        requesterEmail: "r@example.invalid",
        requesterName: "R",
        recipientKeyFingerprint: "verified",
        environmentId: "env_1",
        environment: "development",
        folderId: "folder_1",
        folder: "api",
        requestedEnvironment: "Dev",
        requestedFolder: "API",
        keys: ["A_KEY", "STRIPE_KEY", "b"],
        allKeys: false,
        durationMs: 1_800_000,
        reason: "INC-123",
        projectKeyVersion: 3,
        approverId: "user_owner",
      }),
    );
    expect(given).toEqual(before);
  });

  test("a request from an older server without a kind is a secrets request", () => {
    const given = input();
    delete given.review.request.kind;
    delete given.review.request.allKeys;
    expect(toApproveAction(given)).toMatchObject({ requestKind: "secrets", allKeys: false });
  });

  test("a protected read without folder, name and reason has nulls there", () => {
    const given = input();
    Object.assign(given.review.request, {
      kind: "protected_read",
      allKeys: true,
      keys: [],
      folder: null,
      reason: null,
    });
    given.review.request.requester.name = null;
    given.review.source.folderId = null;
    given.review.source.folderName = null;
    expect(JSON.stringify(toApproveAction(given))).toBe(
      JSON.stringify({
        kind: "access.approve",
        requestId: "req_1",
        requestKind: "protected_read",
        projectId: "proj_1",
        projectName: "Shop",
        requesterId: "user_1",
        requesterEmail: "r@example.invalid",
        requesterName: null,
        recipientKeyFingerprint: "verified",
        environmentId: "env_1",
        environment: "development",
        folderId: null,
        folder: null,
        requestedEnvironment: "Dev",
        requestedFolder: null,
        keys: [],
        allKeys: true,
        durationMs: 1_800_000,
        reason: null,
        projectKeyVersion: 3,
        approverId: "user_owner",
      }),
    );
  });
});
