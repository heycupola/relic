import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import {
  buildAuditEvent,
  buildAuditLogLine,
  formatAuditLogLine,
  generateAuditWebhookSecret,
  MAX_AUDIT_WEBHOOK_ATTEMPTS,
  sanitizeAuditMetadata,
  validateAuditWebhookUrl,
} from "../convex/lib/audit";
import { ErrorCode } from "../convex/lib/errors";
import { signSvixPayload, verifySvixSignature } from "../convex/lib/svix";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  listEmails,
  mockBilling,
  modules,
  randomString,
  setPlan,
  type TestUser,
} from "./setup";

const TIMESTAMP = Date.UTC(2026, 0, 2, 3, 4, 5);

type AuditLogFixture = Pick<
  Doc<"actionLog">,
  | "_id"
  | "action"
  | "timestamp"
  | "userId"
  | "projectId"
  | "projectName"
  | "environmentId"
  | "environmentName"
  | "metadata"
>;

function auditLogFixture(overrides: Partial<AuditLogFixture> = {}): AuditLogFixture {
  return {
    _id: "log_1" as Id<"actionLog">,
    action: "secret.updated",
    timestamp: TIMESTAMP,
    userId: "user_1",
    projectId: "project_1" as Id<"project">,
    projectName: "Payments",
    environmentId: "environment_1" as Id<"environment">,
    environmentName: "production",
    metadata: { key: "STRIPE_KEY", newKey: "STRIPE_SECRET", exportCount: 2 },
    ...overrides,
  };
}

describe("audit export formatting", () => {
  test("builds one JSON line with Datadog and Splunk HTTP intake fields", () => {
    const log = auditLogFixture();
    const line = buildAuditLogLine(log, { projectSlug: "payments", workspaceId: "owner_1" });

    expect(line.time).toBe(Math.floor(TIMESTAMP / 1000));
    expect(line.date).toBe(TIMESTAMP);
    expect(line.host).toBe("relic");
    expect(line.source).toBe("relic");
    expect(line.sourcetype).toBe("relic:audit");
    expect(line.ddsource).toBe("relic");
    expect(line.service).toBe("relic-audit");
    expect(line.status).toBe("info");
    expect(line.ddtags).toContain("action:secret.updated");
    expect(line.ddtags).toContain("project:payments");
    expect(line.message).toContain("relic audit secret.updated project=Payments");
    expect(line.message).toContain("key=STRIPE_KEY");
    expect(line.event).toEqual({
      id: "log_1",
      type: "relic.audit",
      version: 1,
      action: "secret.updated",
      timestamp: TIMESTAMP,
      timestampIso: new Date(TIMESTAMP).toISOString(),
      workspaceId: "owner_1",
      actorId: "user_1",
      projectId: "project_1",
      projectName: "Payments",
      projectSlug: "payments",
      environmentId: "environment_1",
      environmentName: "production",
      metadata: { key: "STRIPE_KEY", newKey: "STRIPE_SECRET", exportCount: 2 },
    });

    const formatted = formatAuditLogLine(log, { projectSlug: "payments", workspaceId: "owner_1" });
    expect(formatted).not.toContain("\n");
    expect(JSON.parse(formatted)).toEqual(line);
  });

  test("never exports fields that could carry secret values", () => {
    const unsafeMetadata = {
      key: "API_KEY",
      value: "super-secret-value",
      encryptedValue: "encrypted-secret",
      plaintext: "another-secret",
    } as unknown as Doc<"actionLog">["metadata"];

    expect(sanitizeAuditMetadata(unsafeMetadata)).toEqual({ key: "API_KEY" });
    const event = buildAuditEvent(auditLogFixture({ metadata: unsafeMetadata }));
    expect(event.metadata).toEqual({ key: "API_KEY" });
    expect(formatAuditLogLine(auditLogFixture({ metadata: unsafeMetadata }))).not.toContain(
      "super-secret-value",
    );
  });

  test("validates webhook URLs and blocks private destinations", () => {
    expect(validateAuditWebhookUrl("https://siem.example.com/audit")).toBe(
      "https://siem.example.com/audit",
    );

    for (const url of [
      "http://siem.example.com/audit",
      "https://localhost/audit",
      "https://127.0.0.1/audit",
      "https://10.0.0.5/audit",
      "https://172.16.2.2/audit",
      "https://192.168.1.2/audit",
      "https://169.254.169.254/latest/meta-data",
      "https://user:pass@siem.example.com/audit",
      "not a url",
    ]) {
      expect(() => validateAuditWebhookUrl(url), url).toThrow();
    }
  });

  test("signs outgoing deliveries with the Svix-compatible HMAC scheme", async () => {
    const secret = generateAuditWebhookSecret();
    const payload = '{"event":{"action":"secret.created"}}';
    const svixId = "audit_log_1";
    const timestamp = Math.floor(Date.now() / 1000);

    const signature = await signSvixPayload(payload, svixId, timestamp, secret);
    expect(
      await verifySvixSignature(
        payload,
        {
          "svix-id": svixId,
          "svix-timestamp": String(timestamp),
          "svix-signature": signature,
        },
        secret,
      ),
    ).toBe(true);
  });
});

