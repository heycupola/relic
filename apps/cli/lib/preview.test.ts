import { describe, expect, test } from "bun:test";
import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  encryptBoundSecret,
  generateRSAKeyPair,
} from "@repo/crypto";
import type { ConvexHttpClient } from "convex/browser";
import { getFunctionName } from "convex/server";
import {
  assertPreviewSource,
  createPreviewApi,
  decryptPreview,
  formatRemaining,
  MAX_PREVIEW_TTL_MS,
  PreviewInputError,
  parseExpiry,
  parseKeyList,
  type ResolvedPreview,
  type WithClient,
} from "./preview";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

describe("parseExpiry", () => {
  test("accepts minutes, hours and days up to seven days", () => {
    expect(parseExpiry("30m")).toBe(30 * MINUTE_MS);
    expect(parseExpiry("24h")).toBe(DAY_MS);
    expect(parseExpiry(" 7D ")).toBe(MAX_PREVIEW_TTL_MS);
    expect(parseExpiry("168h")).toBe(MAX_PREVIEW_TTL_MS);
  });

  test("rejects out-of-range or malformed durations", () => {
    for (const input of ["8d", "169h", "4m", "0h", "24", "1w", "", "-1h", "1.5h", "24 h"]) {
      expect(() => parseExpiry(input)).toThrow(PreviewInputError);
    }
  });
});

describe("parseKeyList", () => {
  test("trims explicit names and keeps their order", () => {
    expect(parseKeyList(" API_KEY, DB_URL ")).toEqual(["API_KEY", "DB_URL"]);
  });

  test("rejects empty entries, wildcards and duplicates", () => {
    for (const input of ["", "A,,B", "A,", "*", "DB_*", "A,A", "A,a", "PATH", "RELIC_PASSWORD"]) {
      expect(() => parseKeyList(input)).toThrow(PreviewInputError);
    }
  });
});

describe("assertPreviewSource", () => {
  test("allows only development sources", () => {
    expect(assertPreviewSource("Development")).toBe("development");
    expect(assertPreviewSource("dev")).toBe("dev");
    expect(assertPreviewSource("local")).toBe("local");
    for (const name of ["production", "prod", "staging", "development2", ""]) {
      expect(() => assertPreviewSource(name)).toThrow(PreviewInputError);
    }
  });
});

describe("formatRemaining", () => {
  const now = Date.UTC(2026, 0, 1);
  test("formats the time left", () => {
    expect(formatRemaining(now + DAY_MS + 3 * HOUR_MS, now)).toBe("1d 3h");
    expect(formatRemaining(now + 2 * HOUR_MS + 5 * MINUTE_MS, now)).toBe("2h 5m");
    expect(formatRemaining(now + 10_000, now)).toBe("1m");
    expect(formatRemaining(now, now)).toBe("expired");
  });
});

describe("createPreviewApi", () => {
  function fakeClient(results: Record<string, unknown>) {
    const calls: Array<{ kind: string; name: string; args: unknown }> = [];
    const handle =
      (kind: string) => async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
        const name = getFunctionName(ref);
        calls.push({ kind, name, args });
        return results[name];
      };
    const client = { query: handle("query"), mutation: handle("mutation") };
    let clientUses = 0;
    const withClient: WithClient = async (fn) => {
      clientUses++;
      return await fn(client as unknown as ConvexHttpClient);
    };
    return { calls, withClient, uses: () => clientUses };
  }

  test("maps each operation to one authenticated preview call", async () => {
    const summary = {
      id: "p1",
      name: "feature-a",
      sourceEnvironment: "development",
      folder: null,
      keys: ["API_KEY"],
      expiresAt: 2,
      createdAt: 1,
    };
    const fake = fakeClient({
      "preview:create": summary,
      "preview:list": [summary],
      "preview:remove": { deleted: true },
      "preview:resolve": { name: "feature-a", secrets: [] },
    });
    const previews = createPreviewApi(fake.withClient);

    await previews.create({
      projectId: "proj",
      name: "feature-a",
      sourceEnvironment: "development",
      keys: ["API_KEY"],
      ttlMs: DAY_MS,
    });
    expect(await previews.list("proj")).toEqual([summary]);
    expect(await previews.remove("proj", "feature-a")).toBe(true);
    await previews.resolve("proj", "feature-a");
    await previews.resolve("proj", "feature-a");

    expect(fake.calls.map((c) => `${c.kind} ${c.name}`)).toEqual([
      "mutation preview:create",
      "query preview:list",
      "mutation preview:remove",
      "mutation preview:resolve",
      "mutation preview:resolve",
    ]);
    expect(fake.uses()).toBe(5);
    expect(fake.calls[0]!.args).toEqual({
      projectId: "proj",
      name: "feature-a",
      sourceEnvironment: "development",
      keys: ["API_KEY"],
      ttlMs: DAY_MS,
    });
  });
});

