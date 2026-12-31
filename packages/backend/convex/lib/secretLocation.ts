import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { notFoundError } from "./errors";
import { generateSlug } from "./helpers";

export interface SecretLocation {
  environmentId: Id<"environment">;
  folderId: Id<"folder"> | null;
}

/**
 * Finds an environment, and a folder in it, by name.
 *
 * Call this directly and not through `ctx.runQuery`. In production, Convex drops the code of an
 * error that crosses a nested query, so the client only gets "Server Error".
 */
export async function loadSecretLocation(
  ctx: Pick<QueryCtx, "db">,
  args: { projectId: Id<"project">; environmentName: string; folderName?: string },
): Promise<SecretLocation> {
  const environment: Doc<"environment"> | null = await ctx.db
    .query("environment")
    .withIndex("by_project_and_slug", (q) =>
      q.eq("projectId", args.projectId).eq("slug", generateSlug(args.environmentName)),
    )
    .first();
  if (!environment) throw notFoundError("environment");
  if (!args.folderName) return { environmentId: environment._id, folderId: null };

  const folderSlug = generateSlug(args.folderName);
  const folder = await ctx.db
    .query("folder")
    .withIndex("by_environment_and_slug", (q) =>
      q.eq("environmentId", environment._id).eq("slug", folderSlug),
    )
    .first();
  if (!folder) throw notFoundError("folder");
  return { environmentId: environment._id, folderId: folder._id };
}
