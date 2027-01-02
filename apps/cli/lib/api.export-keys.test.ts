import { afterEach, describe, expect, spyOn, test } from "bun:test";

// Other test files replace "../lib/api" with mock.module for the whole run; load a private copy.
const FRESH_API = "./api.ts?export-keys";
const { exportSecretsViaApiKey, exportSecretsViaServiceToken, MissingSelectedSecretsError } =
  (await import(FRESH_API)) as typeof import("./api");

const secret = (key: string) => ({
  id: `id_${key}`,
  key,
  encryptedValue: `enc_${key}`,
  scope: "server" as const,
  valueType: "string" as const,
});

function stubFetch(keys: string[]) {
  const secrets = keys.map(secret);
  return spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({
      secrets,
      count: secrets.length,
      encryptedProjectKey: "pk",
      encryptedPrivateKey: "epk",
      salt: "salt",
      environmentId: "env_1",
      folderId: null,
    })) as unknown as typeof fetch);
}

function sentBody(fetchSpy: ReturnType<typeof stubFetch>): Record<string, unknown> {
  const init = fetchSpy.mock.calls[0]![1] as RequestInit;
  return JSON.parse(init.body as string);
}

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

describe("allowlist exports", () => {
  test("unfiltered requests do not send a keys field", async () => {
    const fetchSpy = stubFetch(["A", "B"]);

    const result = await exportSecretsViaApiKey("rk_test", {
      projectId: "p1",
      environmentName: "production",
      keys: undefined,
    });

    expect(sentBody(fetchSpy)).toEqual({
      projectId: "p1",
      environmentName: "production",
      consumer: expect.objectContaining({ kind: expect.any(String) }),
    });
    expect(result.count).toBe(2);
  });

  test("sends the exact selection and drops anything outside it", async () => {
    const fetchSpy = stubFetch(["A", "B", "a"]);

    const result = await exportSecretsViaApiKey("rk_test", {
      projectId: "p1",
      environmentName: "production",
      keys: ["A"],
    });

    expect(sentBody(fetchSpy).keys).toEqual(["A"]);
    expect(result.secrets.map((s) => s.key)).toEqual(["A"]);
    expect(result.count).toBe(1);
  });

  test("an empty selection is sent and yields nothing", async () => {
    const fetchSpy = stubFetch(["A"]);

    const result = await exportSecretsViaServiceToken("rsk_test", {
      environmentName: "production",
      keys: [],
    });

    expect(sentBody(fetchSpy).keys).toEqual([]);
    expect(result.secrets).toEqual([]);
    expect(result.count).toBe(0);
  });

  test("fails when a selected name is missing", async () => {
    stubFetch(["A", "b"]);

    const error = await exportSecretsViaServiceToken("rsk_test", {
      environmentName: "production",
      keys: ["A", "B"],
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(MissingSelectedSecretsError);
    expect((error as InstanceType<typeof MissingSelectedSecretsError>).missing).toEqual(["B"]);
  });
});
