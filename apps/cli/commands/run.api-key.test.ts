import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { AccountKeys } from "@repo/auth";
import type { RunOptions } from "./run";

const realAuth = { ...(await import("@repo/auth")) };
const realApi = { ...(await import("../lib/api")) };
const realCrypto = { ...(await import("@repo/crypto")) };

const userKeyDb = new Database(":memory:");
realAuth.initializeUserKeyCacheSchema(userKeyDb);

const mockClearCachedUserKeys = mock(realAuth.clearCachedUserKeys);
/** Stands for the private key, and shows which keys of the account it was opened from. */
const mockUnlockPrivateKey = mock((keys: AccountKeys) =>
  Promise.resolve(`key of ${keys.encryptedPrivateKey}` as unknown as CryptoKey | null),
);

const mockExportSecretsViaApiKey = mock(() =>
  Promise.resolve({
    secrets: [{ key: "API_KEY", encryptedValue: "enc_val_1" }],
    count: 1,
    encryptedProjectKey: "enc_project_key",
    environmentId: "env_123",
    folderId: null,
  }),
);
const mockFetchUserKeysViaApiKey = mock(() =>
  Promise.resolve({
    encryptedPrivateKey: "fresh_encrypted_private_key",
    salt: "fresh_salt",
    publicKey: "fresh_public_key",
  }),
);
const mockDecryptSecrets = mock(() =>
  Promise.resolve([{ key: "API_KEY", value: "decrypted-value" }]),
);
const mockEnsureUnlocked = mock(() => Promise.resolve(true));
const mockUnwrapProjectKey = mock(() =>
  Promise.resolve("mock_project_key" as unknown as CryptoKey),
);

mock.module("@repo/auth", () => ({
  ...realAuth,
  clearCachedUserKeys: mockClearCachedUserKeys,
  unlockPrivateKey: mockUnlockPrivateKey,
  getUserKeyCacheDb: mock(() => Promise.resolve(userKeyDb)),
}));

class ProPlanRequiredError extends Error {
  upgradeUrl: string;
  constructor(message: string, upgradeUrl: string) {
    super(message);
    this.name = "ProPlanRequiredError";
    this.upgradeUrl = upgradeUrl;
  }
}

mock.module("../lib/api", () => ({
  ...realApi,
  exportSecretsViaApiKey: mockExportSecretsViaApiKey,
  fetchUserKeysViaApiKey: mockFetchUserKeysViaApiKey,
  getApi: mock(() => ({})),
  ProPlanRequiredError,
}));

