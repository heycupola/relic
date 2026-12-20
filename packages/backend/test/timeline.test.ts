import {
  createProjectKey,
  decryptSecret,
  encryptSecret,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { ErrorCode } from "../convex/lib/errors.ts";
import { SecretValueType } from "../convex/lib/types.ts";
import schema from "../convex/schema";
import { historyRetention } from "../convex/secretHistory.ts";
import {
  MAX_TIMELINE_RESTORE,
  MAX_TIMELINE_SECRETS,
  reconstructAt,
  type TimelineItem,
  type TimelinePlan,
} from "../convex/timeline.ts";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  mockBilling,
  modules,
  randomString,
  setPlan,
  type TestUser,
} from "./setup";

const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const MINUTE = 60_000;

function entry(
  version: number,
  changedAt: number,
  changeType: Doc<"secretHistory">["changeType"] = "updated",
) {
  return { version, changedAt, changeType };
}

describe("reconstructAt", () => {
  const live = { createdAt: 100, updatedAt: 900, isDeleted: false, valueChangedAt: 900 };

  test("rows created after the target did not exist; untouched rows are current", () => {
    expect(reconstructAt({ ...live, createdAt: 600 }, [], 500, null)).toEqual({ kind: "absent" });
    expect(reconstructAt({ ...live, updatedAt: 400 }, [], 500, null)).toEqual({ kind: "current" });
    expect(reconstructAt({ ...live, updatedAt: 400, isDeleted: true }, [], 500, null)).toEqual({
      kind: "absent",
    });
  });

  test("uses the first entry recorded after the target as the value at that time", () => {
    const entries = [entry(1, 300), entry(2, 700), entry(3, 800)];
    expect(reconstructAt(live, entries, 500, null)).toEqual({
      kind: "snapshot",
      entry: entries[1],
    });
    expect(reconstructAt(live, entries, 200, null)).toEqual({
      kind: "snapshot",
      entry: entries[0],
    });
  });

  test("never trusts a later entry when earlier versions were pruned", () => {
    expect(reconstructAt(live, [entry(4, 700), entry(5, 800)], 500, null)).toEqual({
      kind: "unavailable",
      reason: "pruned",
    });
  });

  test("flags version gaps, out-of-order timestamps and truncated history", () => {
    expect(reconstructAt(live, [entry(1, 300), entry(3, 700)], 500, null)).toMatchObject({
      reason: "version_gap",
    });
    expect(reconstructAt(live, [entry(1, 700), entry(2, 300)], 500, null)).toMatchObject({
      reason: "inconsistent",
    });
    expect(reconstructAt(live, [entry(1, 700)], 500, null, true)).toMatchObject({
      reason: "too_much_history",
    });
  });

  test("treats history before a purging key rotation as incomplete", () => {
    const entries = [entry(1, 300), entry(2, 700)];
    expect(reconstructAt(live, entries, 500, 400)).toMatchObject({ reason: "purged" });
    expect(reconstructAt(live, entries, 500, 300)).toMatchObject({ kind: "snapshot" });
    expect(reconstructAt(live, [], 500, 200)).toMatchObject({ reason: "purged" });
  });

  test("resolves an unrecorded restore only from the row's own value timestamp", () => {
    const deleted = [entry(1, 300, "deleted")];
    expect(reconstructAt({ ...live, valueChangedAt: 400 }, deleted, 500, null)).toEqual({
      kind: "current",
    });
    expect(reconstructAt({ ...live, valueChangedAt: 600 }, deleted, 500, null)).toEqual({
      kind: "absent",
    });
    expect(reconstructAt({ ...live, valueChangedAt: undefined }, deleted, 500, null)).toMatchObject(
      { reason: "restored_unrecorded" },
    );
    expect(reconstructAt(live, [entry(1, 300, "deleted"), entry(2, 700)], 500, null)).toMatchObject(
      { reason: "restored_unrecorded" },
    );
  });

  test("a deletion without a history entry is unavailable", () => {
    expect(reconstructAt({ ...live, isDeleted: true }, [], 500, null)).toMatchObject({
      reason: "unrecorded_change",
    });
    expect(
      reconstructAt({ ...live, isDeleted: true }, [entry(1, 300, "deleted")], 500, null),
    ).toEqual({ kind: "absent" });
  });
});

