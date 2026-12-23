import { beforeAll, describe, expect, mock, test } from "bun:test";
import type { Id } from "@repo/backend";
import { fingerprintPublicKey } from "@repo/backend/convex/lib/accessRequestSchema";
import {
  createProjectKey,
  encryptBoundSecret,
  encryptWithAES,
  exportPublicKey,
  generateRSAKeyPair,
} from "@repo/crypto";
import {
  type EnvironmentDelivery,
  type EnvironmentReview,
  openPublication,
  preparePublication,
} from "./environment-share";

async function makeIdentity(id: string) {
  const pair = await generateRSAKeyPair();
  return {
    id,
    publicKey: await exportPublicKey(pair.publicKey),
    unlock: async () => pair.privateKey,
  };
}

describe("environment share client", () => {
  let owner: Awaited<ReturnType<typeof makeIdentity>>;
  let recipient: Awaited<ReturnType<typeof makeIdentity>>;
  let review: EnvironmentReview;
  let delivery: EnvironmentDelivery;

  beforeAll(async () => {
    [owner, recipient] = await Promise.all([makeIdentity("alice"), makeIdentity("bob")]);
    const { projectKey, encryptedProjectKey } = await createProjectKey(owner.publicKey);
    review = {
      descriptor: {
        projectId: "project" as Id<"project">,
        environmentId: "staging-id" as Id<"environment">,
        environment: "staging",
        ownerId: owner.id,
        ownerEmail: "alice@example.invalid",
        recipientId: recipient.id,
        recipientEmail: "bob@example.invalid",
        recipientFingerprint: await fingerprintPublicKey(recipient.publicKey),
        sourceDigest: "synthetic-source-digest",
        revision: 1,
      },
      entries: [
        {
          folder: null,
          folderId: null,
          key: "URL",
          encryptedValue: await encryptWithAES(projectKey, "fixture-root"),
        },
        {
          folder: "db",
          folderId: "folder-db" as Id<"folder">,
          key: "URL",
          encryptedValue: await encryptBoundSecret(projectKey, "fixture-db", {
            key: "URL",
            environmentId: "staging-id",
            folderId: "folder-db",
          }),
        },
        {
          folder: "db",
          folderId: "folder-db" as Id<"folder">,
          key: "FLAG",
          encryptedValue: await encryptWithAES(projectKey, "fixture-flag"),
        },
      ],
      projectName: "demo",
      encryptedProjectKey,
      recipientPublicKey: recipient.publicKey,
    };
    delivery = {
      ...(await preparePublication(review, owner.id, async () => true, owner.unlock)),
      entries: review.entries.map(({ key, folder }) => ({ key, folder })),
    };
  });

  test("a refusal or identity mismatch never unlocks project data", async () => {
    const unlock = mock(owner.unlock);
    const deny = mock(async () => false);
    await expect(preparePublication(review, owner.id, deny, unlock)).rejects.toThrow("Cancelled");
    const mismatch = { ...review, recipientPublicKey: owner.publicKey };
    await expect(preparePublication(mismatch, owner.id, deny, unlock)).rejects.toThrow("verified");
    await expect(preparePublication(review, "other", deny, unlock)).rejects.toThrow("verified");
    expect(deny).toHaveBeenCalledTimes(1);
    expect(unlock).not.toHaveBeenCalled();
  });

  test("new ciphertext per revision, no project wrapper or plaintext in the upload", async () => {
    const revision = { ...review, descriptor: { ...review.descriptor, revision: 2 } };
    const published = await preparePublication(revision, owner.id, async () => true, owner.unlock);
    expect(published.wrappedKey).not.toEqual(delivery.wrappedKey);
    expect(published.ciphertext).not.toEqual(delivery.ciphertext);
    expect(JSON.stringify(published)).not.toContain("fixture-");
    expect(JSON.stringify(published)).not.toContain(review.encryptedProjectKey);
    for (const entry of review.entries) {
      expect(JSON.stringify(published)).not.toContain(entry.encryptedValue);
    }
    await expect(
      openPublication({ ...delivery, ...published }, recipient, recipient.unlock),
    ).resolves.toEqual({ URL: "fixture-root" });
  });

  test("root, folder and profile are distinct even when keys have the same name", async () => {
    expect(await openPublication(delivery, recipient, recipient.unlock)).toEqual({
      URL: "fixture-root",
    });
    expect(await openPublication(delivery, recipient, recipient.unlock, { folder: "DB" })).toEqual({
      URL: "fixture-db",
      FLAG: "fixture-flag",
    });
    const profile = {
      name: "app",
      environment: "staging",
      bindings: [
        { key: "URL", folder: "db", as: "DATABASE_URL" },
        { key: "URL", as: "BASE_URL" },
      ],
    };
    expect(await openPublication(delivery, recipient, recipient.unlock, { profile })).toEqual({
      DATABASE_URL: "fixture-db",
      BASE_URL: "fixture-root",
    });
    for (const selection of [
      { folder: "absent" },
      { folder: "db", profile },
      { profile: { ...profile, environment: "production" } },
    ])
      await expect(
        openPublication(delivery, recipient, recipient.unlock, selection),
      ).rejects.toThrow();
  });

  test("binds the payload to the reviewed target and source, including folder names", async () => {
    const changed = [
      { projectId: "other" as Id<"project"> },
      { revision: 2 },
      { sourceDigest: "other" },
      { environment: "production" },
      { ownerId: "unknown" },
      { recipientEmail: "other@example.invalid" },
    ];
    for (const edit of changed) {
      const copy = { ...delivery, descriptor: { ...delivery.descriptor, ...edit } };
      await expect(openPublication(copy, recipient, recipient.unlock)).rejects.toThrow(
        "Cannot open",
      );
    }
    const misplaced = delivery.entries.map((entry) => ({
      ...entry,
      folder: entry.folder && "other",
    }));
    await expect(
      openPublication({ ...delivery, entries: misplaced }, recipient, recipient.unlock),
    ).rejects.toThrow("Cannot open");
    await expect(openPublication(delivery, recipient, owner.unlock)).rejects.toThrow("Cannot open");
    await expect(openPublication(delivery, owner, owner.unlock)).rejects.toThrow("account key");
  });

  test("refuses duplicate or reserved destinations before decryption", async () => {
    const unlock = mock(recipient.unlock);
    for (const entries of [
      [{ key: "PATH", folder: null }],
      [{ key: "RELIC_API_KEY", folder: "db" }],
      [...delivery.entries, { key: "url", folder: "DB" }],
    ])
      await expect(openPublication({ ...delivery, entries }, recipient, unlock)).rejects.toThrow();
    expect(unlock).not.toHaveBeenCalled();
  });
});
