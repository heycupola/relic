import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { assertProjectAccess } from "./lib/access";
import {
  agentOutcomeValidator,
  assertAgentOutcome,
  assertAgentRequest,
  MAX_AGENT_RUNS,
  summarizeAgentRun,
} from "./lib/agentRun";
import { findUser, getProjectOrThrow, insertActionLog } from "./lib/data";
import { createError, ErrorCode, notFoundError } from "./lib/errors";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { checkRateLimit } from "./lib/rateLimit";
import { ErrorSeverity } from "./lib/types";
import { generateSlug } from "./lib/helpers";

/**
 * Records that an agent asked to run a command. The entry holds key names and the number of the
 * policy entry. The command never comes here, because its arguments can contain secrets.
 */
export const recordAgentRequest = protectedMutation({
  args: {
    projectId: v.id("project"),
    environmentName: v.string(),
    folderName: v.optional(v.string()),
    /** Absent when the names are not known before the approval. */
    keys: v.optional(v.array(v.string())),
    /** The command gets every key of the location, not a chosen list. */
    allKeys: v.optional(v.boolean()),
    /** Position of the [[agent.commands]] entry in relic.toml, from 1. */
    rule: v.optional(v.number()),
    profile: v.optional(v.string()),
  },
  returns: v.object({ runId: v.id("actionLog") }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    assertAgentRequest(args);
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);

    // The stored names come from the project, so a caller cannot write free text here.
    const environment = await ctx.db
      .query("environment")
      .withIndex("by_project_and_slug", (q) =>
        q.eq("projectId", project._id).eq("slug", generateSlug(args.environmentName)),
      )
      .first();
    if (!environment) throw notFoundError("environment");
    let folder: Doc<"folder"> | null = null;
    if (args.folderName !== undefined) {
      const slug = generateSlug(args.folderName);
      folder = await ctx.db
        .query("folder")
        .withIndex("by_environment_and_slug", (q) =>
          q.eq("environmentId", environment._id).eq("slug", slug),
        )
        .first();
      if (!folder) throw notFoundError("folder");
    }

    const runId = await insertActionLog(ctx, {
      action: "agent.requested",
      projectId: project._id,
      projectName: project.name,
      environmentId: environment._id,
      environmentName: environment.name,
      userId: ctx.userId,
      metadata: {
        folderId: folder?._id,
        folderName: folder?.name,
        agentKeys: args.keys,
        allKeys: args.allKeys === true ? true : undefined,
        agentRule: args.rule,
        agentProfile: args.profile,
      },
    });
    return { runId };
  },
});

/** Adds the decision or the result to a request of the same person. */
export const recordAgentOutcome = protectedMutation({
  args: { runId: v.id("actionLog"), outcome: agentOutcomeValidator },
  returns: v.object({ recorded: v.boolean() }),
  handler: async (ctx, { runId, outcome }) => {
    await checkRateLimit(ctx, "write");
    assertAgentOutcome(outcome);
    const request = await ctx.db.get(runId);
    if (!request || request.action !== "agent.requested" || request.userId !== ctx.userId) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "Agent request not found",
        severity: ErrorSeverity.Medium,
      });
    }

    const action = `agent.${outcome.type}` as const;
    const entries = await ctx.db
      .query("actionLog")
      .withIndex("by_agent_run", (q) => q.eq("metadata.agentRunId", runId))
      .collect();
    const has = (name: Doc<"actionLog">["action"]) => entries.some((e) => e.action === name);
    // The first answer stands: one decision for each request, and a result only after approval.
    const outOfOrder =
      outcome.type === "finished"
        ? !has("agent.approved") || has("agent.finished")
        : has("agent.approved") || has("agent.denied");
    if (outOfOrder) return { recorded: false };

    await insertActionLog(ctx, {
      action,
      projectId: request.projectId,
      projectName: request.projectName,
      environmentId: request.environmentId,
      environmentName: request.environmentName,
      userId: ctx.userId,
      metadata: {
        agentRunId: runId,
        folderId: request.metadata?.folderId,
        folderName: request.metadata?.folderName,
        agentKeys: request.metadata?.agentKeys,
        allKeys: request.metadata?.allKeys,
        agentRule: request.metadata?.agentRule,
        agentProfile: request.metadata?.agentProfile,
        ...(outcome.type === "approved" ? { agentApproval: outcome.approval } : {}),
        ...(outcome.type === "denied" ? { agentDenial: outcome.reason } : {}),
        ...(outcome.type === "finished"
          ? {
              exitCode: outcome.exitCode,
              signal: outcome.signal,
              timedOut: outcome.timedOut === true ? true : undefined,
              agentStarted: outcome.started === false ? false : undefined,
              durationMs: outcome.durationMs,
            }
          : {}),
      },
    });
    return { recorded: true };
  },
});

/** The newest agent runs of a project, one row for each request. */
export const listAgentRuns = protectedQuery({
  args: {
    projectId: v.id("project"),
    limit: v.optional(v.number()),
    since: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_AGENT_RUNS) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: `limit must be a whole number from 1 to ${MAX_AGENT_RUNS}`,
        severity: ErrorSeverity.Low,
      });
    }
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project, { skipArchivedCheck: true });

    const requests = await ctx.db
      .query("actionLog")
      .withIndex("by_project_action", (q) => {
        const base = q.eq("projectId", project._id).eq("action", "agent.requested");
        return args.since === undefined ? base : base.gte("timestamp", args.since);
      })
      .order("desc")
      .take(limit + 1);

    const emails = new Map<string, string | null>();
    const runs = [];
    for (const request of requests.slice(0, limit)) {
      if (!emails.has(request.userId)) {
        emails.set(request.userId, (await findUser(ctx, request.userId))?.email ?? null);
      }
      const entries = await ctx.db
        .query("actionLog")
        .withIndex("by_agent_run", (q) => q.eq("metadata.agentRunId", request._id))
        .collect();
      runs.push({
        ...summarizeAgentRun(request, entries),
        userId: request.userId,
        userEmail: emails.get(request.userId) ?? null,
      });
    }
    return { projectName: project.name, runs, hasMore: requests.length > limit };
  },
});

/**
 * What agents asked for since a point in time, newest first and in pages. It has only what a
 * suggestion for a smaller policy needs: no person and no result.
 */
export const listAgentRequests = protectedQuery({
  args: {
    projectId: v.id("project"),
    since: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { projectId, since, paginationOpts }) => {
    const project = await getProjectOrThrow(ctx, projectId);
    await assertProjectAccess(ctx, project, { skipArchivedCheck: true });
    const result = await ctx.db
      .query("actionLog")
      .withIndex("by_project_action", (q) =>
        q.eq("projectId", project._id).eq("action", "agent.requested").gte("timestamp", since),
      )
      .order("desc")
      .paginate(paginationOpts);
    return {
      isDone: result.isDone,
      continueCursor: result.continueCursor,
      page: result.page.map(({ timestamp, environmentName, metadata }) => ({
        requestedAt: timestamp,
        environment: environmentName ?? null,
        /** Null when the request can have had any key. */
        keys: metadata?.allKeys === true ? null : (metadata?.agentKeys ?? null),
        rule: metadata?.agentRule ?? null,
      })),
    };
  },
});