describe("Environment time travel", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser, collaborator: TestUser, stranger: TestUser;
  let projectId: Id<"project">;
  let projectKey: CryptoKey;
  let environmentId: Id<"environment">;
  const environmentName = "production";

  function setNow(ms: number) {
    vi.setSystemTime(ms);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    setNow(T0 - 10 * MINUTE);
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);

    [owner, collaborator, stranger] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];

    const { encryptedProjectKey } = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey,
      name: "timeline-" + randomString(),
    });
    if (result.status !== "success" || !result.projectId) throw new Error("project not created");
    projectId = result.projectId as Id<"project">;
    projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, owner.privateKey!);

    environmentId = (
      await owner.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: environmentName,
      })
    ).id;
  });

  afterEach(() => {
    vi.useRealTimers();
    mockBilling.reset();
  });

  async function create(
    key: string,
    value: string,
    options: { folderId?: Id<"folder">; scope?: "client" | "server" | "shared" } = {},
  ) {
    const { id } = await owner.asUser.mutation(api.secret.createSecret, {
      environmentId,
      folderId: options.folderId,
      key,
      encryptedValue: await encryptSecret(projectKey, value),
      valueType: "string",
      scope: options.scope,
    });
    return id;
  }

  async function update(
    secretId: Id<"secret">,
    updates: { value?: string; key?: string; scope?: "client" | "server" | "shared" },
  ) {
    await owner.asUser.mutation(api.secret.updateSecret, {
      secretId,
      updates: {
        key: updates.key,
        encryptedValue:
          updates.value === undefined ? undefined : await encryptSecret(projectKey, updates.value),
        valueType: SecretValueType.String,
        scope: updates.scope,
      },
    });
  }

  async function remove(secretId: Id<"secret">) {
    await owner.asUser.mutation(api.secret.deleteSecret, { secretId });
  }

  async function plan(at: number, user: TestUser = owner, folderName?: string) {
    return await user.asUser.query(api.timeline.getTimelinePlan, {
      projectId,
      environmentName,
      folderName,
      at,
    });
  }

  function item(p: TimelinePlan, key: string): TimelineItem {
    const found = p.items.find((i) => i.key === key);
    if (!found) throw new Error(`no plan item for ${key}`);
    return found;
  }

  function select(i: TimelineItem, version = i.target?.version, explicit = false) {
    return { secretId: i.secretId, version: version!, revision: i.revision, explicit };
  }

  async function restore(
    p: TimelinePlan,
    selections: ReturnType<typeof select>[],
    user: TestUser = owner,
  ) {
    return await user.asUser.mutation(api.timeline.restoreTimelineSelection, {
      projectId,
      environmentId: p.environmentId,
      folderId: p.folderId ?? undefined,
      at: p.at,
      expectedKeyVersion: p.keyVersion,
      selections,
    });
  }

  async function valueOf(secretId: Id<"secret">) {
    const row = await t.run((ctx) => ctx.db.get(secretId));
    return row!.isDeleted ? null : await decryptSecret(projectKey, row!.encryptedValue);
  }

  /** A, B, C exist at T0; afterwards A changes, B is deleted and D is created. */
  async function seedChanges() {
    setNow(T0 - 5 * MINUTE);
    const a = await create("A", "a-old");
    const b = await create("B", "b-old");
    const c = await create("C", "c-same");
    setNow(T0 + 5 * MINUTE);
    await update(a, { value: "a-new" });
    await remove(b);
    const d = await create("D", "d-new");
    setNow(T0 + 10 * MINUTE);
    return { a, b, c, d };
  }

  describe("plan", () => {
    test("reports a names-only diff against the target time", async () => {
      const { a, b, c, d } = await seedChanges();
      const p = await plan(T0);

      expect(p.environmentName).toBe(environmentName);
      expect(p.folderId).toBeNull();
      expect(p.canRestore).toBe(true);
      expect(p.retentionLimit).toBe(historyRetention.free);
      expect(item(p, "A")).toMatchObject({
        secretId: a,
        status: "changed",
        keyAtTarget: "A",
        changes: ["value"],
        restorable: true,
        target: { version: 1, changeType: "updated", restorable: true },
      });
      expect(item(p, "B")).toMatchObject({
        secretId: b,
        status: "removed",
        isDeleted: true,
        restorable: true,
        target: { version: 1, changeType: "deleted" },
      });
      expect(item(p, "C")).toMatchObject({ secretId: c, status: "unchanged", restorable: false });
      expect(item(p, "D")).toMatchObject({
        secretId: d,
        status: "added",
        keyAtTarget: null,
        restorable: false,
        blockedReason: "would_delete",
      });
      expect(p.items.map((i) => i.status)).toEqual(["changed", "removed", "added", "unchanged"]);
    });

    test("never returns values, ciphertext or wrapped keys", async () => {
      await seedChanges();
      const p = await plan(T0);
      const rows = await t.run((ctx) => ctx.db.query("secretHistory").collect());
      const live = await t.run((ctx) => ctx.db.query("secret").collect());
      const project = await t.run((ctx) => ctx.db.get(projectId));
      const json = JSON.stringify(p);

      expect(json).not.toMatch(/encrypted|value-|a-old|b-old/i);
      for (const ciphertext of [...rows, ...live].map((r) => r.encryptedValue).filter(Boolean)) {
        expect(json).not.toContain(ciphertext);
      }
      expect(json).not.toContain(project!.encryptedProjectKey);
    });

    test("is scoped to one folder and refuses missing folders", async () => {
      const { id: folderId } = await owner.asUser.mutation(api.folder.createFolder, {
        environmentId,
        name: "db",
      });
      setNow(T0 - MINUTE);
      await create("ROOT_ONLY", "r");
      const inFolder = await create("URL", "one", { folderId });
      setNow(T0 + MINUTE);
      await update(inFolder, { value: "two" });

      const p = await plan(T0, owner, "db");
      expect(p.folderId).toBe(folderId);
      expect(p.items.map((i) => i.key)).toEqual(["URL"]);
      expect(item(p, "URL").status).toBe("changed");

      await expectConvexError(
        () => plan(T0, owner, "gone"),
        ErrorCode.FOLDER_NOT_FOUND,
        "does not recreate deleted folders",
      );
    });

    test("rejects target times in the future", async () => {
      await expectConvexError(() => plan(Date.now() + MINUTE), ErrorCode.INVALID_ARGUMENTS);
    });

    test("refuses locations beyond the read bound instead of truncating", async () => {
      await t.run(async (ctx) => {
        for (let i = 0; i <= MAX_TIMELINE_SECRETS; i++) {
          await ctx.db.insert("secret", {
            projectId,
            environmentId,
            key: `TOMBSTONE_${i}`,
            encryptedValue: "",
            valueType: "string",
            scope: "shared",
            encryptionKeyVersion: 1,
            isDeleted: true,
            createdBy: owner.userId,
            createdAt: T0 - MINUTE,
            updatedBy: owner.userId,
            updatedAt: T0 - MINUTE,
          });
        }
      });
      setNow(T0);
      await expectConvexError(
        () => plan(T0 - 2 * MINUTE),
        ErrorCode.INVALID_OPERATION,
        `more than ${MAX_TIMELINE_SECRETS} secrets`,
      );
    });

    test("shows renames and scope changes without making them restorable", async () => {
      setNow(T0 - MINUTE);
      const renamed = await create("OLD_NAME", "x");
      const scoped = await create("TOKEN", "t", { scope: "server" });
      setNow(T0 + MINUTE);
      await update(renamed, { key: "NEW_NAME" });
      await update(scoped, { scope: "client" });

      const p = await plan(T0);
      expect(item(p, "NEW_NAME")).toMatchObject({
        status: "renamed",
        keyAtTarget: "OLD_NAME",
        restorable: false,
        blockedReason: "renamed",
      });
      expect(item(p, "TOKEN")).toMatchObject({
        status: "changed",
        changes: ["scope"],
        restorable: false,
        blockedReason: "scope_change",
        target: { scope: "server", restorable: false },
      });
    });

    test("blocks a deleted secret whose name is used again", async () => {
      setNow(T0 - MINUTE);
      const original = await create("API_KEY", "first");
      setNow(T0 + MINUTE);
      await remove(original);
      await create("API_KEY", "replacement");

      const p = await plan(T0);
      const tombstone = p.items.find((i) => i.secretId === original)!;
      expect(tombstone).toMatchObject({ status: "removed", blockedReason: "name_in_use" });
      expect(p.items.find((i) => i.secretId !== original)?.status).toBe("added");
    });

    test("marks history pruned by retention as unavailable with explicit version hints", async () => {
      setNow(T0 - MINUTE);
      const secretId = await create("CHURN", "v0");
      for (let i = 1; i <= historyRetention.free + 2; i++) {
        setNow(T0 + i * MINUTE);
        await update(secretId, { value: `v${i}` });
      }

      const p = await plan(T0);
      const churn = item(p, "CHURN");
      expect(churn).toMatchObject({
        status: "unavailable",
        unavailableReason: "pruned",
        restorable: false,
        target: null,
      });
      expect(churn.versionHints.map((h) => h.version)).toEqual([3, 4, 5, 6, 7]);
      expect(churn.versionHints.every((h) => h.restorable)).toBe(true);
    });

    test("marks history before a purging key rotation as unavailable", async () => {
      const { a } = await seedChanges();
      await t.run(async (ctx) => {
        await ctx.db.insert("keyRotation", {
          projectId,
          oldKeyVersion: 1,
          newKeyVersion: 1,
          rotatedBy: owner.userId,
          secretsReEncrypted: 0,
          sharesUpdated: 0,
          historyReEncrypted: 0,
          historyPurged: 2,
          createdAt: T0 + 6 * MINUTE,
        });
      });

      const p = await plan(T0);
      expect(p.historyPurgedAt).toBe(T0 + 6 * MINUTE);
      expect(p.items.find((i) => i.secretId === a)).toMatchObject({
        status: "unavailable",
        unavailableReason: "purged",
      });
      expect(item(p, "C").status).toBe("unchanged");
    });

    test("marks a restore that history did not timestamp as unavailable", async () => {
      setNow(T0 - 2 * MINUTE);
      const secretId = await create("FLAKY", "one");
      setNow(T0 - MINUTE);
      await remove(secretId);
      setNow(T0 + MINUTE);
      await owner.asUser.mutation(api.secretHistory.restoreSecretVersion, { secretId, version: 1 });

      expect(item(await plan(T0), "FLAKY")).toMatchObject({ status: "added" });

      setNow(T0 + 2 * MINUTE);
      await update(secretId, { value: "two" });
      const flaky = item(await plan(T0), "FLAKY");
      expect(flaky).toMatchObject({
        status: "unavailable",
        unavailableReason: "restored_unrecorded",
      });
      expect(flaky.versionHints.map((h) => h.version)).toEqual([1, 2]);
    });

    test("collaborators can review but not restore; strangers cannot read", async () => {
      await seedChanges();
      await setPlan(t, owner.userId, "pro");
      const share = await owner.asUser.action(api.projectShare.shareProject, {
        projectId,
        userEmail: collaborator.email,
        encryptedProjectKey: await wrapAESKeyWithRSA(
          projectKey,
          await importPublicKey(collaborator.publicKey!),
        ),
      });
      expect(share.success).toBe(true);

      const p = await plan(T0, collaborator);
      expect(p.canRestore).toBe(false);
      await expectConvexError(
        () => restore(p, [select(item(p, "A"))], collaborator),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(() => plan(T0, stranger), ErrorCode.INSUFFICIENT_PERMISSION);
    });
  });

  describe("restore", () => {
    test("restores the reviewed selection atomically through the rollback path", async () => {
      const { a, b, d } = await seedChanges();
      const before = await t.run((ctx) => ctx.db.get(environmentId));
      setNow(T0 + 20 * MINUTE);
      const p = await plan(T0);

      const result = await restore(p, [select(item(p, "A")), select(item(p, "B"))]);
      expect(result.restored).toEqual([
        { secretId: a, key: "A", version: 1, wasDeleted: false, explicit: false },
        { secretId: b, key: "B", version: 1, wasDeleted: true, explicit: false },
      ]);

      expect(await valueOf(a)).toBe("a-old");
      expect(await valueOf(b)).toBe("b-old");
      expect(await valueOf(d)).toBe("d-new");

      const history = await owner.asUser.query(api.secretHistory.getSecretHistory, { secretId: a });
      expect(history.versions[0]).toMatchObject({ version: 2, changeType: "restored" });

      const after = await t.run((ctx) => ctx.db.get(environmentId));
      expect(after!.updatedAt).toBeGreaterThan(before!.updatedAt);

      const logs = await owner.asUser.query(api.actionLog.loadActionLogsByProject, {
        projectId,
        paginationOpts: { numItems: 10, cursor: null },
      });
      const restores = logs.page.filter((log) => log.action === "secret.restored");
      expect(restores).toHaveLength(2);
      for (const log of restores) {
        expect(log.metadata?.reason).toBe(`timeline:${new Date(T0).toISOString()}`);
        expect(JSON.stringify(log.metadata)).not.toMatch(/old|new/);
      }

      const replay = await plan(T0);
      expect(item(replay, "A").status).toBe("unchanged");
      expect(item(replay, "B").status).toBe("unchanged");
      expect(item(replay, "D").status).toBe("added");
    });

    test("restores nothing when any selection is stale", async () => {
      const { a, b } = await seedChanges();
      const p = await plan(T0);
      setNow(T0 + 15 * MINUTE);
      await update(a, { value: "a-newer" });

      await expectConvexError(
        () => restore(p, [select(item(p, "B")), select(item(p, "A"))]),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed after the plan was made",
      );
      expect(await valueOf(a)).toBe("a-newer");
      expect(await valueOf(b)).toBeNull();
    });

    test("restores nothing when one selection is blocked", async () => {
      const { a, b } = await seedChanges();
      await create("B", "b-replacement");
      const p = await plan(T0);
      const tombstone = p.items.find((i) => i.secretId === b)!;

      await expectConvexError(
        () => restore(p, [select(item(p, "A")), select(tombstone)]),
        ErrorCode.INVALID_OPERATION,
        "another secret now uses its name",
      );
      expect(await valueOf(a)).toBe("a-new");
    });

    test("refuses additions, unchanged rows, scope changes and wrong versions", async () => {
      setNow(T0 - 6 * MINUTE);
      const scoped = await create("SCOPED", "s", { scope: "server" });
      const { c, d } = await seedChanges();
      await update(scoped, { scope: "client" });
      const p = await plan(T0);

      await expectConvexError(
        () => restore(p, [select(item(p, "D"), 1)]),
        ErrorCode.INVALID_OPERATION,
        "never deletes",
      );
      await expectConvexError(
        () => restore(p, [select(item(p, "C"), 1)]),
        ErrorCode.INVALID_OPERATION,
        "unchanged",
      );
      await expectConvexError(
        () => restore(p, [select(item(p, "SCOPED"))]),
        ErrorCode.INVALID_OPERATION,
        "never changes scope",
      );
      await expectConvexError(
        () => restore(p, [select(item(p, "A"), 7)]),
        ErrorCode.INVALID_OPERATION,
        "no longer matches",
      );
      expect(await valueOf(c)).toBe("c-same");
      expect(await valueOf(d)).toBe("d-new");
    });

    test("requires an explicit version where the state is unavailable, and only there", async () => {
      setNow(T0 - MINUTE);
      const secretId = await create("CHURN", "v0");
      for (let i = 1; i <= historyRetention.free + 2; i++) {
        setNow(T0 + i * MINUTE);
        await update(secretId, { value: `v${i}` });
      }
      const { a } = await seedChanges();
      setNow(T0 + 30 * MINUTE);
      const p = await plan(T0);
      const churn = item(p, "CHURN");

      await expectConvexError(
        () => restore(p, [select(churn, 3)]),
        ErrorCode.INVALID_OPERATION,
        "not available",
      );
      await expectConvexError(
        () => restore(p, [select(item(p, "A"), 1, true)]),
        ErrorCode.INVALID_OPERATION,
        "without an explicit version",
      );
      await expectConvexError(
        () => restore(p, [select(churn, 1, true)]),
        ErrorCode.INVALID_OPERATION,
        "not retained",
      );

      const result = await restore(p, [select(churn, 3, true), select(item(p, "A"))]);
      expect(result.restored.map((r) => [r.key, r.version, r.explicit])).toEqual([
        ["CHURN", 3, true],
        ["A", 1, false],
      ]);
      expect(await valueOf(secretId)).toBe("v2");
      expect(await valueOf(a)).toBe("a-old");

      const logs = await t.run((ctx) => ctx.db.query("actionLog").collect());
      expect(
        logs.find((l) => l.metadata?.secretId === secretId && l.action === "secret.restored"),
      ).toMatchObject({ metadata: { reason: `timeline:${new Date(T0).toISOString()}:explicit` } });
    });

    test("rejects retired project keys and stale key versions", async () => {
      await seedChanges();
      const p = await plan(T0);
      await t.run((ctx) => ctx.db.patch(projectId, { keyVersion: 2 }));

      await expectConvexError(
        () => restore(p, [select(item(p, "A"))]),
        ErrorCode.INVALID_RESOURCE_STATE,
        "project key changed",
      );
      const fresh = await plan(T0);
      expect(item(fresh, "A")).toMatchObject({ restorable: false, blockedReason: "retired_key" });
    });

    test("validates the selection and its location", async () => {
      const { a } = await seedChanges();
      const { id: folderId } = await owner.asUser.mutation(api.folder.createFolder, {
        environmentId,
        name: "other",
      });
      const p = await plan(T0);
      const selection = select(item(p, "A"));

      await expectConvexError(() => restore(p, []), ErrorCode.INVALID_ARGUMENTS);
      await expectConvexError(
        () =>
          restore(
            p,
            Array.from({ length: MAX_TIMELINE_RESTORE + 1 }, () => selection),
          ),
        ErrorCode.INVALID_ARGUMENTS,
      );
      await expectConvexError(
        () => restore(p, [selection, selection]),
        ErrorCode.INVALID_ARGUMENTS,
        "only once",
      );
      await expectConvexError(
        () => restore({ ...p, folderId }, [selection]),
        ErrorCode.INVALID_ARGUMENTS,
        "not in this location",
      );
      expect(await valueOf(a)).toBe("a-new");
    });

    test("strangers cannot restore", async () => {
      await seedChanges();
      const p = await plan(T0);
      await expectConvexError(
        () => restore(p, [select(item(p, "A"))], stranger),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });
  });
});
