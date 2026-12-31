import { defineTable } from "convex/server";
import { v } from "convex/values";

export const unlockMethodKind = v.union(v.literal("recovery_code"), v.literal("passkey"));

/** What opened the private key when a password was set without the old one. */
export const passwordResetSource = v.union(unlockMethodKind, v.literal("device"));

export const deviceLinkStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("denied"),
);

export const unlockTables = {
  // Other encrypted copies of the account's private key, next to the one that the master
  // password opens. The server never gets the recovery code or the passkey's PRF output.
  unlockMethod: defineTable({
    userId: v.string(),
    kind: unlockMethodKind,
    /** The public key that this copy belongs to. A key rotation deletes every copy. */
    publicKey: v.string(),
    salt: v.string(),
    wrappedPrivateKey: v.string(),
    /** Passkeys only: the WebAuthn credential whose PRF output opens the copy. */
    credentialId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_credential", ["credentialId"]),
  // A signed-in device without the private key asks for it. A device that has it answers with a
  // copy that only the asking device can open. Rows live for minutes.
  deviceLink: defineTable({
    userId: v.string(),
    deviceName: v.string(),
    /** One-time key of the asking device. The code that people compare is computed from it. */
    publicKey: v.string(),
    status: deviceLinkStatus,
    sealedPrivateKey: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_expiresAt", ["expiresAt"]),
};
