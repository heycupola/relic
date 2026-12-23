import { describe, expect, test } from "bun:test";
import {
  decryptSecret,
  decryptWithAES,
  encryptBoundSecret,
  encryptSecret,
  generateAESKey,
  isBoundSecret,
  reEncryptHistoryEntries,
} from "./index";
import vector from "./testdata/bound-secret-vector.json";

const location = { key: "API_KEY", environmentId: "env_dev", folderId: "folder_api" };

describe("bound secrets", () => {
  test("decrypts at its own location", async () => {
    const key = await generateAESKey();
    const encrypted = await encryptBoundSecret(key, "value", location);
    expect(isBoundSecret(encrypted)).toBe(true);
    expect(await decryptSecret(key, encrypted, location)).toBe("value");
  });

  test.each([
    ["another key", { ...location, key: "OTHER_KEY" }],
    ["another environment", { ...location, environmentId: "env_prod" }],
    ["another folder", { ...location, folderId: "folder_web" }],
    ["the environment root", { ...location, folderId: null }],
    ["shifted field boundaries", { ...location, environmentId: "env_devf", folderId: "older_api" }],
  ])("rejects a value moved to %s", async (_name, moved) => {
    const key = await generateAESKey();
    const encrypted = await encryptBoundSecret(key, "value", location);
    await expect(decryptSecret(key, encrypted, moved)).rejects.toThrow();
  });

  test("cannot be downgraded by removing the prefix", async () => {
    const key = await generateAESKey();
    const encrypted = await encryptBoundSecret(key, "value", location);
    await expect(decryptSecret(key, encrypted.slice(3), location)).rejects.toThrow();
  });

  test("fails instead of returning garbage in clients without support", async () => {
    const key = await generateAESKey();
    await expect(
      decryptWithAES(key, await encryptBoundSecret(key, "value", location)),
    ).rejects.toThrow();
  });

  test("needs a known environment", async () => {
    const key = await generateAESKey();
    const encrypted = await encryptBoundSecret(key, "value", location);
    await expect(decryptSecret(key, encrypted, { key: location.key })).rejects.toThrow(
      "environment is unknown",
    );
  });

  test("still reads unbound values without a location check", async () => {
    const key = await generateAESKey();
    expect(await decryptSecret(key, await encryptSecret(key, "value"), { key: "ANY" })).toBe(
      "value",
    );
  });

  test("rotation keeps each value's format and location", async () => {
    const [oldKey, newKey] = [await generateAESKey(), await generateAESKey()];
    const [bound, unbound] = await reEncryptHistoryEntries(
      [
        { id: "1", ...location, encryptedValue: await encryptBoundSecret(oldKey, "a", location) },
        { id: "2", ...location, encryptedValue: await encryptSecret(oldKey, "b") },
      ],
      oldKey,
      newKey,
    );
    expect(isBoundSecret(bound!.newEncryptedValue)).toBe(true);
    expect(isBoundSecret(unbound!.newEncryptedValue)).toBe(false);
    expect(await decryptSecret(newKey, bound!.newEncryptedValue, location)).toBe("a");
    expect(await decryptSecret(newKey, unbound!.newEncryptedValue, location)).toBe("b");
  });

  test("reads the shared vector", async () => {
    const key = await crypto.subtle.importKey(
      "raw",
      Buffer.from(vector.projectKey, "base64"),
      "AES-GCM",
      false,
      ["decrypt"],
    );
    for (const secret of vector.secrets) {
      expect(await decryptSecret(key, secret.encryptedValue, secret)).toBe(secret.plaintext);
    }
  });
});
