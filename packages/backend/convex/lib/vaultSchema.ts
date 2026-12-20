import { defineTable } from "convex/server";
import { v } from "convex/values";

// 256 bytes from RSA-OAEP-2048 wrapping, encoded as padded base64.
export const RSA_WRAPPED_AES_KEY = /^[A-Za-z0-9+/]{342}==$/;

// Private vault envelopes. Never wrapped with a project key: `wrappedKey` is the item's data key
// wrapped for the owner's RSA public key, and every title, field and binding lives in `ciphertext`.
export const vaultTables = {
  vaultItem: defineTable({
    ownerId: v.string(),
    ref: v.string(),
    revision: v.number(),
    updatedAt: v.number(),
    ciphertext: v.string(),
    wrappedKey: v.string(),
  }).index("by_owner_ref", ["ownerId", "ref"]),
};
