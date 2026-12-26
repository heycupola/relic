import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import {
  createProjectKey,
  encryptPrivateKeyWithPassword,
  encryptWithAES,
  exportPublicKey,
  generateRSAKeyPair,
  generateSalt,
} from "@repo/crypto";
import * as apiModule from "./api";
import { VaultItemNotFoundError } from "./vault-model";
import { getVaultItem, openVaultItem, sealVaultItem, type VaultRecord } from "./vault-store";

async function owner(id: string) {
  const pair = await generateRSAKeyPair();
  return { id, publicKey: await exportPublicKey(pair.publicKey), privateKey: pair.privateKey };
}

describe("vault envelopes", () => {
  let alice: Awaited<ReturnType<typeof owner>>;
  let bob: Awaited<ReturnType<typeof owner>>;
  const record: VaultRecord = {
    id: crypto.randomUUID(),
    name: "Sandbox payments account",
    kind: "login",
    fields: { username: "user@example.invalid", password: "synthetic value for round trips" },
    revision: 0,
    updatedAt: 0,
    links: [
      {
        projectId: "project_local",
        environmentId: "env_dev",
        environment: "development",
        profile: "worker",
        field: "password",
        as: "PAYMENT_PASSWORD",
        override: false,
      },
    ],
  };

  beforeAll(async () => {
    [alice, bob] = await Promise.all([owner("alice"), owner("bob")]);
  });

  test("only encrypted content, an opaque ref and concurrency metadata cross the API", async () => {
    const first = await sealVaultItem(alice, record);
    expect(Object.keys(first).sort()).toEqual([
      "ciphertext",
      "expectedRevision",
      "ownerId",
      "publicKey",
      "ref",
      "wrappedKey",
    ]);
    expect(first.expectedRevision).toBe(0);
    for (const value of [
      record.name,
      ...Object.values(record.fields),
      "PAYMENT_PASSWORD",
      "project_local",
    ]) {
      expect(JSON.stringify(first)).not.toContain(value);
    }
    const opened = await openVaultItem(alice, { ...first, revision: 1, updatedAt: 123 });
    expect(opened).toEqual({ ...record, revision: 1, updatedAt: 123 });
    const next = await sealVaultItem(alice, opened);
    expect(next.ref).toBe(first.ref);
    expect(next.expectedRevision).toBe(1);
    expect(next.wrappedKey).not.toBe(first.wrappedKey);
    expect(next.ciphertext).not.toBe(first.ciphertext);
    expect(await openVaultItem(alice, { ...next, revision: 2, updatedAt: 456 })).toEqual({
      ...record,
      revision: 2,
      updatedAt: 456,
    });
  });

  test("refuses a mismatched user key pair before a write", async () => {
    await expect(sealVaultItem({ ...alice, publicKey: bob.publicKey }, record)).rejects.toThrow();
  });

  test("rejects a substituted wrapper, ref, revision or identity", async () => {
    const row = { ...(await sealVaultItem(alice, record)), revision: 1, updatedAt: 123 };
    const other = await sealVaultItem(alice, record);
    for (const changed of [
      { ...row, ref: crypto.randomUUID() },
      { ...row, revision: 2 },
      { ...row, wrappedKey: other.wrappedKey },
      { ...row, ciphertext: other.ciphertext },
    ]) {
      await expect(openVaultItem(alice, changed)).rejects.toThrow("Could not open");
    }
    await expect(openVaultItem(bob, row)).rejects.toThrow("Could not open");
    await expect(openVaultItem({ ...alice, id: "bob" }, row)).rejects.toThrow("Could not open");
  });

  test("invalid decrypted JSON is never echoed in an error", async () => {
    const { projectKey, encryptedProjectKey } = await createProjectKey(alice.publicKey);
    const ciphertext = await encryptWithAES(projectKey, "private malformed text");
    const result = openVaultItem(alice, {
      ref: record.id,
      revision: 1,
      updatedAt: 0,
      wrappedKey: encryptedProjectKey,
      ciphertext,
    });
    await expect(result).rejects.toThrow(
      "Could not open a vault item. Check your key and reload the vault.",
    );
  });

  test("does not allow a dangling field, duplicate link or unsafe destination", async () => {
    const link = record.links[0]!;
    for (const links of [
      [{ ...link, field: "url" }],
      [link, { ...link, as: link.as.toLowerCase() }],
      [{ ...link, as: "PATH" }],
      [{ ...link, environment: "production" }],
    ]) {
      await expect(sealVaultItem(alice, { ...record, links })).rejects.toThrow();
    }
  });
});

test("a missing item is a VaultItemNotFoundError", async () => {
  const password = "synthetic master password";
  const pair = await generateRSAKeyPair();
  const salt = generateSalt();
  const encryptedPrivateKey = await encryptPrivateKeyWithPassword(pair.privateKey, password, salt);
  const publicKey = await exportPublicKey(pair.publicKey);
  const apiSpy = spyOn(apiModule, "getApi").mockReturnValue({
    getFullUser: async () => ({ id: "alice", publicKey, encryptedPrivateKey, salt }),
    withClient: async () => null,
  } as unknown as apiModule.ProtectedApi);
  const passwordSpy = spyOn(auth, "getPasswordFromStorage").mockResolvedValue(password);
  try {
    const err = await getVaultItem(crypto.randomUUID()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultItemNotFoundError);
    expect(err).toMatchObject({ code: "item_not_found", message: "Vault item not found." });
  } finally {
    apiSpy.mockRestore();
    passwordSpy.mockRestore();
  }
});
