import { describe, expect, test } from "bun:test";
import type { AccountKeys } from "@repo/auth";
import {
  createUserKeys,
  decryptPrivateKeyWithPassword,
  generateAESKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
  importPublicKey,
} from "@repo/crypto";
import { buildVaultRewrap, loadVaultEnvelopes, VaultRewrapError } from "./vaultRewrap";

const OLD_PASSWORD = "old synthetic password";
const NEW_PASSWORD = "new synthetic password";
const CIPHERTEXT = "c3ludGhldGljLWNpcGhlcnRleHQ=";

function openWith(password: string, keys: AccountKeys): Promise<CryptoKey | null> {
  return decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, password, keys.salt);
}

async function rawKey(key: CryptoKey): Promise<string> {
  return Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64");
}

async function makeItem(publicKey: string, revision: number) {
  const dataKey = await generateAESKey();
  return {
    dataKey,
    item: {
      ref: crypto.randomUUID(),
      revision,
      updatedAt: 1,
      ciphertext: CIPHERTEXT,
      wrappedKey: await wrapAESKeyWithRSA(dataKey, await importPublicKey(publicKey)),
    },
  };
}

function pager(pages: Array<{ items: unknown[]; cursor: string | null }>) {
  const cursors: Array<string | null> = [];
  const fetchPage = async (cursor: string | null) => {
    cursors.push(cursor);
    const index = cursor === null ? 0 : Number(cursor.slice("page-".length));
    const page = pages[index];
    if (!page) throw new Error("unexpected cursor");
    return page;
  };
  return { fetchPage, cursors };
}

async function setup() {
  const [oldKeys, newKeys] = await Promise.all([
    createUserKeys(OLD_PASSWORD),
    createUserKeys(NEW_PASSWORD),
  ]);
  const [a, b, c] = await Promise.all([
    makeItem(oldKeys.publicKey, 1),
    makeItem(oldKeys.publicKey, 4),
    makeItem(oldKeys.publicKey, 2),
  ]);
  const unlock = {
    encryptedPrivateKey: oldKeys.encryptedPrivateKey,
    salt: oldKeys.salt,
    publicKey: oldKeys.publicKey,
    unlock: (keys: AccountKeys) => openWith(OLD_PASSWORD, keys),
  };
  return { oldKeys, newKeys, items: [a, b, c], unlock };
}

