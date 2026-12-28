import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import { findUser, type User } from "./data";
import type { EmailData } from "./emails/data";
import { isOrganizationAdmin, listOrganizationMembers } from "./organizations";

type Recipient = Pick<User, "_id" | "email" | "banned">;

/** Sends an email after the mutation commits. A deactivated account gets none. */
export async function queueEmail(
  ctx: Pick<MutationCtx, "scheduler">,
  recipient: Recipient | null,
  data: EmailData,
): Promise<boolean> {
  if (!recipient?.email || recipient.banned) return false;
  await ctx.scheduler.runAfter(0, internal.emails._send, {
    userId: recipient._id,
    to: recipient.email,
    data,
  });
  return true;
}

export async function listOrganizationAdmins(
  ctx: Pick<MutationCtx, "db" | "runQuery">,
  organizationId: string,
): Promise<User[]> {
  const members = await listOrganizationMembers(ctx, organizationId);
  const admins = await Promise.all(
    members
      .filter((member) => isOrganizationAdmin(member.role))
      .map((member) => findUser(ctx, member.userId)),
  );
  return admins.filter((admin) => admin !== null);
}

export async function queueEmailToAdmins(
  ctx: Pick<MutationCtx, "db" | "runQuery" | "scheduler">,
  organizationId: string,
  data: EmailData,
): Promise<void> {
  for (const admin of await listOrganizationAdmins(ctx, organizationId)) {
    await queueEmail(ctx, admin, data);
  }
}

/** Records that a person got a one-time notice. False when they already had it. */
export async function claimNotice(
  ctx: Pick<MutationCtx, "db">,
  userId: string,
  key: string,
): Promise<boolean> {
  const existing = await ctx.db
    .query("emailNotice")
    .withIndex("by_user_key", (q) => q.eq("userId", userId).eq("key", key))
    .first();
  if (existing) return false;
  await ctx.db.insert("emailNotice", { userId, key, sentAt: Date.now() });
  return true;
}
