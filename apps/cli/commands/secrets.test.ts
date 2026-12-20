import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { EnvironmentData, Environment } from "../lib/api";
import type { Profile } from "../lib/profiles";
import secrets, { listProfileSecretNames, listSecretNames, SecretNamesError } from "./secrets";

const CIPHERTEXT = "ciphertext-that-must-never-leak";

const environments: Environment[] = [
  { id: "env_dev", name: "development", projectId: "proj_1" },
  { id: "env_prod", name: "production", projectId: "proj_1" },
];

const environmentData: EnvironmentData = {
  folders: [{ id: "fld_db", name: "database", environmentId: "env_dev" }],
  secrets: [
    {
      id: "s1",
      key: "STRIPE_KEY",
      encryptedValue: CIPHERTEXT,
      environmentId: "env_dev",
      valueType: "string",
      scope: "server",
    },
    {
      id: "s2",
      key: "DATABASE_URL",
      encryptedValue: CIPHERTEXT,
      environmentId: "env_dev",
      folderId: "fld_db",
      valueType: "string",
      scope: "server",
    },
    {
      id: "s3",
      key: "PUBLIC_API_URL",
      encryptedValue: CIPHERTEXT,
      environmentId: "env_dev",
      valueType: "string",
      scope: "client",
    },
  ],
};

const fakeApi = {
  getProjectEnvironments: async () => environments,
  getEnvironmentData: async () => environmentData,
};

