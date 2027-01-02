import type { Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { betterAuthAdapter } from "./betterAuthStore";
import { insertActionLog } from "./data";
import type { unlockMethodKind } from "./unlockSchema";

export const DEFAULT_PASSKEY_NAME = "Passkey";

/**
 * Deletes every copy of an account: they all open a private key that is no longer in use.
 * Returns the kind of each one.
 */
export async function deleteUnlockMethods(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
): Promise<Infer<typeof unlockMethodKind>[]> {
  const rows = await ctx.db
    .query("unlockMethod")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.map((row) => row.kind);
}

/** The account's sign-in passkey with this credential, or null for an unknown or foreign one. */
export async function findOwnPasskey(
  ctx: Pick<MutationCtx, "runQuery">,
  userId: string,
  credentialId: string,
): Promise<{ name: string } | null> {
  const passkey = await ctx.runQuery(betterAuthAdapter.findOne, {
    model: "passkey",
    where: [
      { field: "credentialID", value: credentialId },
      { field: "userId", value: userId },
    ],
  });
  if (!passkey) return null;
  const name = typeof passkey.name === "string" ? passkey.name : "";
  return { name: name || DEFAULT_PASSKEY_NAME };
}

/** A deleted sign-in passkey can't open anything anymore, so its copy goes with it. */
export async function deletePasskeyCopy(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  passkey: { userId: string; credentialID: string; name?: string | null },
): Promise<void> {
  const rows = await ctx.db
    .query("unlockMethod")
    .withIndex("by_credential", (q) => q.eq("credentialId", passkey.credentialID))
    .collect();
  const own = rows.filter((row) => row.userId === passkey.userId);
  if (own.length === 0) return;
  for (const row of own) await ctx.db.delete(row._id);
  await insertActionLog(ctx, {
    userId: passkey.userId,
    action: "user.passkey_unlock_removed",
    metadata: { passkeyName: passkey.name || DEFAULT_PASSKEY_NAME },
  });
}