describe("audit export backend", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser;
  let collaborator: TestUser;
  let stranger: TestUser;

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [owner, collaborator, stranger] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
  });

  afterEach(() => {
    mockBilling.reset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function createProject(user: TestUser, name = `project-${randomString()}`) {
    const result = await user.asUser.action(api.project.createProject, {
      encryptedProjectKey: "epk",
      name,
    });
    if (result.status !== "success" || !result.projectId) {
      throw new Error(`Project creation failed: ${result.message ?? "unknown"}`);
    }
    return result.projectId as Id<"project">;
  }

  async function shareProject(projectId: Id<"project">, target: TestUser) {
    await setPlan(t, owner.userId, "pro");
    const result = await owner.asUser.action(api.projectShare.shareProject, {
      projectId,
      userEmail: target.email,
      encryptedProjectKey: "shared-project-key",
    });
    if (!result.success) throw new Error("Share failed");
    return result.shareId as Id<"projectShare">;
  }

  test("creates, updates, rotates and removes one workspace webhook", async () => {
    expect(await owner.asUser.query(api.audit.getAuditWebhook, {})).toBeNull();

    const created = await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    expect(created).toMatchObject({
      url: "https://siem.example.com/audit",
      enabled: true,
    });
    expect(created?.secret).toMatch(/^whsec_/);
    expect(await owner.asUser.query(api.audit.getAuditWebhook, {})).toEqual(created);
    expect(await stranger.asUser.query(api.audit.getAuditWebhook, {})).toBeNull();

    const rotated = await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
      rotateSecret: true,
    });
    expect(rotated?.secret).not.toBe(created?.secret);

    const paused = await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
      enabled: false,
    });
    expect(paused).toMatchObject({ enabled: false, secret: rotated?.secret });

    await expectConvexError(
      () =>
        owner.asUser.mutation(api.audit.setAuditWebhook, {
          url: "http://localhost:4000/audit",
        }),
      ErrorCode.INVALID_ARGUMENTS,
    );

    expect(await owner.asUser.mutation(api.audit.removeAuditWebhook, {})).toEqual({
      removed: true,
    });
    expect(await owner.asUser.query(api.audit.getAuditWebhook, {})).toBeNull();
  });

  test("queues metadata-only deliveries for the project owner's workspace", async () => {
    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    const projectId = await createProject(owner, "Payments");
    await t.mutation(internal.actionLog._insertActionLog, {
      projectId,
      projectName: "Payments",
      userId: owner.userId,
      action: "secret.updated",
      environmentName: "production",
      metadata: { key: "API_KEY", exportCount: 1 },
    });

    const deliveries = await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect());
    expect(deliveries).toHaveLength(2);

    const secretDelivery = deliveries.find(
      (delivery) => JSON.parse(delivery.payload).event.action === "secret.updated",
    );
    expect(secretDelivery).toBeDefined();
    const payload = JSON.parse(secretDelivery!.payload);
    expect(payload.event).toMatchObject({
      action: "secret.updated",
      workspaceId: owner.userId,
      actorId: owner.userId,
      projectId,
      projectName: "Payments",
      environmentName: "production",
      metadata: { key: "API_KEY", exportCount: 1 },
    });
    expect(payload.message).toContain("key=API_KEY");
  });

  test("paused or absent webhooks do not queue deliveries", async () => {
    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
      enabled: false,
    });
    await createProject(owner, "Paused");

    expect(await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect())).toHaveLength(0);
  });

  test("routes service account exports to the project owner's workspace", async () => {
    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    const projectId = await createProject(owner, "Exports");
    await t.mutation(internal.actionLog._insertActionLog, {
      projectId,
      projectName: "Exports",
      userId: "service_account_1",
      action: "secret.exported",
      environmentName: "production",
      metadata: { exportCount: 3, exportFormat: "env" },
    });

    const deliveries = await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect());
    const exportDelivery = deliveries.find(
      (delivery) => JSON.parse(delivery.payload).event.action === "secret.exported",
    );
    expect(exportDelivery).toBeDefined();
    expect(JSON.parse(exportDelivery!.payload).event).toMatchObject({
      workspaceId: owner.userId,
      actorId: "service_account_1",
      projectId,
      projectName: "Exports",
      projectSlug: "exports",
      metadata: { exportCount: 3, exportFormat: "env" },
    });
  });

  test("delivers a signed JSON line and records success", async () => {
    const webhook = await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    const projectId = await createProject(owner, "Payments");
    await t.mutation(internal.actionLog._insertActionLog, {
      projectId,
      projectName: "Payments",
      userId: owner.userId,
      action: "secret.updated",
      environmentName: "production",
      metadata: { key: "API_KEY", exportCount: 1 },
    });

    const deliveries = await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect());
    const delivery = deliveries.find(
      (candidate) => JSON.parse(candidate.payload).event.action === "secret.updated",
    )!;
    expect(delivery).toBeDefined();

    const fetchMock = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(
      await t.action(internal.audit._deliverAuditDelivery, { deliveryId: delivery._id }),
    ).toEqual({ status: "delivered" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://siem.example.com/audit");
    const headers = init!.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["svix-id"]).toBe(`audit_${delivery.eventId}`);
    expect(
      await verifySvixSignature(
        delivery.payload,
        {
          "svix-id": headers["svix-id"]!,
          "svix-timestamp": headers["svix-timestamp"]!,
          "svix-signature": headers["svix-signature"]!,
        },
        webhook!.secret,
      ),
    ).toBe(true);

    const sent = JSON.parse(init!.body as string);
    expect(sent).toMatchObject({
      sourcetype: "relic:audit",
      ddsource: "relic",
      event: {
        action: "secret.updated",
        metadata: { key: "API_KEY", exportCount: 1 },
      },
    });
    expect(init!.body as string).not.toContain("super-secret-value");

    expect(await t.run((ctx) => ctx.db.get(delivery._id))).toBeNull();
    const updated = await owner.asUser.query(api.audit.getAuditWebhook, {});
    expect(updated?.lastDeliveryStatus).toBe("success");
    expect(updated?.lastDeliveryAt).toBeTypeOf("number");
  });

  test("retries failed deliveries and records the final failure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));

    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    await createProject(owner, "Retries");
    const [delivery] = await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect());
    expect(delivery).toBeDefined();

    const fetchMock = vi.fn(async () => new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(
      await t.action(internal.audit._deliverAuditDelivery, { deliveryId: delivery!._id }),
    ).toEqual({ status: "retry" });
    const retrying = await t.run((ctx) => ctx.db.get(delivery!._id));
    expect(retrying).toMatchObject({ attempts: 1, lastError: "HTTP 503" });
    expect(retrying!.nextAttemptAt).toBeGreaterThan(Date.now());

    let result: { status: string } = { status: "retry" };
    for (let attempt = 2; attempt <= MAX_AUDIT_WEBHOOK_ATTEMPTS; attempt++) {
      vi.setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
      result = await t.action(internal.audit._deliverAuditDelivery, {
        deliveryId: delivery!._id,
      });
    }

    expect(result).toEqual({ status: "failed" });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(MAX_AUDIT_WEBHOOK_ATTEMPTS);
    expect(await t.run((ctx) => ctx.db.get(delivery!._id))).toBeNull();
    const updated = await owner.asUser.query(api.audit.getAuditWebhook, {});
    expect(updated?.lastDeliveryStatus).toBe("failed");
    expect(updated?.lastDeliveryError).toBe("HTTP 503");
    expect(await listEmails(t)).toMatchObject([
      { to: owner.email, data: { kind: "audit-webhook-failing", host: "siem.example.com" } },
    ]);
  });

  test("drops a delivery when its webhook is paused before sending", async () => {
    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
    });
    await createProject(owner, "Paused later");
    const [delivery] = await t.run((ctx) => ctx.db.query("auditWebhookDelivery").collect());

    await owner.asUser.mutation(api.audit.setAuditWebhook, {
      url: "https://siem.example.com/audit",
      enabled: false,
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(
      await t.action(internal.audit._deliverAuditDelivery, { deliveryId: delivery!._id }),
    ).toEqual({ status: "dropped" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(delivery!._id))).toBeNull();
  });

  test("lists members for owners and collaborators without key material", async () => {
    const projectId = await createProject(owner, "Shared project");
    await shareProject(projectId, collaborator);

    const asOwner = await owner.asUser.query(api.audit.listProjectMembers, { projectId });
    expect(asOwner.members).toHaveLength(2);
    expect(asOwner.members[0]).toMatchObject({
      userId: owner.userId,
      role: "owner",
      email: owner.email,
    });
    expect(asOwner.members[1]).toMatchObject({
      userId: collaborator.userId,
      role: "collaborator",
      email: collaborator.email,
      sharedByEmail: owner.email,
    });
    expect(asOwner.canManage).toBe(true);
    expect(JSON.stringify(asOwner)).not.toContain("shared-project-key");

    const asCollaborator = await collaborator.asUser.query(api.audit.listProjectMembers, {
      projectId,
    });
    expect(asCollaborator.members).toHaveLength(2);
    expect(asCollaborator.canManage).toBe(false);

    await expectConvexError(
      () => stranger.asUser.query(api.audit.listProjectMembers, { projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
  });

  test("returns project activity with members, environments and metadata-only summaries", async () => {
    const projectId = await createProject(owner, "Activity project");
    await owner.asUser.mutation(api.environment.createEnvironment, {
      projectId,
      name: "production",
    });
    await shareProject(projectId, collaborator);

    const activity = await owner.asUser.query(api.audit.getProjectActivity, { projectId });
    expect(activity.project).toMatchObject({
      id: projectId,
      name: "Activity project",
      canManage: true,
    });
    expect(activity.members).toHaveLength(2);
    expect(activity.environments.map((environment) => environment.name)).toEqual(["production"]);
    expect(activity.lastActivity?.action).toBeTruthy();
    expect(activity.serverTime).toBeTypeOf("number");
    expect(JSON.stringify(activity)).not.toContain("shared-project-key");
  });

  test("lists accessible active projects with member counts for the team view", async () => {
    const ownedProjectId = await createProject(owner, "Owned project");
    await setPlan(t, owner.userId, "pro");
    await shareProject(ownedProjectId, collaborator);

    const sharedProjectId = await createProject(stranger, "Stranger project");
    await setPlan(t, stranger.userId, "pro");
    await stranger.asUser.action(api.projectShare.shareProject, {
      projectId: sharedProjectId,
      userEmail: owner.email,
      encryptedProjectKey: "stranger-key",
    });

    const overview = await owner.asUser.query(api.audit.listActivityProjects, {});
    expect(overview.projects.map((project) => project.name).sort()).toEqual([
      "Owned project",
      "Stranger project",
    ]);
    const owned = overview.projects.find((project) => project.id === ownedProjectId)!;
    expect(owned).toMatchObject({
      role: "owner",
      isOwner: true,
      memberCount: 2,
    });
    const shared = overview.projects.find((project) => project.id === sharedProjectId)!;
    expect(shared).toMatchObject({
      role: "collaborator",
      isOwner: false,
      memberCount: 2,
    });
    expect(JSON.stringify(overview)).not.toContain("stranger-key");
  });

  test("exports project and workspace audit logs as JSON Lines", async () => {
    const projectId = await createProject(owner, "Export project");
    await t.mutation(internal.actionLog._insertActionLog, {
      projectId,
      projectName: "Export project",
      userId: owner.userId,
      action: "secret.updated",
      environmentName: "production",
      metadata: { key: "DATABASE_URL" },
    });
    await t.mutation(internal.actionLog._insertActionLog, {
      userId: owner.userId,
      action: "apikey.created",
      metadata: { apiKeyPrefix: "rl_" },
    });
    await createProject(stranger, "Foreign project");

    const projectExport = await owner.asUser.query(api.audit.exportAuditLog, { projectId });
    expect(projectExport.format).toBe("jsonl");
    expect(projectExport.count).toBe(2);
    expect(projectExport.truncated).toBe(false);
    expect(projectExport.content.endsWith("\n")).toBe(true);

    const lines = projectExport.content
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatchObject({
        host: "relic",
        source: "relic",
        sourcetype: "relic:audit",
        ddsource: "relic",
        service: "relic-audit",
      });
      expect(line.event.type).toBe("relic.audit");
    }
    const updated = lines.find((line) => line.event.action === "secret.updated");
    expect(updated.event.metadata).toEqual({ key: "DATABASE_URL" });
    expect(projectExport.content).not.toContain("DATABASE_URL=");

    const workspaceExport = await owner.asUser.query(api.audit.exportAuditLog, {});
    const actions = workspaceExport.content
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).event.action);
    expect(actions).toContain("secret.updated");
    expect(actions).toContain("apikey.created");
    expect(actions).not.toContain("Foreign project");

    const limited = await owner.asUser.query(api.audit.exportAuditLog, { projectId, limit: 1 });
    expect(limited.count).toBe(1);
    expect(limited.truncated).toBe(true);

    await expectConvexError(
      () => stranger.asUser.query(api.audit.exportAuditLog, { projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
  });
});