describe("listSecretNames", () => {
  test("returns sorted names, scopes, and folders without any values", async () => {
    const result = await listSecretNames(fakeApi, "proj_1", { environment: "development" });

    expect(result).toEqual({
      projectId: "proj_1",
      environment: "development",
      folder: null,
      folders: ["database"],
      secrets: [
        { name: "DATABASE_URL", scope: "server", folder: "database" },
        { name: "PUBLIC_API_URL", scope: "client", folder: null },
        { name: "STRIPE_KEY", scope: "server", folder: null },
      ],
    });
    expect(JSON.stringify(result)).not.toContain(CIPHERTEXT);
    for (const secret of result.secrets) {
      expect(Object.keys(secret).sort()).toEqual(["folder", "name", "scope"]);
    }
  });

  test("matches environment names case-insensitively and returns the canonical name", async () => {
    const result = await listSecretNames(fakeApi, "proj_1", { environment: "DEVELOPMENT" });
    expect(result.environment).toBe("development");
  });

  test("filters by folder", async () => {
    const result = await listSecretNames(fakeApi, "proj_1", {
      environment: "development",
      folder: "Database",
    });
    expect(result.folder).toBe("database");
    expect(result.secrets.map((s) => s.name)).toEqual(["DATABASE_URL"]);
  });

  test("filters by scope", async () => {
    const result = await listSecretNames(fakeApi, "proj_1", {
      environment: "development",
      scope: "client",
    });
    expect(result.secrets.map((s) => s.name)).toEqual(["PUBLIC_API_URL"]);
  });

  test("reports unknown environments with the available names", async () => {
    const error = await listSecretNames(fakeApi, "proj_1", { environment: "staging" }).catch(
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(SecretNamesError);
    expect((error as SecretNamesError).code).toBe("environment_not_found");
    expect((error as SecretNamesError).message).toContain("development, production");
  });

  test("reports unknown folders", async () => {
    const error = await listSecretNames(fakeApi, "proj_1", {
      environment: "development",
      folder: "cache",
    }).catch((err: unknown) => err);
    expect((error as SecretNamesError).code).toBe("folder_not_found");
  });
});

describe("listProfileSecretNames", () => {
  const profile: Profile = {
    name: "worker",
    bindings: [
      { key: "DATABASE_URL", folder: "database", as: "POSTGRES_URL" },
      { key: "STRIPE_KEY", as: "STRIPE_SECRET_KEY" },
    ],
  };

  /** Mirrors the backend names query: root-only without a folder, names and scopes only. */
  function namesApi() {
    const calls: { environmentName: string; folderName?: string }[] = [];
    const api = {
      getProjectEnvironments: async (_projectId: string) => environments,
      listSecretNames: async (args: {
        projectId: string;
        environmentName: string;
        folderName?: string;
      }) => {
        calls.push({ environmentName: args.environmentName, folderName: args.folderName });
        const folder = args.folderName
          ? environmentData.folders.find(
              (f) => f.name.toLowerCase() === args.folderName!.toLowerCase(),
            )
          : undefined;
        if (args.folderName && !folder) throw new Error("Folder not found");
        const secrets = environmentData.secrets
          .filter((s) => (s.folderId ?? undefined) === folder?.id)
          .map((s) => ({ key: s.key, scope: s.scope, valueType: s.valueType }));
        return { secrets, count: secrets.length };
      },
      getEnvironmentData: async () => {
        throw new Error("profile listing must not download environment data");
      },
    };
    return { api, calls };
  }

  test("lists only output names with their source locations, one names read per folder", async () => {
    const { api, calls } = namesApi();

    const result = await listProfileSecretNames(api, "proj_1", {
      environment: "DEVELOPMENT",
      profile,
    });

    expect(result).toEqual({
      projectId: "proj_1",
      environment: "development",
      profile: "worker",
      folder: null,
      folders: ["database"],
      secrets: [
        { name: "POSTGRES_URL", scope: "server", folder: "database", source: "DATABASE_URL" },
        { name: "STRIPE_SECRET_KEY", scope: "server", folder: null, source: "STRIPE_KEY" },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("PUBLIC_API_URL");
    expect(JSON.stringify(result)).not.toContain(CIPHERTEXT);
    expect(calls).toEqual([
      { environmentName: "development", folderName: "database" },
      { environmentName: "development", folderName: undefined },
    ]);
  });

  test("does not resolve a root binding from a folder", async () => {
    const { api } = namesApi();
    const error = await listProfileSecretNames(api, "proj_1", {
      environment: "development",
      profile: { name: "api", bindings: [{ key: "DATABASE_URL", as: "DATABASE_URL" }] },
    }).catch((err: unknown) => err);

    expect((error as Error).message).toContain("missing a source");
    expect((error as Error).message).toContain("DATABASE_URL");
  });

  test("does not resolve a folder binding from the root", async () => {
    const { api } = namesApi();
    const error = await listProfileSecretNames(api, "proj_1", {
      environment: "development",
      profile: { name: "api", bindings: [{ key: "STRIPE_KEY", folder: "database", as: "KEY" }] },
    }).catch((err: unknown) => err);

    expect((error as Error).message).toContain("database/STRIPE_KEY");
  });

  test("fails on an unknown source folder", async () => {
    const { api, calls } = namesApi();
    const error = await listProfileSecretNames(api, "proj_1", {
      environment: "development",
      profile: { name: "api", bindings: [{ key: "URL", folder: "cache", as: "CACHE_URL" }] },
    }).catch((err: unknown) => err);

    expect((error as Error).message).toBe("Folder not found");
    expect(calls).toEqual([{ environmentName: "development", folderName: "cache" }]);
  });

  test("reports unknown environments before reading names", async () => {
    const { api, calls } = namesApi();
    const error = await listProfileSecretNames(api, "proj_1", {
      environment: "staging",
      profile,
    }).catch((err: unknown) => err);

    expect((error as SecretNamesError).code).toBe("environment_not_found");
    expect(calls).toEqual([]);
  });

  test("an empty profile lists nothing rather than the whole environment", async () => {
    const { api, calls } = namesApi();
    const result = await listProfileSecretNames(api, "proj_1", {
      environment: "development",
      profile: { name: "empty", bindings: [] },
    });

    expect(result.secrets).toEqual([]);
    expect(result.folders).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("secrets command", () => {
  let exitSpy: ReturnType<typeof spyOn>;
  let logSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    exitSpy = spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit");
    }) as never);
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    exitSpy.mockRestore();
    logSpy.mockRestore();
  });

  test("prints a JSON error for an invalid scope", async () => {
    await expect(
      secrets({ environment: "development", scope: "everything", json: true }),
    ).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(1);
    const output = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(output.error.code).toBe("invalid_option");
  });

  test("rejects --folder with --profile before connecting", async () => {
    await expect(
      secrets({ environment: "development", profile: "api", folder: "database", json: true }),
    ).rejects.toThrow("process.exit");

    const output = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(output.error.code).toBe("invalid_option");
    expect(output.error.message).toContain("--folder");
  });
});