const realCliCrypto = { ...(await import("../lib/crypto")) };
mock.module("../lib/crypto", () => ({
  ensureUnlocked: mockEnsureUnlocked,
  decryptSecrets: mockDecryptSecrets,
  getProjectKey: mock(() => Promise.resolve("unused_project_key")),
  ProjectKeyError: class ProjectKeyError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

mock.module("@repo/crypto", () => ({
  ...realCrypto,
  unwrapAESKeyWithRSA: mockUnwrapProjectKey,
}));

// Bun's module overrides persist across files. Later preview and vault tests use real keys.
afterAll(() => {
  mock.module("@repo/crypto", () => realCrypto);
  mock.module("@repo/auth", () => realAuth);
  mock.module("../lib/api", () => realApi);
  mock.module("../lib/crypto", () => realCliCrypto);
});

const { prepareSecretsWithApiKey } = await import("./run");

const DEFAULT_OPTIONS: RunOptions = {
  environment: "development",
};

describe("prepareSecretsWithApiKey", () => {
  beforeEach(() => {
    process.env.RELIC_API_KEY = "test-api-key";
    realAuth.clearCachedUserKeys(userKeyDb);

    mockClearCachedUserKeys.mockClear();
    mockUnlockPrivateKey.mockClear();
    mockExportSecretsViaApiKey.mockClear();
    mockFetchUserKeysViaApiKey.mockClear();
    mockDecryptSecrets.mockClear();
    mockUnwrapProjectKey.mockClear();

    mockEnsureUnlocked.mockImplementation(() => Promise.resolve(true));
    mockExportSecretsViaApiKey.mockImplementation(() =>
      Promise.resolve({
        secrets: [{ key: "API_KEY", encryptedValue: "enc_val_1" }],
        count: 1,
        encryptedProjectKey: "enc_project_key",
        environmentId: "env_123",
        folderId: null,
      }),
    );
    mockFetchUserKeysViaApiKey.mockImplementation(() =>
      Promise.resolve({
        encryptedPrivateKey: "fresh_encrypted_private_key",
        salt: "fresh_salt",
        publicKey: "fresh_public_key",
      }),
    );
    mockDecryptSecrets.mockImplementation(() =>
      Promise.resolve([{ key: "API_KEY", value: "decrypted-value" }]),
    );
    mockUnwrapProjectKey.mockImplementation(() =>
      Promise.resolve("mock_project_key" as unknown as CryptoKey),
    );
  });

  afterEach(() => {
    delete process.env.RELIC_API_KEY;
  });

  test("retries with fresh keys when cached API-key keys are stale", async () => {
    realAuth.cacheUserKeys(userKeyDb, {
      encryptedPrivateKey: "stale_encrypted_private_key",
      salt: "stale_salt",
      keysUpdatedAt: 1,
    });

    let unwrapCalls = 0;
    mockUnwrapProjectKey.mockImplementation(() => {
      unwrapCalls++;
      if (unwrapCalls === 1) {
        return Promise.reject(new Error("Failed to unwrap project key"));
      }
      return Promise.resolve("mock_project_key" as unknown as CryptoKey);
    });

    const result = await prepareSecretsWithApiKey("project_123", DEFAULT_OPTIONS);

    expect(mockClearCachedUserKeys).toHaveBeenCalledTimes(1);
    expect(mockFetchUserKeysViaApiKey).toHaveBeenCalledTimes(1);
    expect(mockUnwrapProjectKey).toHaveBeenCalledTimes(2);
    expect(mockUnwrapProjectKey).toHaveBeenNthCalledWith(
      1,
      "enc_project_key",
      "key of stale_encrypted_private_key",
    );
    expect(mockUnwrapProjectKey).toHaveBeenNthCalledWith(
      2,
      "enc_project_key",
      "key of fresh_encrypted_private_key",
    );
    expect(realAuth.getCachedUserKeys(userKeyDb)?.encryptedPrivateKey).toBe(
      "fresh_encrypted_private_key",
    );
    expect(realAuth.getCachedUserKeys(userKeyDb)?.salt).toBe("fresh_salt");
    expect(result.secrets).toEqual({ API_KEY: "decrypted-value" });
  });

  test("asks nothing of the server when the device is locked", async () => {
    mockEnsureUnlocked.mockImplementation(() => Promise.resolve(false));
    await expect(prepareSecretsWithApiKey("project_123", DEFAULT_OPTIONS)).rejects.toThrow(
      "RELIC_PASSWORD is required for API key mode.",
    );
    expect(mockExportSecretsViaApiKey).not.toHaveBeenCalled();
    expect(mockFetchUserKeysViaApiKey).not.toHaveBeenCalled();
  });

  test("does not retry when keys are not from cache", async () => {
    realAuth.clearCachedUserKeys(userKeyDb);
    mockUnwrapProjectKey.mockImplementation(() =>
      Promise.reject(new Error("Failed to unwrap project key")),
    );

    await expect(prepareSecretsWithApiKey("project_123", DEFAULT_OPTIONS)).rejects.toThrow(
      "Failed to unwrap project key",
    );

    // first fetch is for normal key resolution; there should be no extra fetch for retry
    expect(mockFetchUserKeysViaApiKey).toHaveBeenCalledTimes(1);
    expect(mockClearCachedUserKeys).not.toHaveBeenCalled();
    expect(mockUnwrapProjectKey).toHaveBeenCalledTimes(1);
  });

  test("bubbles error when retry with fresh keys also fails", async () => {
    realAuth.cacheUserKeys(userKeyDb, {
      encryptedPrivateKey: "stale_encrypted_private_key",
      salt: "stale_salt",
      keysUpdatedAt: 1,
    });

    mockUnwrapProjectKey.mockImplementation(() =>
      Promise.reject(new Error("Failed to unwrap project key")),
    );

    await expect(prepareSecretsWithApiKey("project_123", DEFAULT_OPTIONS)).rejects.toThrow(
      "Failed to unwrap project key",
    );

    expect(mockClearCachedUserKeys).toHaveBeenCalledTimes(1);
    expect(mockFetchUserKeysViaApiKey).toHaveBeenCalledTimes(1);
    expect(mockUnwrapProjectKey).toHaveBeenCalledTimes(2);
  });

  test("propagates ProPlanRequiredError from export", async () => {
    mockExportSecretsViaApiKey.mockImplementation(() =>
      Promise.reject(
        new ProPlanRequiredError(
          "API keys require a Pro plan.",
          "https://withrelic.com/dashboard?action=upgrade",
        ),
      ),
    );

    const err = await prepareSecretsWithApiKey("project_123", DEFAULT_OPTIONS).catch((e) => e);

    expect(err).toBeInstanceOf(ProPlanRequiredError);
    expect(err.message).toBe("API keys require a Pro plan.");
    expect(err.upgradeUrl).toBe("https://withrelic.com/dashboard?action=upgrade");
  });

  test("passes a pinned protected-environment grant to the API key export", async () => {
    await prepareSecretsWithApiKey("project_123", {
      ...DEFAULT_OPTIONS,
      grant: "req_protected",
    });

    expect(mockExportSecretsViaApiKey).toHaveBeenCalledWith(
      "test-api-key",
      expect.objectContaining({ authorizationId: "req_protected" }),
    );
  });

  test("propagates ProPlanRequiredError from user keys fetch", async () => {
    mockFetchUserKeysViaApiKey.mockImplementation(() =>
      Promise.reject(
        new ProPlanRequiredError(
          "API keys require a Pro plan.",
          "https://withrelic.com/dashboard?action=upgrade",
        ),
      ),
    );

    const err = await prepareSecretsWithApiKey("project_123", DEFAULT_OPTIONS).catch((e) => e);

    expect(err).toBeInstanceOf(ProPlanRequiredError);
    expect(err.upgradeUrl).toBe("https://withrelic.com/dashboard?action=upgrade");
  });
});