describe("buildVaultRewrap", () => {
  test("rewraps every item across two pages for the new public key", async () => {
    const { oldKeys, newKeys, items, unlock } = await setup();
    const { fetchPage, cursors } = pager([
      { items: [items[0]!.item, items[1]!.item], cursor: "page-1" },
      { items: [items[2]!.item], cursor: null },
    ]);

    const result = await buildVaultRewrap({
      fetchPage,
      loadUnlockMaterial: async () => unlock,
      newPublicKey: newKeys.publicKey,
    });

    expect(cursors).toEqual([null, "page-1"]);
    expect(result!.map(({ ref, revision }) => ({ ref, revision }))).toEqual(
      items.map(({ item }) => ({ ref: item.ref, revision: item.revision })),
    );
    expect(JSON.stringify(result)).not.toContain(CIPHERTEXT);

    const newPrivate = await decryptPrivateKeyWithPassword(
      newKeys.encryptedPrivateKey,
      NEW_PASSWORD,
      newKeys.salt,
    );
    const oldPrivate = await decryptPrivateKeyWithPassword(
      oldKeys.encryptedPrivateKey,
      OLD_PASSWORD,
      oldKeys.salt,
    );
    for (const [index, entry] of result!.entries()) {
      expect(entry.wrappedKey).not.toBe(items[index]!.item.wrappedKey);
      const unwrapped = await unwrapAESKeyWithRSA(entry.wrappedKey, newPrivate);
      expect(await rawKey(unwrapped)).toBe(await rawKey(items[index]!.dataKey));
      await expect(unwrapAESKeyWithRSA(entry.wrappedKey, oldPrivate)).rejects.toThrow();
    }
  });

  test("returns undefined for an empty vault without reading the keys", async () => {
    const { newKeys } = await setup();
    let unlockReads = 0;

    const result = await buildVaultRewrap({
      fetchPage: async () => ({ items: [], cursor: null }),
      loadUnlockMaterial: async () => {
        unlockReads++;
        return { unlock: async () => null };
      },
      newPublicKey: newKeys.publicKey,
    });

    expect(result).toBeUndefined();
    expect(unlockReads).toBe(0);
  });

  test.each([
    ["device is locked", { unlock: async () => null }, "LOCKED"],
    ["encrypted private key is missing", { encryptedPrivateKey: null }, "NO_KEYS"],
    ["salt is missing", { salt: undefined }, "NO_KEYS"],
    [
      "password is wrong",
      { unlock: (keys: AccountKeys) => openWith("wrong password", keys) },
      "DECRYPTION_FAILED",
    ],
  ] as const)("aborts when the %s", async (_label, override, code) => {
    const { newKeys, items, unlock } = await setup();

    const attempt = buildVaultRewrap({
      fetchPage: async () => ({ items: [items[0]!.item], cursor: null }),
      loadUnlockMaterial: async () => ({ ...unlock, ...override }),
      newPublicKey: newKeys.publicKey,
    });

    await expect(attempt).rejects.toBeInstanceOf(VaultRewrapError);
    await expect(attempt).rejects.toMatchObject({ code });
  });

  test("aborts when an item is wrapped for a different key", async () => {
    const { newKeys, unlock } = await setup();
    const foreign = await makeItem(newKeys.publicKey, 1);

    await expect(
      buildVaultRewrap({
        fetchPage: async () => ({ items: [foreign.item], cursor: null }),
        loadUnlockMaterial: async () => unlock,
        newPublicKey: newKeys.publicKey,
      }),
    ).rejects.toMatchObject({ code: "REWRAP_FAILED" });
  });

  test("aborts when the new public key is invalid", async () => {
    const { items, unlock } = await setup();

    await expect(
      buildVaultRewrap({
        fetchPage: async () => ({ items: [items[0]!.item], cursor: null }),
        loadUnlockMaterial: async () => unlock,
        newPublicKey: "not-a-key",
      }),
    ).rejects.toMatchObject({ code: "REWRAP_FAILED" });
  });

  test("error messages never include refs or wrapped keys", async () => {
    const { newKeys, items, unlock } = await setup();
    const item = items[0]!.item;

    const error = await buildVaultRewrap({
      fetchPage: async () => ({ items: [item], cursor: null }),
      loadUnlockMaterial: async () => ({
        ...unlock,
        unlock: (keys) => openWith("wrong password", keys),
      }),
      newPublicKey: newKeys.publicKey,
    }).then(
      () => {
        throw new Error("expected rotation to fail");
      },
      (err: unknown) => err as Error,
    );

    expect(error).toBeInstanceOf(VaultRewrapError);
    expect(error.message).not.toContain(item.ref);
    expect(error.message).not.toContain(item.wrappedKey);
    expect(error.message).not.toContain("wrong password");
  });
});

describe("loadVaultEnvelopes", () => {
  test("rejects malformed pages and items", async () => {
    const { items } = await setup();
    const good = items[0]!.item;
    const malformed: unknown[] = [
      null,
      { items: "nope", cursor: null },
      { items: [], cursor: 7 },
      { items: [], cursor: "" },
      { items: [{ ...good, ref: "not-a-uuid" }], cursor: null },
      { items: [{ ...good, revision: 0 }], cursor: null },
      { items: [{ ...good, revision: 1.5 }], cursor: null },
      { items: [{ ...good, wrappedKey: "short" }], cursor: null },
      { items: [good, good], cursor: null },
    ];

    for (const page of malformed) {
      await expect(loadVaultEnvelopes(async () => page)).rejects.toMatchObject({
        code: "MALFORMED_VAULT",
      });
    }
  });

  test("rejects a duplicate ref across pages and a repeated cursor", async () => {
    const { items } = await setup();
    const item = items[0]!.item;

    const duplicate = pager([
      { items: [item], cursor: "page-1" },
      { items: [item], cursor: null },
    ]);
    await expect(loadVaultEnvelopes(duplicate.fetchPage)).rejects.toMatchObject({
      code: "MALFORMED_VAULT",
    });

    const looping = pager([
      { items: [], cursor: "page-1" },
      { items: [], cursor: "page-1" },
    ]);
    await expect(loadVaultEnvelopes(looping.fetchPage)).rejects.toMatchObject({
      code: "MALFORMED_VAULT",
    });
  });
});
