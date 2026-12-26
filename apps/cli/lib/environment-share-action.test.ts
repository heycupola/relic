import { beforeAll, describe, expect, mock, test } from "bun:test";
import type { Id } from "@repo/backend";
import { fingerprintPublicKey } from "@repo/backend/convex/lib/accessRequestSchema";
import { exportPublicKey, generateRSAKeyPair } from "@repo/crypto";
import {
  checkPublicationReview,
  environmentShareAction,
  type EnvironmentReview,
  preparePublication,
} from "./environment-share";

const entry = (folder: string | null, key: string) => ({
  folder,
  key,
  folderId: folder === null ? null : (`folder-id-${folder}` as Id<"folder">),
  encryptedValue: `ciphertext-${folder}-${key}`,
});

let review: EnvironmentReview;

beforeAll(async () => {
  const recipientPublicKey = await exportPublicKey((await generateRSAKeyPair()).publicKey);
  review = {
    descriptor: {
      projectId: "project_1" as Id<"project">,
      environmentId: "environment_1" as Id<"environment">,
      environment: "staging",
      ownerId: "alice",
      ownerEmail: "alice@example.invalid",
      recipientId: "bob",
      recipientEmail: "bob@example.invalid",
      recipientFingerprint: await fingerprintPublicKey(recipientPublicKey),
      sourceDigest: "source-digest",
      revision: 4,
    },
    projectName: "Shop",
    encryptedProjectKey: "wrapped-project-key",
    recipientPublicKey,
    entries: [
      entry("db", "URL"),
      entry("api", "TOKEN"),
      entry(null, "b_KEY"),
      entry("db", "FLAG"),
      entry("Zeta", "URL"),
      entry(null, "Z_KEY"),
    ],
  };
});

describe("environmentShareAction", () => {
  test("names every field in order, for a new share and for a refresh", () => {
    const { descriptor } = review;
    const facts = {
      projectId: descriptor.projectId,
      projectName: "Shop",
      environmentId: descriptor.environmentId,
      environment: "staging",
      ownerId: "alice",
      ownerEmail: "alice@example.invalid",
      recipientId: "bob",
      recipientEmail: "bob@example.invalid",
      recipientFingerprint: descriptor.recipientFingerprint,
      revision: 4,
      sourceDigest: "source-digest",
      entries: [
        { folder: null, key: "Z_KEY" },
        { folder: null, key: "b_KEY" },
        { folder: "Zeta", key: "URL" },
        { folder: "api", key: "TOKEN" },
        { folder: "db", key: "FLAG" },
        { folder: "db", key: "URL" },
      ],
    };
    // Compared as text, because the order of the fields counts too.
    expect(JSON.stringify(environmentShareAction(review, null))).toBe(
      JSON.stringify({ kind: "env.share", shareId: null, ...facts }),
    );
    expect(JSON.stringify(environmentShareAction(review, "share_1"))).toBe(
      JSON.stringify({ kind: "env.refresh", shareId: "share_1", ...facts }),
    );
  });

  test("leaves the review as it was", () => {
    const before = structuredClone(review);
    environmentShareAction(review, null);
    expect(review).toEqual(before);
  });

  test("does not depend on the order of the server's entries", () => {
    const reversed = { ...review, entries: [...review.entries].reverse() };
    expect(environmentShareAction(reversed, null)).toEqual(environmentShareAction(review, null));
  });

  test("holds no ciphertext, wrapped key, public key or folder ID", () => {
    const text = JSON.stringify(environmentShareAction(review, null));
    for (const { encryptedValue, folderId } of review.entries) {
      expect(text).not.toContain(encryptedValue);
      if (folderId) expect(text).not.toContain(folderId);
    }
    expect(text).not.toContain(review.encryptedProjectKey);
    expect(text).not.toContain(review.recipientPublicKey);
  });
});

test("the checks of a review refuse the same cases as a publication, before the question", async () => {
  const unverified = "The environment recipient or owner could not be verified.";
  const unsafe = "Unsafe or ambiguous environment share selection.";
  const count = "An environment share requires 1–100 keys.";
  const { descriptor } = review;
  const cases: Array<[EnvironmentReview, string]> = [
    [{ ...review, descriptor: { ...descriptor, ownerId: "mallory" } }, unverified],
    [{ ...review, descriptor: { ...descriptor, recipientId: "alice" } }, unverified],
    [{ ...review, descriptor: { ...descriptor, recipientEmail: "" } }, unverified],
    [{ ...review, descriptor: { ...descriptor, recipientFingerprint: "other" } }, unverified],
    [{ ...review, entries: [] }, count],
    [{ ...review, entries: Array.from({ length: 101 }, (_, i) => entry(null, `K${i}`)) }, count],
    [{ ...review, entries: [entry(null, "PATH")] }, unsafe],
    [{ ...review, entries: [entry("a/b", "URL")] }, unsafe],
    [{ ...review, entries: [entry("db", "URL"), entry("DB", "url")] }, unsafe],
  ];
  const confirm = mock(async () => true);
  const unlock = mock(async (): Promise<CryptoKey> => {
    throw new Error("unlocked");
  });
  for (const [changed, message] of cases) {
    await expect(checkPublicationReview(changed, "alice")).rejects.toThrow(message);
    await expect(preparePublication(changed, "alice", confirm, unlock)).rejects.toThrow(message);
  }
  expect(confirm).not.toHaveBeenCalled();
  expect(unlock).not.toHaveBeenCalled();
  await expect(checkPublicationReview(review, "alice")).resolves.toBeUndefined();
});
