import {
  createProjectKey,
  importPublicKey,
  unwrapProjectKey,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hashKey } from "../convex/lib/crypto";
import { ErrorCode } from "../convex/lib/errors.ts";
import schema from "../convex/schema";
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

function futureExpiry(days = 30): number {
  return Date.now() + days * 24 * 60 * 60 * 1000;
}

function assertProjectCreated(result: {
  status: string;
  projectId?: string;
  message?: string;
}): Id<"project"> {
  if (result.status !== "success" || !result.projectId) {
    throw new Error(`Project creation failed: ${result.message || "Unknown error"}`);
  }
  return result.projectId as Id<"project">;
}

type ExportedSecret = { key: string; encryptedValue: string };

const sortedKeys = (secrets: ExportedSecret[]) => secrets.map((s) => s.key).sort();

const INVALID_KEYS = ["*", "DB_*", "DATABASE_?", "", " DATABASE_URL", "A B", "api/API_TOKEN"];

describe("Profile allowlist exports", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser;
  let outsider: TestUser;
  let projectId: Id<"project">;
  let encryptedProjectKey: string;

  beforeEach(async () => {
    t = convexTest(schema, modules);

    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);

    const users = await getTestUsers(t);
    owner = users[0]!;
    outsider = users[2]!;

    await setPlan(t, owner.userId, "pro");

    ({ encryptedProjectKey } = await createProjectKey(owner.publicKey!));
    projectId = assertProjectCreated(
      await owner.asUser.action(api.project.createProject, {
        encryptedProjectKey,
        name: "profile_export_" + randomString(),
      }),
    );

    const { id: environmentId } = await owner.asUser.mutation(api.environment.createEnvironment, {
      name: "production",
      projectId,
    });
    const { id: folderId } = await owner.asUser.mutation(api.folder.createFolder, {
      environmentId,
      name: "api",
    });

    const secrets = [
      { key: "DATABASE_URL", encryptedValue: "ciphertext-root-db", scope: "server" },
      { key: "database_url", encryptedValue: "ciphertext-root-lower", scope: "server" },
      { key: "NEXT_PUBLIC_SITE_URL", encryptedValue: "ciphertext-root-site", scope: "client" },
      { key: "API_TOKEN", encryptedValue: "ciphertext-folder-token", folderId },
      { key: "DATABASE_URL", encryptedValue: "ciphertext-folder-db", folderId },
    ] as const;
    for (const secret of secrets) {
      await owner.asUser.mutation(api.secret.createSecret, {
        environmentId,
        valueType: "string",
        ...secret,
      });
    }
  });

  afterEach(() => {
    mockBilling.reset();
  });

  async function exportLogs() {
    const logs = await owner.asUser.query(api.actionLog.loadActionLogsByProject, {
      projectId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    return logs.page.filter((log) => log.action === "secret.exported");
  }

  describe("exportSecrets (session)", () => {
    const exportAs = (user: TestUser, args: Record<string, unknown> = {}) =>
      user.asUser.mutation(api.secret.exportSecrets, {
        projectId,
        environmentName: "production",
        ...args,
      });

    test("keeps unfiltered exports unchanged", async () => {
      const result = await exportAs(owner);

      expect(sortedKeys(result.secrets)).toEqual([
        "DATABASE_URL",
        "NEXT_PUBLIC_SITE_URL",
        "database_url",
      ]);
      expect(result.count).toBe(3);
    });

    test("returns only exact, case-sensitive matches and logs the selected count", async () => {
      const result = await exportAs(owner, { keys: ["DATABASE_URL", "Next_Public_Site_Url"] });

      expect(result.secrets).toEqual([
        expect.objectContaining({ key: "DATABASE_URL", encryptedValue: "ciphertext-root-db" }),
      ]);
      expect(result.count).toBe(1);
      expect(JSON.stringify(result)).not.toContain("ciphertext-root-lower");

      const [log] = await exportLogs();
      expect(log?.metadata?.exportCount).toBe(1);
    });

    test("logs which secret was read when one name is selected", async () => {
      const result = await exportAs(owner, { keys: ["DATABASE_URL"] });

      const logs = await exportLogs();
      expect(logs).toHaveLength(1);
      expect(logs[0]?.metadata).toEqual({
        secretId: result.secrets[0]!.id,
        key: "DATABASE_URL",
        exportCount: 1,
        exportFormat: "env",
      });
    });

    test("logs only the count for every other selection", async () => {
      // One test for all of them: creating the test accounts is slow.
      const selections: [args: Record<string, unknown>, exportCount: number][] = [
        [{ keys: ["DATABASE_URL", "NEXT_PUBLIC_SITE_URL"] }, 2],
        [{ keys: ["DATABASE_URL", "MISSING_KEY"] }, 1],
        [{ keys: ["MISSING_KEY"] }, 0],
        [{ scope: "client" }, 1],
        [{}, 3],
      ];
      for (const [args, exportCount] of selections) {
        const result = await exportAs(owner, args);
        expect(result.count).toBe(exportCount);

        const [log] = await exportLogs();
        expect(log?.metadata).toEqual({ exportCount, exportFormat: "env" });
      }
      expect(await exportLogs()).toHaveLength(selections.length);
    });

    test("an empty selection returns nothing, never everything", async () => {
      const result = await exportAs(owner, { keys: [] });

      expect(result.secrets).toEqual([]);
      expect(result.count).toBe(0);
      expect(result.encryptedProjectKey).toBeDefined();

      const [log] = await exportLogs();
      expect(log?.metadata?.exportCount).toBe(0);
    });

    test("ignores selected names that do not exist", async () => {
      const result = await exportAs(owner, { keys: ["DATABASE_URL", "MISSING_KEY"] });

      expect(sortedKeys(result.secrets)).toEqual(["DATABASE_URL"]);
    });

    test("intersects with scope filters", async () => {
      const keys = ["DATABASE_URL", "NEXT_PUBLIC_SITE_URL"];

      const single = await exportAs(owner, { keys, scope: "client" });
      expect(sortedKeys(single.secrets)).toEqual(["NEXT_PUBLIC_SITE_URL"]);

      const multiple = await exportAs(owner, { keys, scopes: ["shared"] });
      expect(multiple.secrets).toEqual([]);
    });

    test("stays within the requested folder", async () => {
      const result = await exportAs(owner, {
        folderName: "api",
        keys: ["DATABASE_URL", "NEXT_PUBLIC_SITE_URL"],
      });

      expect(result.secrets).toEqual([
        expect.objectContaining({ key: "DATABASE_URL", encryptedValue: "ciphertext-folder-db" }),
      ]);
      expect(result.folderId).not.toBeNull();
    });

    test("rejects wildcards and invalid names without logging an export", async () => {
      for (const key of INVALID_KEYS) {
        await expectConvexError(
          () => exportAs(owner, { keys: ["DATABASE_URL", key] }),
          ErrorCode.INVALID_ARGUMENTS,
        );
      }
      expect(await exportLogs()).toEqual([]);
    });

    test("accepts 1000 names and rejects more", async () => {
      const keys = Array.from({ length: 1000 }, (_, i) => `KEY_${i}`);

      const result = await exportAs(owner, { keys: [...keys.slice(1), "DATABASE_URL"] });
      expect(sortedKeys(result.secrets)).toEqual(["DATABASE_URL"]);

      await expectConvexError(
        () => exportAs(owner, { keys: [...keys, "DATABASE_URL"] }),
        ErrorCode.INVALID_ARGUMENTS,
      );
    });

    test("keeps project access checks", async () => {
      await expectConvexError(
        () => exportAs(outsider, { keys: ["DATABASE_URL"] }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });
  });

  describe("/api/secrets/export (API key)", () => {
    async function createKey() {
      const { apiKey } = await owner.asUser.mutation(api.apiKey.createApiKey, {
        name: "Profile Key",
        scopes: ["secrets.read"],
        expiresAt: futureExpiry(),
        projectId,
      });
      return apiKey;
    }

    function exportViaHttp(apiKey: string | null, body: Record<string, unknown>) {
      return t.fetch("/api/secrets/export", {
        method: "POST",
        headers: {
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ projectId, environmentName: "production", ...body }),
      });
    }

    test("filters by exact names", async () => {
      const apiKey = await createKey();

      const response = await exportViaHttp(apiKey, { keys: ["database_url", "MISSING"] });

      expect(response.status).toBe(200);
      const result = await response.json();
      expect(sortedKeys(result.secrets)).toEqual(["database_url"]);
      expect(result.count).toBe(1);
    });

    test("keeps unfiltered exports unchanged", async () => {
      const apiKey = await createKey();

      const result = await (await exportViaHttp(apiKey, {})).json();

      expect(result.count).toBe(3);
    });

    test("an empty selection returns nothing", async () => {
      const apiKey = await createKey();

      const response = await exportViaHttp(apiKey, { keys: [] });

      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result).toMatchObject({ secrets: [], count: 0 });
      expect(JSON.stringify(result)).not.toContain("ciphertext");
    });

    test("rejects malformed selections with a typed 400", async () => {
      const apiKey = await createKey();

      for (const keys of [
        null,
        "DATABASE_URL",
        { DATABASE_URL: true },
        ["DATABASE_URL", 1],
        ["DB_*"],
        Array.from({ length: 1001 }, (_, i) => `KEY_${i}`),
      ]) {
        const response = await exportViaHttp(apiKey, { keys });

        expect(response.status).toBe(400);
        const result = await response.json();
        expect(result.code).toBe(ErrorCode.INVALID_ARGUMENTS);
        expect(JSON.stringify(result)).not.toContain("ciphertext");
      }
      expect(await exportLogs()).toEqual([]);
    });

    test("still requires authentication", async () => {
      const response = await exportViaHttp(null, { keys: ["DATABASE_URL"] });

      expect(response.status).toBe(401);
    });
  });

  describe("/api/sa/secrets/export (service token)", () => {
    async function createServiceAccount(extra: Record<string, string> = {}) {
      const { generateRSAKeyPair, exportPublicKey, encryptPrivateKeyWithPassword, generateSalt } =
        await import("@repo/crypto");

      const keyPair = await generateRSAKeyPair();
      const publicKey = await exportPublicKey(keyPair.publicKey);
      const salt = generateSalt();
      const rawToken = "rsk_" + randomString(48);
      const projectKey = await unwrapProjectKey(
        encryptedProjectKey,
        owner.encryptedPrivateKey!,
        owner.password!,
        owner.salt!,
      );

      await owner.asUser.mutation(api.serviceAccount.createServiceAccount, {
        projectId,
        name: "profile-" + randomString(),
        publicKey,
        encryptedPrivateKey: await encryptPrivateKeyWithPassword(
          keyPair.privateKey,
          rawToken,
          salt,
        ),
        salt,
        encryptedProjectKey: await wrapAESKeyWithRSA(projectKey, await importPublicKey(publicKey)),
        hashedToken: await hashKey(rawToken),
        tokenPrefix: rawToken.slice(0, 12),
        ...extra,
      });
      return rawToken;
    }

    function exportViaServiceToken(token: string, body: Record<string, unknown>) {
      return t.fetch("/api/sa/secrets/export", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ environmentName: "production", ...body }),
      });
    }

    test("filters by exact names inside the folder", async () => {
      const token = await createServiceAccount();

      const response = await exportViaServiceToken(token, {
        folderName: "api",
        keys: ["API_TOKEN", "NEXT_PUBLIC_SITE_URL"],
      });

      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result.secrets).toEqual([
        expect.objectContaining({ key: "API_TOKEN", encryptedValue: "ciphertext-folder-token" }),
      ]);
      expect(result.count).toBe(1);
      expect(result.encryptedProjectKey).toBeDefined();
      expect(result.encryptedPrivateKey).toBeDefined();
    });

    test("an empty selection returns nothing", async () => {
      const token = await createServiceAccount();

      const result = await (await exportViaServiceToken(token, { keys: [] })).json();

      expect(result).toMatchObject({ secrets: [], count: 0 });
    });

    test("logs which secret was read only when one name is selected", async () => {
      const token = await createServiceAccount();
      const exportFromFolder = async (body: Record<string, unknown>) => {
        const response = await exportViaServiceToken(token, { folderName: "api", ...body });
        expect(response.status).toBe(200);
        return await response.json();
      };

      const one = await exportFromFolder({ keys: ["API_TOKEN"] });
      const [named] = await exportLogs();
      expect(named?.metadata).toMatchObject({
        secretId: one.secrets[0].id,
        key: "API_TOKEN",
        folderName: "api",
        exportCount: 1,
      });

      for (const body of [{ keys: ["API_TOKEN", "DATABASE_URL"] }, {}, { keys: ["MISSING_KEY"] }]) {
        await exportFromFolder(body);
        const [log] = await exportLogs();
        expect(log?.metadata).not.toHaveProperty("key");
        expect(log?.metadata).not.toHaveProperty("secretId");
      }
      expect(await exportLogs()).toHaveLength(4);
    });

    test("rejects invalid selections before logging an export", async () => {
      const token = await createServiceAccount();

      for (const keys of [null, ["*"], ["DATABASE_URL", 7]]) {
        const response = await exportViaServiceToken(token, { keys });
        expect(response.status).toBe(400);
        expect((await response.json()).code).toBe(ErrorCode.INVALID_ARGUMENTS);
      }
      expect(await exportLogs()).toEqual([]);
    });

    test("still enforces the OIDC policy", async () => {
      const token = await createServiceAccount({
        oidcIssuer: "https://token.actions.githubusercontent.com",
        oidcSubjectPattern: "repo:org/repo:*",
        oidcAudience: "relic",
      });

      const response = await exportViaServiceToken(token, { keys: ["DATABASE_URL"] });

      expect(response.status).toBe(401);
      expect((await response.json()).code).toBe("OIDC_TOKEN_REQUIRED");
    });
  });
});