describe("decryptPreview", () => {
  const password = "synthetic-password";

  let privateKey: CryptoKey;

  async function resolvedFixture(values: Record<string, string>): Promise<ResolvedPreview> {
    const userKeys = await createUserKeys(password);
    const { projectKey, encryptedProjectKey } = await createProjectKey(userKeys.publicKey);
    const location = { environmentId: "env_dev", folderId: "folder_api" };
    const secrets = [];
    for (const [key, value] of Object.entries(values)) {
      const encryptedValue = await encryptBoundSecret(projectKey, value, { key, ...location });
      secrets.push({ key, encryptedValue });
    }
    privateKey = await decryptPrivateKeyWithPassword(
      userKeys.encryptedPrivateKey,
      password,
      userKeys.salt,
    );
    return {
      name: "feature-a",
      expiresAt: Date.now() + DAY_MS,
      encryptedProjectKey,
      encryptedPrivateKey: userKeys.encryptedPrivateKey,
      salt: userKeys.salt,
      ...location,
      secrets,
    };
  }

  test("decrypts exactly the returned selection", async () => {
    const resolved = await resolvedFixture({ API_KEY: "synthetic-a", DB_URL: "synthetic-b" });
    expect(await decryptPreview(resolved, privateKey)).toEqual({
      API_KEY: "synthetic-a",
      DB_URL: "synthetic-b",
    });
  });

  test("refuses a value the server moved from another key", async () => {
    const resolved = await resolvedFixture({ API_KEY: "synthetic-a", DB_URL: "synthetic-b" });
    resolved.secrets[0]!.encryptedValue = resolved.secrets[1]!.encryptedValue;
    await expect(decryptPreview(resolved, privateKey)).rejects.toThrow("Failed to decrypt API_KEY");
  });

  test("fails with a key of another account", async () => {
    const resolved = await resolvedFixture({ API_KEY: "synthetic-a" });
    const other = await generateRSAKeyPair();
    await expect(decryptPreview(resolved, other.privateKey)).rejects.toThrow();
  });

  test("refuses expired or reserved selections before opening a key", async () => {
    const resolved = await resolvedFixture({ NODE_OPTIONS: "synthetic-a" });
    const unused = null as unknown as CryptoKey;
    await expect(decryptPreview({ ...resolved, expiresAt: 0 }, unused)).rejects.toThrow("expired");
    await expect(decryptPreview(resolved, unused)).rejects.toThrow("Reserved");
  });

  test("rejects duplicate keys and does not leak ciphertext in decryption errors", async () => {
    const resolved = await resolvedFixture({ API_KEY: "synthetic-a" });
    await expect(
      decryptPreview(
        { ...resolved, secrets: [resolved.secrets[0]!, resolved.secrets[0]!] },
        privateKey,
      ),
    ).rejects.toThrow("more than once");

    const tampered = { ...resolved, secrets: [{ key: "API_KEY", encryptedValue: "tampered" }] };
    await expect(decryptPreview(tampered, privateKey)).rejects.toThrow(
      "Failed to decrypt API_KEY for this preview.",
    );
  });
});
