import { expect, test } from "bun:test";
import vector from "../../../packages/crypto/testdata/bound-secret-vector.json";
import { decryptSecret } from "./vault-crypto";

test("reads location-bound values written by packages/crypto and rejects moved ones", async () => {
  const key = await crypto.subtle.importKey(
    "raw",
    Buffer.from(vector.projectKey, "base64"),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  for (const secret of vector.secrets) {
    expect(await decryptSecret(key, secret.encryptedValue, secret)).toBe(secret.plaintext);
    await expect(
      decryptSecret(key, secret.encryptedValue, { ...secret, key: "OTHER" }),
    ).rejects.toThrow();
  }
});
