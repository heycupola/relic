import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import * as apiModule from "../lib/api";
import * as configModule from "../lib/config";
import * as cryptoModule from "../lib/crypto";
import * as pushDepsModule from "../lib/push/deps";
import { createFakeRotateDeps } from "../lib/rotate/test-helpers";
import * as telemetryModule from "../lib/telemetry";
import * as runModule from "./run";
import rotate from "./rotate";

const OLD_KEY = "rk_live_oldkey9876";
const NEW_KEY = "rk_live_newkey1234";

describe("rotate command", () => {
  let updateSecretBulk: ReturnType<typeof spyOn>;
  let exitSpy: ReturnType<typeof spyOn>;
  let logSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  let findConfigSpy: ReturnType<typeof spyOn>;
  let deps: ReturnType<typeof createFakeRotateDeps>;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    deps = createFakeRotateDeps({
      env: {
        RELIC_STRIPE_ADMIN_KEY: "sk_admin_key",
        RELIC_STRIPE_CONTEXT: "acct_123",
      },
      fetch: (call) => {
        if (call.method === "GET") {
          return {
            body: {
              data: [
                {
                  id: "mk_old",
                  name: "payments-key",
                  status: "active",
                  permissions: ["customer_read"],
                },
              ],
            },
          };
        }
        if (call.url.endsWith("/expire")) return { body: { id: "mk_old", status: "expired" } };
        return { body: { id: "mk_new", secret_key: { token: NEW_KEY } } };
      },
    });

    updateSecretBulk = spyOn(
      {
        updateSecretBulk: async () => ({
          success: true,
          updatedCount: 1,
          createdCount: 0,
          skippedCount: 0,
          secretIds: ["secret_1"],
        }),
      },
      "updateSecretBulk",
    );
    const fakeApi = {
      getProjectEnvironments: async () => [
        { id: "env_1", name: "production", slug: "production", projectId: "proj_1" },
      ],
      getEnvironmentData: async () => ({
        folders: [],
        secrets: [
          {
            id: "secret_1",
            key: "STRIPE_KEY",
            encryptedValue: "enc_old",
            environmentId: "env_1",
            valueType: "string" as const,
            scope: "shared" as const,
          },
        ],
      }),
      getProject: async () => ({
        id: "proj_1",
        name: "app",
        slug: "app",
        encryptedProjectKey: "enc_project_key",
        keyVersion: 1,
        isArchived: false,
        ownerId: "user_1",
      }),
      getCurrentUser: async () => ({
        id: "user_1",
        name: "Dev",
        email: "dev@example.com",
        hasPro: true,
      }),
      getProjectShare: async () => null,
      updateSecretBulk: (...args: unknown[]) => updateSecretBulk(...args),
    };

    const add = (spy: { mockRestore: () => void }) => {
      spies.push(spy);
      return spy;
    };

    add(
      spyOn(auth, "validateSession").mockResolvedValue({
        isValid: true,
        isExpired: false,
      } as Awaited<ReturnType<typeof auth.validateSession>>),
    );
    add(spyOn(auth, "hasPassword").mockResolvedValue(true));
    add(spyOn(auth, "getPasswordFromStorage").mockResolvedValue("password"));
    add(spyOn(auth, "getUserKeyCacheDb").mockResolvedValue({} as never));
    add(spyOn(apiModule, "getApi").mockReturnValue(fakeApi as unknown as apiModule.ProtectedApi));
    add(
      spyOn(runModule, "resolveUserKeys").mockResolvedValue({
        encryptedPrivateKey: "enc_private",
        salt: "salt",
        fromCache: false,
      }),
    );
    add(spyOn(runModule, "resolveProjectKey").mockResolvedValue({} as CryptoKey));
    add(spyOn(cryptoModule, "decryptSecretValue").mockResolvedValue(OLD_KEY));
    add(
      spyOn(cryptoModule, "encryptSecretValue").mockImplementation(
        async (_projectKey: CryptoKey, value: string) => `enc:${value}`,
      ),
    );
    add(spyOn(pushDepsModule, "createDefaultDeps").mockReturnValue(deps.deps));
    findConfigSpy = add(spyOn(configModule, "findConfig").mockResolvedValue(null));
    exitSpy = add(
      spyOn(telemetryModule, "exitWithTelemetry").mockImplementation(async () => {
        throw new Error("process.exit");
      }),
    );
    logSpy = add(spyOn(console, "log").mockImplementation(() => {}));
    errorSpy = add(spyOn(console, "error").mockImplementation(() => {}));
    stderrSpy = add(spyOn(process.stderr, "write").mockImplementation(() => true));
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  test("rotates a Stripe key end to end without printing secret values", async () => {
    await expect(
      rotate("STRIPE_KEY", {
        provider: "stripe",
        environment: "production",
        project: "proj_1",
        yes: true,
        stripeKeyName: "payments-key",
      }),
    ).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(0);
    const storedArgs = updateSecretBulk.mock.calls[0]?.[0] as {
      environmentId: string;
      folderId?: string;
      mode: string;
      secrets: Array<Record<string, unknown>>;
    };
    expect(storedArgs).toMatchObject({
      environmentId: "env_1",
      mode: "overwrite",
      secrets: [
        {
          secretId: "secret_1",
          key: "STRIPE_KEY",
          encryptedValue: `enc:${NEW_KEY}`,
          valueType: "string",
          scope: "shared",
        },
      ],
    });
    expect(storedArgs.folderId).toBeUndefined();

    expect(deps.fetchCalls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET https://api.stripe.com/v2/iam/api_keys?limit=100",
      "POST https://api.stripe.com/v2/iam/api_keys",
      "POST https://api.stripe.com/v2/iam/api_keys/mk_old/expire",
    ]);

    const output = logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    expect(output).toContain("Stored Stripe restricted key mk_new");
    expect(output).toContain("Revoked old Stripe restricted key mk_old");
    expect(output).not.toContain(OLD_KEY);
    expect(output).not.toContain(NEW_KEY);
    const stderr = [...stderrSpy.mock.calls, ...errorSpy.mock.calls].join("\n");
    expect(stderr).not.toContain(OLD_KEY);
    expect(stderr).not.toContain(NEW_KEY);
  });

  test("runs relic push for configured targets after saving", async () => {
    findConfigSpy.mockResolvedValue({
      config: { project_id: "proj_1", push: { targets: ["vercel"] } },
      configPath: "/work/relic.toml",
      rootDir: "/work",
    });
    const spawnSpy = spyOn(Bun, "spawn").mockReturnValue({
      exited: Promise.resolve(0),
    } as unknown as ReturnType<typeof Bun.spawn>);
    spies.push(spawnSpy);

    await expect(
      rotate("STRIPE_KEY", {
        provider: "stripe",
        environment: "production",
        project: "proj_1",
        yes: true,
        push: true,
        stripeKeyName: "payments-key",
      }),
    ).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    const argv = spawnSpy.mock.calls[0]?.[0] as string[];
    expect(argv.slice(-8)).toEqual([
      "push",
      "-e",
      "production",
      "-t",
      "vercel",
      "-p",
      "proj_1",
      "--yes",
    ]);
  });

  test("refuses non-interactive rotation without --yes before changing anything", async () => {
    const originalIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    try {
      await expect(
        rotate("STRIPE_KEY", {
          provider: "stripe",
          environment: "production",
          project: "proj_1",
          stripeKeyName: "payments-key",
        }),
      ).rejects.toThrow("process.exit");
    } finally {
      Object.defineProperty(process.stdin, "isTTY", {
        value: originalIsTTY,
        configurable: true,
      });
    }

    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(updateSecretBulk).not.toHaveBeenCalled();
    expect(deps.fetchCalls).toHaveLength(0);
    const errors = stderrSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    expect(errors).toContain("Refusing to rotate without confirmation");
  });

  test("rejects unknown providers before authentication", async () => {
    await expect(
      rotate("STRIPE_KEY", {
        provider: "nope",
        environment: "production",
        project: "proj_1",
      }),
    ).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(updateSecretBulk).not.toHaveBeenCalled();
    const errors = stderrSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    expect(errors).toContain("Unknown provider: nope");
    expect(errors).toContain("stripe, aws, postgres");
  });
});
