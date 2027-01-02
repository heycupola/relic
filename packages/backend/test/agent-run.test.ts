import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { ErrorCode } from "../convex/lib/errors";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  mockBilling,
  modules,
  setPlan,
  type TestUser,
} from "./setup";

describe("agent runs", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser;
  let collaborator: TestUser;
  let stranger: TestUser;
  let projectId: Id<"project">;

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [owner, collaborator, stranger] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
    await setPlan(t, owner.userId, "pro");
    const project = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey: "epk",
      name: "fono",
    });
    projectId = (project as { projectId: Id<"project"> }).projectId;
    await owner.asUser.mutation(api.environment.createEnvironment, {
      projectId,
      name: "Preview",
    });
    await owner.asUser.action(api.projectShare.shareProject, {
      projectId,
      userEmail: collaborator.email,
      encryptedProjectKey: "shared-project-key",
    });
  });

  afterEach(() => mockBilling.reset());

  const request = (user: TestUser, args: Record<string, unknown> = {}) =>
    user.asUser.mutation(api.agentRun.recordAgentRequest, {
      projectId,
      environmentName: "preview",
      keys: ["DATABASE_URL"],
      rule: 2,
      ...args,
    });
  const list = (user: TestUser, args = {}) =>
    user.asUser.query(api.agentRun.listAgentRuns, { projectId, ...args });

  test("says that a job pass covered a run", async () => {
    const { runId } = await request(owner);
    await owner.asUser.mutation(api.agentRun.recordAgentOutcome, {
      runId,
      outcome: { type: "approved", approval: "pass" },
    });
    expect((await list(owner)).runs[0]).toMatchObject({ status: "approved", approval: "pass" });
  });

  test("follows one run from the request to the result", async () => {
    const { runId } = await request(collaborator);
    expect((await list(owner)).runs[0]).toMatchObject({ status: "requested", approval: null });

    const outcome = (value: object) =>
      collaborator.asUser.mutation(api.agentRun.recordAgentOutcome, {
        runId,
        outcome: value as never,
      });
    // A result needs an approval first.
    expect(await outcome({ type: "finished", exitCode: 0 })).toEqual({ recorded: false });
    expect(await outcome({ type: "approved", approval: "asked" })).toEqual({ recorded: true });
    expect(await outcome({ type: "denied", reason: "declined" })).toEqual({ recorded: false });
    expect(await outcome({ type: "finished", exitCode: 1, durationMs: 1200 })).toEqual({
      recorded: true,
    });
    expect(await outcome({ type: "finished", exitCode: 0 })).toEqual({ recorded: false });

    const { runs, hasMore, projectName } = await list(owner);
    expect({ hasMore, projectName }).toEqual({ hasMore: false, projectName: "fono" });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      id: runId,
      status: "finished",
      environment: "Preview",
      keys: ["DATABASE_URL"],
      allKeys: false,
      rule: 2,
      approval: "asked",
      exitCode: 1,
      started: true,
      timedOut: false,
      durationMs: 1200,
      userEmail: collaborator.email,
    });

    // The entries are part of the normal activity list too.
    const page = await owner.asUser.query(api.actionLog.loadActionLogsByProject, {
      projectId,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(page.page.map((log) => log.action).filter((a) => a.startsWith("agent."))).toEqual([
      "agent.finished",
      "agent.approved",
      "agent.requested",
    ]);
  });

  test("records why a request was denied, newest first", async () => {
    const first = await request(owner);
    await owner.asUser.mutation(api.agentRun.recordAgentOutcome, {
      runId: first.runId,
      outcome: { type: "denied", reason: "timeout" },
    });
    const second = await request(owner, { keys: undefined, allKeys: true, rule: undefined });
    const { runs, hasMore } = await list(collaborator, { limit: 1 });
    expect(hasMore).toBe(true);
    expect(runs.map((run) => run.id)).toEqual([second.runId]);
    expect(runs[0]).toMatchObject({ allKeys: true, keys: [], rule: null });
    expect((await list(owner)).runs[1]).toMatchObject({
      status: "denied",
      denialReason: "timeout",
      started: null,
    });
  });

  test("pages through the requests since a point in time, without the person", async () => {
    await request(owner, { keys: ["OLD_KEY"] });
    await t.run(async (ctx) => {
      const old = (await ctx.db.query("actionLog").collect()).find(
        (entry) => entry.action === "agent.requested",
      )!;
      await ctx.db.patch(old._id, { timestamp: 1_000 });
    });
    await request(owner);
    await request(collaborator, { keys: undefined, allKeys: true, rule: undefined });
    await request(collaborator, { keys: undefined, rule: 3 });

    const page = (user: TestUser, cursor: string | null) =>
      user.asUser.query(api.agentRun.listAgentRequests, {
        projectId,
        since: 2_000,
        paginationOpts: { numItems: 2, cursor },
      });
    const first = await page(owner, null);
    expect(first.isDone).toBe(false);
    const second = await page(owner, first.continueCursor);
    const found = [...first.page, ...second.page];
    expect(found.map(({ rule, keys }) => ({ rule, keys }))).toEqual([
      { rule: 3, keys: null },
      { rule: null, keys: null },
      { rule: 2, keys: ["DATABASE_URL"] },
    ]);
    expect(Object.keys(found[0]!).sort()).toEqual(["environment", "keys", "requestedAt", "rule"]);
    await expect(page(stranger, null)).rejects.toThrow();
  });

  test("refuses free text and never repeats it", async () => {
    const value = "postgres://fake:4821@localhost/fono";
    for (const args of [
      { keys: [value] },
      { profile: value },
      { rule: 0.5 },
      { keys: Array.from({ length: 1001 }, (_, i) => `KEY_${i}`) },
    ]) {
      const error = await request(owner, args).then(
        () => null,
        (err: unknown) => JSON.stringify((err as { data?: unknown }).data ?? String(err)),
      );
      expect(error).toContain(ErrorCode.INVALID_ARGUMENTS);
      expect(error).not.toContain("4821");
    }
    // The schema has no field for a command.
    await expect(request(owner, { command: ["psql", value] })).rejects.toThrow();
    const { runId } = await request(owner);
    await expectConvexError(
      () =>
        owner.asUser.mutation(api.agentRun.recordAgentOutcome, {
          runId,
          outcome: { type: "finished", signal: value },
        }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("actionLog").collect()))).not.toContain(
      "4821",
    );
  });

  test("only project members write and read, and only for their own runs", async () => {
    await expect(request(stranger)).rejects.toThrow();
    await expect(list(stranger)).rejects.toThrow();
    const { runId } = await request(owner);
    await expectConvexError(
      () =>
        collaborator.asUser.mutation(api.agentRun.recordAgentOutcome, {
          runId,
          outcome: { type: "approved", approval: "off" },
        }),
      ErrorCode.INVALID_ARGUMENTS,
    );
    await expect(request(owner, { environmentName: "nowhere" })).rejects.toThrow();
  });

  test("sends a collaborator's run to the owner's audit webhook, by key name", async () => {
    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    await request(collaborator, { keys: ["DATABASE_URL", "REDIS_URL"] });
    const deliveries = await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect());
    const event = JSON.parse(deliveries.at(-1)!.payload).event;
    expect(event).toMatchObject({
      action: "agent.requested",
      workspaceId: owner.userId,
      actorId: collaborator.userId,
      metadata: { agentKeys: "DATABASE_URL,REDIS_URL", agentRule: 2 },
    });
  });
});
