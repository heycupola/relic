import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as auth from "@repo/auth";
import { AuthNetworkError } from "@repo/auth";
import { encryptBoundSecret, generateAESKey } from "@repo/crypto";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import type {
  Environment,
  EnvironmentData,
  FullUser,
  Project,
  ProtectedApi,
  Secret,
} from "../lib/api";
import * as apiModule from "../lib/api";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE } from "../lib/cli";
import { decryptSecretValue, encryptSecretValue, ProjectKeyError } from "../lib/crypto";
import type { Profile } from "../lib/profiles";
import { capturePrinter, plain } from "../lib/ui.capture";
import secrets, {
  createSecretsDeps,
  listProfileSecretNames,
  listSecretNames,
  registerSecretsCommands,
  renderSecretNames,
  SecretNamesError,
  type SecretsDeps,
  type SecretsTerminal,
  secretsDelete,
  secretsGet,
  secretsScope,
  secretsSet,
  toSecretsFailure,
} from "./secrets";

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
  listSecretEditors: async (_environmentId: string) => [
    { userId: "user_1", email: "ada@example.test" as string | null },
    { userId: "user_2", email: null },
  ],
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

  test("takes the ID of an environment and a folder, and returns their names", async () => {
    const read: string[] = [];
    const api = {
      ...fakeApi,
      getEnvironmentData: async (environmentId: string) => {
        read.push(environmentId);
        return environmentData;
      },
    };
    const result = await listSecretNames(api, "proj_1", {
      environment: "env_dev",
      folder: "fld_db",
    });

    expect(read).toEqual(["env_dev"]);
    expect(result).toEqual({
      projectId: "proj_1",
      environment: "development",
      folder: "database",
      folders: ["database"],
      secrets: [{ name: "DATABASE_URL", scope: "server", folder: "database" }],
    });
  });

  test("an ID that matches nothing is not found, as it was typed", async () => {
    await expect(listSecretNames(fakeApi, "proj_1", { environment: "env_x" })).rejects.toThrow(
      'Environment "env_x" not found. Available: development, production',
    );
    await expect(
      listSecretNames(fakeApi, "proj_1", { environment: "env_dev", folder: "fld_x" }),
    ).rejects.toThrow('Folder "fld_x" not found. Available: database');
  });
});

const CHANGED_AT = Date.UTC(2026, 9, 1);
const UPDATED_AT = Date.UTC(2026, 9, 2);

const detailedData: EnvironmentData = {
  folders: environmentData.folders,
  secrets: [
    {
      ...environmentData.secrets[0]!,
      valueType: "number",
      valueChangedAt: CHANGED_AT,
      updatedAt: UPDATED_AT,
      updatedBy: "user_1",
      rotateEveryDays: 90,
    },
    {
      ...environmentData.secrets[1]!,
      valueChangedAt: CHANGED_AT,
      updatedAt: UPDATED_AT,
      updatedBy: "user_2",
    },
  ],
};

const DETAILED_ENTRIES = [
  {
    name: "DATABASE_URL",
    scope: "server",
    folder: "database",
    id: "s2",
    valueType: "string",
    valueChangedAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-02T00:00:00.000Z",
    updatedBy: "user_2",
    updatedByEmail: null,
    rotateEveryDays: null,
  },
  {
    name: "STRIPE_KEY",
    scope: "server",
    folder: null,
    id: "s1",
    valueType: "number",
    valueChangedAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-02T00:00:00.000Z",
    updatedBy: "user_1",
    updatedByEmail: "ada@example.test",
    rotateEveryDays: 90,
  },
];

describe("listSecretNames with details", () => {
  function editorsApi(
    listSecretEditors: (typeof fakeApi)["listSecretEditors"],
    data: EnvironmentData = detailedData,
  ) {
    const asked: string[] = [];
    const api = {
      ...fakeApi,
      getEnvironmentData: async () => data,
      listSecretEditors: async (environmentId: string) => {
        asked.push(environmentId);
        return await listSecretEditors(environmentId);
      },
    };
    return { api, asked };
  }
  const options = { environment: "development", details: true };

  test("maps emails by user ID with one request for all secrets", async () => {
    const [first] = detailedData.secrets;
    const editors = ["user_1", "user_2", undefined, "user_gone", "user_3", "user_1"];
    const { api, asked } = editorsApi(
      async () => [
        { userId: "user_3", email: null },
        { userId: "user_2", email: "grace@example.test" },
        { userId: "user_1", email: "ada@example.test" },
      ],
      {
        folders: [],
        secrets: editors.map((updatedBy, i) => ({
          ...first!,
          id: `s${i}`,
          key: `K${i}`,
          updatedBy,
        })),
      },
    );

    const { secrets: entries } = await listSecretNames(api, "proj_1", options);

    expect(asked).toEqual(["env_dev"]);
    expect(entries.map((entry) => [entry.updatedBy, entry.updatedByEmail])).toEqual([
      ["user_1", "ada@example.test"],
      ["user_2", "grace@example.test"],
      [null, null],
      ["user_gone", null],
      ["user_3", null],
      ["user_1", "ada@example.test"],
    ]);
    const keys = Object.keys(entries[0]!);
    expect(keys[keys.indexOf("updatedBy") + 1]).toBe("updatedByEmail");
  });

  test("starts the request together with the listing", async () => {
    const { api, asked } = editorsApi(async () => []);
    let askedDuringListing = 0;
    api.getEnvironmentData = async () => {
      await Promise.resolve();
      askedDuringListing = asked.length;
      return detailedData;
    };
    await listSecretNames(api, "proj_1", options);
    expect(askedDuringListing).toBe(1);
  });

  test.each([
    ["a plain error", new Error("Could not find public function")],
    ["a refusal", new ConvexError({ code: "INSUFFICIENT_PERMISSION", message: "No." })],
  ])("lists without emails after %s", async (_name, failure) => {
    const { api } = editorsApi(async () => {
      throw failure;
    });
    const { secrets: entries } = await listSecretNames(api, "proj_1", options);
    expect(entries).toEqual(
      DETAILED_ENTRIES.map((entry) => ({ ...entry, updatedByEmail: null })) as typeof entries,
    );
  });

  test("does not hide an unreachable server", async () => {
    const failure = new apiModule.NetworkError("Couldn't reach Relic.");
    const { api } = editorsApi(async () => {
      throw failure;
    });
    await expect(listSecretNames(api, "proj_1", options)).rejects.toBe(failure);
  });

  test("asks for no editors without details", async () => {
    const { api, asked } = editorsApi(async () => []);
    const { secrets: entries } = await listSecretNames(api, "proj_1", {
      environment: "development",
    });
    expect(asked).toEqual([]);
    expect(entries[0]).not.toHaveProperty("updatedByEmail");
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

  test("takes the ID of the environment", async () => {
    const { api, calls } = namesApi();
    const result = await listProfileSecretNames(api, "proj_1", {
      environment: environments[0]!.id,
      profile,
    });
    expect(result.environment).toBe(environments[0]!.name);
    expect(calls[0]?.environmentName).toBe(environments[0]!.name);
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

describe("renderSecretNames", () => {
  function render(result: Parameters<typeof renderSecretNames>[0]): string[] {
    const { lines, to } = capturePrinter();
    renderSecretNames(result, to);
    return lines;
  }

  test("lists names with their scope and folder, then counts them", async () => {
    const result = await listSecretNames(fakeApi, "proj_1", { environment: "development" });
    const lines = render(result);

    expect(lines).toEqual([
      "NAME            SCOPE   FOLDER",
      "DATABASE_URL    server  database",
      "PUBLIC_API_URL  client",
      "STRIPE_KEY      server",
      "",
      "3 secrets in development",
    ]);
    expect(lines.join("\n")).not.toContain(CIPHERTEXT);
  });

  test("does not repeat the folder that was asked for", async () => {
    const result = await listSecretNames(fakeApi, "proj_1", {
      environment: "development",
      folder: "database",
    });

    expect(render(result)).toEqual([
      "NAME          SCOPE",
      "DATABASE_URL  server",
      "",
      "1 secret in development/database",
    ]);
  });

  test("shows where each name of a profile comes from", () => {
    const lines = render({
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

    expect(lines).toEqual([
      "NAME               SCOPE   SOURCE",
      "POSTGRES_URL       server  database/DATABASE_URL",
      "STRIPE_SECRET_KEY  server  STRIPE_KEY",
      "",
      "2 secrets in development, profile worker",
    ]);
  });

  test("is one line when there is nothing to list", () => {
    const lines = render({
      projectId: "proj_1",
      environment: "production",
      folder: "database",
      folders: [],
      secrets: [],
    });
    expect(lines).toEqual([expect.stringMatching(/^\S No secrets in "production\/database"$/)]);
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

  test("rejects --details with --profile", async () => {
    await expect(
      secrets({ environment: "development", profile: "api", details: true, json: true }),
    ).rejects.toThrow("process.exit");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual({
      error: { code: "invalid_option", message: "--details cannot be used with --profile" },
    });
  });

  test("rejects --details without --json on stderr", async () => {
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
    try {
      await expect(secrets({ environment: "development", details: true })).rejects.toThrow(
        "process.exit",
      );
      const text = stderrSpy.mock.calls.map(([chunk]) => String(chunk)).join("");
      expect(text).toContain("--details needs --json");
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      stderrSpy.mockRestore();
    }
  });

  test.each([
    [
      "an unreachable server for the editors",
      { listSecretEditors: new apiModule.NetworkError("Couldn't reach Relic.") },
      { code: "network", message: "Couldn't reach Relic." },
    ],
    [
      "a refused listing",
      {
        getEnvironmentData: new ConvexError({
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests. Please wait 7 seconds.",
          retryAfterSeconds: 7,
        }),
      },
      {
        code: "rate_limited",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      },
    ],
    [
      "a failure without a sentence",
      { getEnvironmentData: "not an error" },
      { code: "failed", message: "Failed to fetch secret names" },
    ],
  ])("--json --details prints the whole failure of %s", async (_name, failures, error) => {
    const sessionSpy = spyOn(auth, "validateSession").mockResolvedValue({
      isValid: true,
      isExpired: false,
    } as Awaited<ReturnType<typeof auth.validateSession>>);
    const failing = Object.fromEntries(
      Object.entries(failures).map(([name, failure]) => [name, () => Promise.reject(failure)]),
    );
    const apiSpy = spyOn(apiModule, "getApi").mockReturnValue({
      ...fakeApi,
      ...failing,
    } as unknown as ProtectedApi);
    try {
      await expect(
        secrets({ environment: "development", project: "proj_1", json: true, details: true }),
      ).rejects.toThrow("process.exit");
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual({ error });
    } finally {
      sessionSpy.mockRestore();
      apiSpy.mockRestore();
    }
  });

  test("a refused listing shows the server's sentence on the terminal, not its data", async () => {
    const sessionSpy = spyOn(auth, "validateSession").mockResolvedValue({
      isValid: true,
      isExpired: false,
    } as Awaited<ReturnType<typeof auth.validateSession>>);
    const apiSpy = spyOn(apiModule, "getApi").mockReturnValue({
      ...fakeApi,
      getEnvironmentData: () =>
        Promise.reject(
          new ConvexError({
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests. Please wait 7 seconds.",
            retryAfterSeconds: 7,
          }),
        ),
    } as unknown as ProtectedApi);
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
    try {
      await expect(secrets({ environment: "development", project: "proj_1" })).rejects.toThrow(
        "process.exit",
      );
      const shown = plain(stderrSpy.mock.calls.map(([chunk]) => String(chunk)).join(""));
      expect(shown).toContain("Too many requests. Please wait 7 seconds.");
      expect(shown).not.toContain("RATE_LIMIT_EXCEEDED");
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      sessionSpy.mockRestore();
      apiSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  test("--json adds the details only with --details", async () => {
    const sessionSpy = spyOn(auth, "validateSession").mockResolvedValue({
      isValid: true,
      isExpired: false,
    } as Awaited<ReturnType<typeof auth.validateSession>>);
    const apiSpy = spyOn(apiModule, "getApi").mockReturnValue({
      ...fakeApi,
      getEnvironmentData: async () => detailedData,
    } as unknown as ProtectedApi);
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
    try {
      const options = { environment: "development", project: "proj_1", json: true };
      await secrets({ ...options, details: true });
      await secrets(options);

      expect(logSpy).toHaveBeenCalledTimes(2);
      const location = {
        projectId: "proj_1",
        environment: "development",
        folder: null,
        folders: ["database"],
      };
      expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual({
        ...location,
        secrets: DETAILED_ENTRIES,
      });
      expect(String(logSpy.mock.calls[0]?.[0])).not.toContain(CIPHERTEXT);
      expect(String(logSpy.mock.calls[1]?.[0])).toBe(
        JSON.stringify(
          {
            ...location,
            secrets: DETAILED_ENTRIES.map(({ name, scope, folder }) => ({ name, scope, folder })),
          },
          null,
          2,
        ),
      );
      expect(stderrSpy).not.toHaveBeenCalled();
    } finally {
      sessionSpy.mockRestore();
      apiSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });
});

const VALUE = "synthetic-plaintext-123";
const OTHER_VALUE = "synthetic-plaintext-456";
const projectKey = await generateAESKey();

async function seedEnvironmentData(
  entries: Array<{
    id: string;
    key: string;
    value: string;
    folderId?: string;
    scope?: Secret["scope"];
    valueType?: Secret["valueType"];
  }>,
): Promise<EnvironmentData> {
  const secrets: Secret[] = await Promise.all(
    entries.map(async (entry): Promise<Secret> => ({
      id: entry.id,
      key: entry.key,
      encryptedValue: await encryptSecretValue(projectKey, entry.value),
      environmentId: "env_dev",
      folderId: entry.folderId,
      valueType: entry.valueType ?? "string",
      scope: entry.scope ?? "shared",
    })),
  );
  return {
    folders: [{ id: "fld_db", name: "database", environmentId: "env_dev" }],
    secrets,
  };
}

interface RecordedCalls {
  createSecret: Array<{
    environmentId: string;
    folderId?: string;
    key: string;
    encryptedValue: string;
    valueType?: string;
    scope?: string;
    expectedKeyVersion?: number;
  }>;
  updateSecret: Array<{
    secretId: string;
    key?: string;
    encryptedValue?: string;
    valueType?: string;
    scope?: string;
    expectedKeyVersion?: number;
  }>;
  deleteSecret: string[];
  exportSecrets: ExportArgs[];
}

type ExportArgs = Parameters<ProtectedApi["exportSecrets"]>[0];

function createFakeApi(
  data: EnvironmentData,
  options: {
    project?: Partial<Project>;
    user?: Partial<FullUser>;
    share?: { encryptedProjectKey: string } | null;
    /** The ordinary read then has no ciphertext, as on the server. */
    isProtected?: boolean;
    /** Another key than the project's, as after a rotation. */
    exportedProjectKey?: string;
  } = {},
) {
  const calls: RecordedCalls = {
    createSecret: [],
    updateSecret: [],
    deleteSecret: [],
    exportSecrets: [],
  };
  const project: Project = {
    id: "proj_1",
    name: "app",
    slug: "app",
    encryptedProjectKey: "enc_project_key",
    keyVersion: 3,
    isArchived: false,
    ownerId: "user_1",
    ...options.project,
  };
  const user: FullUser = {
    id: "user_1",
    name: "Ada",
    email: "ada@example.test",
    hasPro: true,
    encryptedPrivateKey: "enc_private_key",
    salt: "salt",
    ...options.user,
  };
  const api = {
    getProjectEnvironments: async () =>
      environments.map((environment) => ({ ...environment, isProtected: !!options.isProtected })),
    getEnvironmentData: async () =>
      options.isProtected
        ? { ...data, secrets: data.secrets.map((secret) => ({ ...secret, encryptedValue: "" })) }
        : data,
    exportSecrets: async (args: ExportArgs) => {
      calls.exportSecrets.push(args);
      const rows = data.secrets.filter(
        (secret) => secret.folderId === args.folderId && args.keys?.includes(secret.key),
      );
      return {
        secrets: rows.map(({ id, key, encryptedValue, scope, valueType }) => ({
          id,
          key,
          encryptedValue,
          scope,
          valueType,
        })),
        count: rows.length,
        encryptedProjectKey: options.exportedProjectKey ?? project.encryptedProjectKey,
        environmentId: args.environmentId,
        folderId: args.folderId ?? null,
      };
    },
    getProject: async () => project,
    getFullUser: async () => user,
    getProjectShare: async () => options.share ?? null,
    createSecret: async (args: RecordedCalls["createSecret"][number]) => {
      calls.createSecret.push(args);
      return { id: "new_secret" };
    },
    updateSecret: async (args: RecordedCalls["updateSecret"][number]) => {
      calls.updateSecret.push(args);
      return { success: true };
    },
    deleteSecret: async (secretId: string) => {
      calls.deleteSecret.push(secretId);
      return { success: true };
    },
  };
  return { api: api as unknown as ProtectedApi, calls };
}

interface FakeTerminal extends SecretsTerminal {
  answers: Array<string | boolean | undefined>;
  prompts: string[];
  written: string[];
  stdin: string;
}

function createTerminal(overrides: Partial<FakeTerminal> = {}): FakeTerminal {
  const terminal: FakeTerminal = {
    stdinIsTTY: true,
    stdoutIsTTY: true,
    answers: [],
    prompts: [],
    written: [],
    stdin: "",
    readStdin: async () => terminal.stdin,
    promptSecret: async (message) => {
      terminal.prompts.push(`secret:${message}`);
      return terminal.answers.shift() as string | undefined;
    },
    confirm: async (message) => {
      terminal.prompts.push(message);
      return terminal.answers.shift() as boolean;
    },
    writeValue: (value) => {
      terminal.written.push(value);
    },
    ...overrides,
  };
  return terminal;
}

function createDeps(api: ProtectedApi, terminal: FakeTerminal) {
  const exits: number[] = [];
  const unlocked: string[] = [];
  const deps: SecretsDeps = {
    api: () => api,
    hasSession: async () => true,
    resolveProjectId: async (project) => project ?? "proj_1",
    unlockProjectKey: async (encryptedProjectKey) => {
      unlocked.push(encryptedProjectKey);
      return projectKey;
    },
    terminal,
    exit: async (code) => {
      exits.push(code);
      throw new Error(`exit ${code}`);
    },
  };
  return { deps, exits, unlocked };
}

describe("secrets set, get, and delete", () => {
  let logSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  const savedCi = process.env.CI;

  beforeEach(() => {
    // ora prints plain lines here, also when the tests run in a terminal.
    process.env.CI = "true";
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
    stderrSpy.mockRestore();
    if (savedCi === undefined) delete process.env.CI;
    else process.env.CI = savedCi;
  });

  function stdoutText(): string {
    return logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
  }

  function errorText(): string {
    return errorSpy.mock.calls.map((call: unknown[]) => call.map(String).join(" ")).join("\n");
  }

  function stderrText(): string {
    return stderrSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("");
  }

  function output(): string {
    return [stdoutText(), errorText(), stderrText()].join("\n");
  }

  describe("secrets set", () => {
    test("reads stdin, encrypts locally, and creates the secret with scope and folder", async () => {
      const data = await seedEnvironmentData([]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({
        stdinIsTTY: false,
        stdoutIsTTY: false,
        stdin: `${VALUE}\n`,
      });
      const { deps, exits } = createDeps(api, terminal);

      await secretsSet(
        "NEW_KEY",
        { environment: "development", folder: "database", scope: "server" },
        deps,
      );

      expect(exits).toEqual([]);
      expect(terminal.prompts).toEqual([]);
      expect(stderrText()).toContain('Created NEW_KEY in "development/database"');
      expect(calls.updateSecret).toEqual([]);
      expect(calls.createSecret).toHaveLength(1);
      const created = calls.createSecret[0]!;
      expect(created).toMatchObject({
        environmentId: "env_dev",
        folderId: "fld_db",
        key: "NEW_KEY",
        valueType: "string",
        scope: "server",
        expectedKeyVersion: 3,
      });
      expect(created.encryptedValue).not.toContain(VALUE);
      expect(await decryptSecretValue(projectKey, created.encryptedValue, created)).toBe(VALUE);
      expect(output()).not.toContain(VALUE);
    });

    test("--json reports what changed without the value", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: OTHER_VALUE }]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false, stdin: VALUE });
      const { deps, exits } = createDeps(api, terminal);

      await secretsSet("NEW_KEY", { environment: "development", json: true }, deps);
      expect(JSON.parse(stdoutText())).toMatchObject({
        status: "created",
        environment: "development",
        folder: null,
        key: "NEW_KEY",
        scope: "shared",
      });
      logSpy.mockClear();
      await secretsSet("STRIPE_KEY", { environment: "development", json: true }, deps);
      expect(JSON.parse(stdoutText())).toMatchObject({ status: "updated", key: "STRIPE_KEY" });
      expect(exits).toEqual([]);
      expect(output()).not.toContain(VALUE);

      logSpy.mockClear();
      await expect(
        secretsSet("bad-key", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText()).error.code).toBe("invalid_option");
    });

    test("prompts with a hidden prompt on a TTY and updates an existing secret", async () => {
      const data = await seedEnvironmentData([
        {
          id: "s1",
          key: "STRIPE_KEY",
          value: OTHER_VALUE,
          scope: "server",
          valueType: "number",
        },
      ]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({
        stdinIsTTY: true,
        stdoutIsTTY: true,
        answers: ["42"],
      });
      const { deps, exits } = createDeps(api, terminal);

      await secretsSet("STRIPE_KEY", { environment: "DEVELOPMENT" }, deps);

      expect(exits).toEqual([]);
      expect(terminal.prompts).toEqual(["secret:Value for STRIPE_KEY (development)"]);
      expect(calls.createSecret).toEqual([]);
      expect(calls.updateSecret).toHaveLength(1);
      const updated = calls.updateSecret[0]!;
      expect(updated).toMatchObject({
        secretId: "s1",
        key: "STRIPE_KEY",
        valueType: "number",
        scope: "server",
        expectedKeyVersion: 3,
      });
      expect(
        await decryptSecretValue(projectKey, updated.encryptedValue!, { key: "STRIPE_KEY" }),
      ).toBe("42");
      expect(output()).not.toContain("42");
    });

    test("uses the share key for a shared project", async () => {
      const data = await seedEnvironmentData([]);
      const { api, calls } = createFakeApi(data, {
        project: { ownerId: "owner_1" },
        user: { id: "user_2" },
        share: { encryptedProjectKey: "share_project_key" },
      });
      const terminal = createTerminal({
        stdinIsTTY: false,
        stdoutIsTTY: false,
        stdin: VALUE,
      });
      const { deps, unlocked } = createDeps(api, terminal);

      await secretsSet("NEW_KEY", { environment: "development" }, deps);

      expect(unlocked).toEqual(["share_project_key"]);
      expect(calls.createSecret).toHaveLength(1);
    });

    test("rejects invalid keys, scopes, empty values, and cancelled prompts without mutating", async () => {
      const data = await seedEnvironmentData([]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({
        stdinIsTTY: false,
        stdoutIsTTY: false,
        stdin: VALUE,
      });

      let setup = createDeps(api, terminal);
      await expect(
        secretsSet("bad-key", { environment: "development" }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(setup.exits).toEqual([1]);
      expect(output()).toContain("Invalid key");

      setup = createDeps(api, terminal);
      await expect(
        secretsSet("NEW_KEY", { environment: "development", scope: "everything" }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(output()).toContain("--scope must be: client, server, or shared");

      const empty = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false, stdin: "" });
      setup = createDeps(api, empty);
      await expect(
        secretsSet("NEW_KEY", { environment: "development" }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(output()).toContain("Secret value cannot be empty");

      const tooLong = createTerminal({
        stdinIsTTY: false,
        stdoutIsTTY: false,
        stdin: "x".repeat(10001),
      });
      setup = createDeps(api, tooLong);
      await expect(
        secretsSet("NEW_KEY", { environment: "development" }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(output()).toContain("at most 10000 characters");

      const cancelled = createTerminal({
        stdinIsTTY: true,
        stdoutIsTTY: true,
        answers: [undefined],
      });
      setup = createDeps(api, cancelled);
      await secretsSet("NEW_KEY", { environment: "development" }, setup.deps);
      expect(setup.exits).toEqual([]);
      expect(stderrText()).toContain("Cancelled");
      expect(calls.createSecret).toEqual([]);
      expect(calls.updateSecret).toEqual([]);
    });
  });

  describe("secrets set --create-only, --type, and IDs", () => {
    const piped = (stdin: string) =>
      createTerminal({ stdinIsTTY: false, stdoutIsTTY: false, stdin });

    test("--create-only fails on an existing key before anything is unlocked, read, or sent", async () => {
      const data = await seedEnvironmentData([
        { id: "s1", key: "DATABASE_URL", value: OTHER_VALUE, folderId: "fld_db" },
      ]);
      const { api, calls } = createFakeApi(data);
      const terminal = piped(VALUE);
      let reads = 0;
      terminal.readStdin = async () => {
        reads++;
        return VALUE;
      };
      const { deps, exits, unlocked } = createDeps(api, terminal);

      await expect(
        secretsSet(
          "DATABASE_URL",
          { environment: "development", folder: "database", createOnly: true, json: true },
          deps,
        ),
      ).rejects.toThrow("exit 1");

      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toEqual({
        error: {
          code: "secret_exists",
          message: 'Secret "DATABASE_URL" already exists in development/database.',
        },
      });
      expect(stderrText()).toBe("");
      expect(reads).toBe(0);
      expect(unlocked).toEqual([]);
      expect(calls.createSecret).toEqual([]);
      expect(calls.updateSecret).toEqual([]);
    });

    test("--create-only creates a key that exists only in another location", async () => {
      const data = await seedEnvironmentData([
        { id: "s1", key: "DATABASE_URL", value: OTHER_VALUE, folderId: "fld_db" },
      ]);
      const { api, calls } = createFakeApi(data);
      const { deps } = createDeps(api, piped(VALUE));

      await secretsSet(
        "DATABASE_URL",
        { environment: "development", createOnly: true, json: true },
        deps,
      );

      expect(JSON.parse(stdoutText()).status).toBe("created");
      expect(calls.createSecret).toHaveLength(1);
      expect(calls.updateSecret).toEqual([]);
    });

    test("a duplicate that only the server saw is secret_exists too", async () => {
      const { api } = createFakeApi(await seedEnvironmentData([]));
      const message = "A secret with this identifier already exists";
      api.createSecret = async () => {
        throw new ConvexError(JSON.stringify({ code: "RESOURCE_ALREADY_EXISTS", message }));
      };
      const { deps } = createDeps(api, piped(VALUE));

      await expect(
        secretsSet("NEW_KEY", { environment: "development", createOnly: true, json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText())).toEqual({ error: { code: "secret_exists", message } });
    });

    test.each([
      ["number", "42"],
      ["boolean", "true"],
      ["string", "42"],
    ])("--type %s stores that type for a new and an existing secret", async (type, value) => {
      const data = await seedEnvironmentData([
        {
          id: "s1",
          key: "OLD_KEY",
          value: OTHER_VALUE,
          valueType: type === "string" ? "number" : "string",
        },
      ]);
      const { api, calls } = createFakeApi(data);
      const { deps } = createDeps(api, piped(`${value}\n`));

      await secretsSet("NEW_KEY", { environment: "development", type, json: true }, deps);
      expect(stdoutText()).toBe(
        JSON.stringify(
          {
            status: "created",
            projectId: "proj_1",
            environment: "development",
            folder: null,
            key: "NEW_KEY",
            scope: "shared",
            valueType: type,
          },
          null,
          2,
        ),
      );
      logSpy.mockClear();
      await secretsSet("OLD_KEY", { environment: "development", type, json: true }, deps);
      expect(JSON.parse(stdoutText())).toMatchObject({ status: "updated", valueType: type });

      expect(calls.createSecret[0]?.valueType).toBe(type);
      expect(calls.updateSecret[0]?.valueType).toBe(type);
    });

    test("without --type the document has the type that today's rule picks", async () => {
      const data = await seedEnvironmentData([
        { id: "s1", key: "OLD_KEY", value: "1", valueType: "number" },
      ]);
      const { api } = createFakeApi(data);
      const { deps } = createDeps(api, piped("42"));

      await secretsSet("NEW_KEY", { environment: "development", json: true }, deps);
      expect(JSON.parse(stdoutText()).valueType).toBe("string");
      logSpy.mockClear();
      await secretsSet("OLD_KEY", { environment: "development", json: true }, deps);
      expect(JSON.parse(stdoutText()).valueType).toBe("number");
    });

    test.each(["number", "boolean"])(
      "--type %s refuses another value without repeating it",
      async (type) => {
        const { api, calls } = createFakeApi(await seedEnvironmentData([]));
        const { deps } = createDeps(api, piped("abc"));

        await expect(
          secretsSet("NEW_KEY", { environment: "development", type, json: true }, deps),
        ).rejects.toThrow("exit 1");

        expect(JSON.parse(stdoutText())).toEqual({
          error: { code: "invalid_option", message: `The value is not a ${type}.` },
        });
        expect(output()).not.toContain("abc");
        expect(calls.createSecret).toEqual([]);
      },
    );

    test("refuses an unknown --type", async () => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([]));
      const { deps } = createDeps(api, piped(VALUE));
      await expect(
        secretsSet("NEW_KEY", { environment: "development", type: "json", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText())).toEqual({
        error: { code: "invalid_option", message: "--type must be: string, number, or boolean" },
      });
      expect(calls.createSecret).toEqual([]);
    });

    test("takes the ID of the environment and the folder and prints their names", async () => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([]));
      const { deps } = createDeps(api, piped(VALUE));

      await secretsSet("NEW_KEY", { environment: "env_dev", folder: "fld_db", json: true }, deps);

      expect(JSON.parse(stdoutText())).toMatchObject({
        environment: "development",
        folder: "database",
      });
      expect(calls.createSecret[0]).toMatchObject({ environmentId: "env_dev", folderId: "fld_db" });
    });

    test.each([
      [{ environment: "env_x" }, "environment_not_found", 'Environment "env_x" not found.'],
      [
        { environment: "env_dev", folder: "fld_x" },
        "folder_not_found",
        'Folder "fld_x" not found.',
      ],
    ])("reports an ID that matches nothing: %j", async (location, code, message) => {
      const { api } = createFakeApi(await seedEnvironmentData([]));
      const { deps } = createDeps(api, piped(VALUE));
      await expect(secretsSet("NEW_KEY", { ...location, json: true }, deps)).rejects.toThrow(
        "exit 1",
      );
      const { error } = JSON.parse(stdoutText());
      expect(error.code).toBe(code);
      expect(error.message).toStartWith(message);
    });
  });

  describe("secrets set --json refusals", () => {
    const piped = () => createTerminal({ stdinIsTTY: false, stdoutIsTTY: false, stdin: VALUE });

    test.each([
      [
        {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests. Please wait 7 seconds.",
          retryAfterSeconds: 7,
        },
        {
          code: "rate_limited",
          message: "Too many requests. Please wait 7 seconds.",
          retryAfterSeconds: 7,
        },
      ],
      [
        {
          code: "PRO_PLAN_REQUIRED",
          message: "This needs Pro.",
          upgradeUrl: "https://relic.example.test/upgrade",
        },
        {
          code: "plan_required",
          message: "This needs Pro.",
          upgradeUrl: "https://relic.example.test/upgrade",
        },
      ],
      [
        { code: "PROJECT_INACCESSIBLE", message: "This project is archived." },
        { code: "project_inaccessible", message: "This project is archived." },
      ],
    ])("reports %j", async (refusal, error) => {
      const { api } = createFakeApi(await seedEnvironmentData([]));
      api.createSecret = async () => {
        throw new ConvexError(refusal);
      };
      const { deps, exits } = createDeps(api, piped());

      await expect(
        secretsSet("NEW_KEY", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toEqual({ error });
      expect(output()).not.toContain(VALUE);
    });

    test("an archived project is project_inaccessible", async () => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([]), {
        project: { isArchived: true },
      });
      const { deps } = createDeps(api, piped());

      await expect(
        secretsSet("NEW_KEY", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText())).toEqual({
        error: { code: "project_inaccessible", message: 'Project "app" is archived.' },
      });
      expect(calls.createSecret).toEqual([]);
    });
  });

  describe("secrets scope", () => {
    async function setup(entries: Parameters<typeof seedEnvironmentData>[0]) {
      const { api, calls } = createFakeApi(await seedEnvironmentData(entries));
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      return { api, calls, terminal, ...createDeps(api, terminal) };
    }
    const entry = { id: "s1", key: "STRIPE_KEY", value: VALUE };

    test.each(["string", "number", "boolean"] as const)(
      "sends only the new scope and the stored type of a %s",
      async (valueType) => {
        const { calls, deps, exits, terminal, unlocked } = await setup([{ ...entry, valueType }]);

        await secretsScope(
          "STRIPE_KEY",
          "server",
          { environment: "development", json: true },
          deps,
        );

        expect(calls.updateSecret).toStrictEqual([{ secretId: "s1", scope: "server", valueType }]);
        expect(stdoutText()).toBe(
          JSON.stringify(
            {
              status: "updated",
              projectId: "proj_1",
              environment: "development",
              folder: null,
              key: "STRIPE_KEY",
              scope: "server",
            },
            null,
            2,
          ),
        );
        expect(stderrText()).toBe("");
        expect(exits).toEqual([]);
        expect(unlocked).toEqual([]);
        expect(terminal.prompts).toEqual([]);
      },
    );

    test("writes nothing when the secret already has the scope", async () => {
      const { calls, deps, exits } = await setup([{ ...entry, scope: "server" }]);

      await secretsScope("STRIPE_KEY", "server", { environment: "development", json: true }, deps);

      expect(JSON.parse(stdoutText())).toEqual({
        status: "unchanged",
        projectId: "proj_1",
        environment: "development",
        folder: null,
        key: "STRIPE_KEY",
        scope: "server",
      });
      expect(calls.updateSecret).toEqual([]);
      expect(exits).toEqual([]);
    });

    test.each([
      { environment: "DEVELOPMENT", folder: "Database" },
      { environment: "env_dev", folder: "fld_db" },
    ])("changes the secret of the folder and prints stored names: %j", async (location) => {
      const { calls, deps } = await setup([
        { ...entry, id: "s_root" },
        { ...entry, id: "s_folder", folderId: "fld_db" },
      ]);

      await secretsScope("STRIPE_KEY", "client", { ...location, json: true }, deps);

      expect(calls.updateSecret).toEqual([
        { secretId: "s_folder", scope: "client", valueType: "string" },
      ]);
      expect(JSON.parse(stdoutText())).toMatchObject({
        environment: "development",
        folder: "database",
      });
    });

    test("reads the scope in any letter case, as --scope does", async () => {
      const { calls, deps } = await setup([entry]);

      await secretsScope("STRIPE_KEY", "Server", { environment: "development", json: true }, deps);

      expect(calls.updateSecret).toEqual([
        { secretId: "s1", scope: "server", valueType: "string" },
      ]);
      expect(JSON.parse(stdoutText())).toMatchObject({ status: "updated", scope: "server" });
    });

    test("refuses another scope before any request", async () => {
      const { calls, deps, exits } = await setup([entry]);
      const requests: string[] = [];
      deps.hasSession = async () => {
        requests.push("session");
        return true;
      };
      deps.api = () => {
        throw new Error("no request expected");
      };

      await expect(
        secretsScope("STRIPE_KEY", "public", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");

      expect(exits).toEqual([1]);
      expect(requests).toEqual([]);
      expect(JSON.parse(stdoutText())).toEqual({
        error: { code: "invalid_option", message: "Scope must be: client, server, or shared" },
      });
      expect(calls.updateSecret).toEqual([]);
    });

    test("reports a missing secret", async () => {
      const { calls, deps } = await setup([{ ...entry, folderId: "fld_db" }]);
      await expect(
        secretsScope("STRIPE_KEY", "server", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText())).toEqual({
        error: {
          code: "secret_not_found",
          message: 'Secret "STRIPE_KEY" not found in development.',
        },
      });
      expect(calls.updateSecret).toEqual([]);
    });

    test("a viewer is permission_denied with the server's message", async () => {
      const { api, deps, exits } = await setup([entry]);
      const message = "You have read-only access to this project";
      api.updateSecret = async () => {
        throw new ConvexError({ code: "INSUFFICIENT_PERMISSION", message });
      };
      await expect(
        secretsScope("STRIPE_KEY", "server", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toEqual({ error: { code: "permission_denied", message } });
    });

    test("says in text what changed, what did not, and what failed", async () => {
      const { deps } = await setup([{ ...entry, folderId: "fld_db" }]);
      const options = { environment: "development", folder: "database" };

      await secretsScope("STRIPE_KEY", "server", options, deps);
      expect(stderrText()).toContain(
        'Changed the scope of STRIPE_KEY to server in "development/database"\n',
      );

      stderrSpy.mockClear();
      await secretsScope("STRIPE_KEY", "shared", options, deps);
      expect(stderrText()).toContain("STRIPE_KEY already has the scope shared\n");

      stderrSpy.mockClear();
      await expect(secretsScope("OTHER_KEY", "shared", options, deps)).rejects.toThrow("exit 1");
      expect(stderrText()).toContain('Secret "OTHER_KEY" not found in development/database.\n');
      expect(stdoutText()).toBe("");
    });
  });

  describe("secrets get through the audited read", () => {
    const entry = { id: "s1", key: "STRIPE_KEY", value: VALUE, scope: "server" as const };
    const piped = () => createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });

    test("reads a protected environment without --grant", async () => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([entry]), {
        isProtected: true,
      });
      const { deps, unlocked } = createDeps(api, piped());

      await secretsGet("STRIPE_KEY", { environment: "development", json: true }, deps);

      expect(calls.exportSecrets).toHaveLength(1);
      expect(calls.exportSecrets[0]).toEqual({
        projectId: "proj_1",
        reader: "inspect",
        environmentId: "env_dev",
        folderId: undefined,
        keys: ["STRIPE_KEY"],
      });
      expect(calls.exportSecrets[0]).not.toHaveProperty("authorizationId");
      expect(unlocked).toEqual(["enc_project_key"]);
      expect(stdoutText()).toBe(
        JSON.stringify(
          {
            projectId: "proj_1",
            environment: "development",
            folder: null,
            key: "STRIPE_KEY",
            value: VALUE,
            scope: "server",
            valueType: "string",
          },
          null,
          2,
        ),
      );
      expect(stderrText()).toBe("");
    });

    test.each([true, false])("passes --grant on when isProtected is %p", async (isProtected) => {
      const data = await seedEnvironmentData([
        { ...entry, id: "s_root", value: OTHER_VALUE },
        { ...entry, folderId: "fld_db" },
      ]);
      const { api, calls } = createFakeApi(data, { isProtected });
      const terminal = piped();
      const { deps } = createDeps(api, terminal);

      await secretsGet(
        "STRIPE_KEY",
        { environment: "env_dev", folder: "fld_db", grant: "grant_1" },
        deps,
      );

      expect(calls.exportSecrets).toEqual([
        {
          projectId: "proj_1",
          reader: "inspect",
          environmentId: "env_dev",
          folderId: "fld_db",
          keys: ["STRIPE_KEY"],
          authorizationId: "grant_1",
        },
      ]);
      expect(terminal.written).toEqual([VALUE]);
      expect(output()).not.toContain(VALUE);
    });

    test("is not used without a grant in an environment that is not protected", async () => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([entry]));
      const terminal = piped();
      const { deps, unlocked } = createDeps(api, terminal);

      await secretsGet("STRIPE_KEY", { environment: "development" }, deps);

      expect(calls.exportSecrets).toEqual([]);
      expect(unlocked).toEqual(["enc_project_key"]);
      expect(terminal.written).toEqual([VALUE]);
    });

    test.each([undefined, "grant_1"])(
      "--audit uses it in an environment that is not protected, with grant %p",
      async (grant) => {
        const data = await seedEnvironmentData([{ ...entry, folderId: "fld_db" }]);
        const { api, calls } = createFakeApi(data);
        const { deps, unlocked } = createDeps(api, piped());

        await secretsGet(
          "STRIPE_KEY",
          { environment: "development", folder: "database", audit: true, grant, json: true },
          deps,
        );

        expect(calls.exportSecrets).toHaveLength(1);
        expect(calls.exportSecrets[0]).toStrictEqual({
          projectId: "proj_1",
          reader: "inspect",
          environmentId: "env_dev",
          folderId: "fld_db",
          keys: ["STRIPE_KEY"],
          ...(grant ? { authorizationId: grant } : {}),
        });
        expect(unlocked).toEqual(["enc_project_key"]);
        expect(JSON.parse(stdoutText())).toEqual({
          projectId: "proj_1",
          environment: "development",
          folder: "database",
          key: "STRIPE_KEY",
          value: VALUE,
          scope: "server",
          valueType: "string",
        });
      },
    );

    test.each([
      [
        "password_required",
        NO_PASSWORD_MESSAGE,
        new ProjectKeyError(NO_PASSWORD_MESSAGE, "NO_PASSWORD"),
      ],
      ["password_incorrect", "Wrong.", new ProjectKeyError("Wrong.", "DECRYPTION_FAILED")],
      ["no_keys", NO_KEYS_MESSAGE, new Error(NO_KEYS_MESSAGE)],
    ])("%s is found before the read that is counted", async (code, message, failure) => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([entry]), {
        isProtected: true,
      });
      const { deps } = createDeps(api, piped());
      deps.unlockProjectKey = async () => {
        throw failure;
      };

      for (const options of [{}, { grant: "grant_1" }, { audit: true }]) {
        logSpy.mockClear();
        await expect(
          secretsGet("STRIPE_KEY", { environment: "development", json: true, ...options }, deps),
        ).rejects.toThrow("exit 1");
        expect(JSON.parse(stdoutText())).toEqual({ error: { code, message } });
      }
      expect(calls.exportSecrets).toEqual([]);
    });

    test("without a stored password the real unlock stops before the read", async () => {
      const unlockSpy = spyOn(auth, "unlockPrivateKey").mockResolvedValue(null);
      try {
        const { api, calls } = createFakeApi(await seedEnvironmentData([entry]), {
          isProtected: true,
        });
        const { deps } = createDeps(api, piped());
        deps.unlockProjectKey = createSecretsDeps().unlockProjectKey;

        await expect(
          secretsGet("STRIPE_KEY", { environment: "development", json: true }, deps),
        ).rejects.toThrow("exit 1");
        expect(JSON.parse(stdoutText()).error.code).toBe("password_required");
        expect(calls.exportSecrets).toEqual([]);
      } finally {
        unlockSpy.mockRestore();
      }
    });

    test("unlocks the key of the read when it was rotated in between", async () => {
      const { api, calls } = createFakeApi(await seedEnvironmentData([entry]), {
        isProtected: true,
        exportedProjectKey: "rotated_project_key",
      });
      const terminal = piped();
      const { deps, unlocked } = createDeps(api, terminal);

      await secretsGet("STRIPE_KEY", { environment: "development" }, deps);
      expect(unlocked).toEqual(["enc_project_key", "rotated_project_key"]);
      expect(calls.exportSecrets).toHaveLength(1);
      expect(terminal.written).toEqual([VALUE]);
    });

    test("a protected environment without a grant is grant_required", async () => {
      const { api } = createFakeApi(await seedEnvironmentData([entry]), { isProtected: true });
      const message = "This environment is protected. Request access first.";
      api.exportSecrets = async () => {
        throw new ConvexError({ code: "PROTECTED_ENVIRONMENT_ACCESS_REQUIRED", message });
      };
      const { deps, exits } = createDeps(api, piped());

      await expect(
        secretsGet("STRIPE_KEY", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toEqual({ error: { code: "grant_required", message } });
    });

    test("decrypts a value that is bound to its location, and only there", async () => {
      const data = await seedEnvironmentData([{ ...entry, folderId: "fld_db" }]);
      const stored = data.secrets[0]!;
      const location = { key: stored.key, environmentId: "env_dev" };
      stored.encryptedValue = await encryptBoundSecret(projectKey, VALUE, {
        ...location,
        folderId: "fld_db",
      });
      const { api } = createFakeApi(data, { isProtected: true });
      const options = { environment: "development", folder: "database", json: true };

      await secretsGet("STRIPE_KEY", options, createDeps(api, piped()).deps);
      expect(JSON.parse(stdoutText())).toMatchObject({ key: "STRIPE_KEY", value: VALUE });

      // The same ciphertext served from another place does not decrypt.
      stored.encryptedValue = await encryptBoundSecret(projectKey, VALUE, location);
      logSpy.mockClear();
      await expect(
        secretsGet("STRIPE_KEY", options, createDeps(api, piped()).deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText()).error.code).toBe("failed");
      expect(output()).not.toContain(VALUE);
    });

    test("reports a refusal with the server's message", async () => {
      const { api } = createFakeApi(await seedEnvironmentData([entry]), { isProtected: true });
      const message = "This access grant has expired";
      api.exportSecrets = async () => {
        throw new ConvexError(JSON.stringify({ code: "FORBIDDEN", message }));
      };
      const { deps, exits } = createDeps(api, piped());

      await expect(
        secretsGet(
          "STRIPE_KEY",
          { environment: "development", grant: "grant_1", json: true },
          deps,
        ),
      ).rejects.toThrow("exit 1");

      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toEqual({ error: { code: "failed", message } });
    });

    test.each(["another row", "no row"])(
      "is secret_not_found when the read returns %s",
      async (answer) => {
        const { api } = createFakeApi(await seedEnvironmentData([entry]), { isProtected: true });
        const read = api.exportSecrets.bind(api);
        api.exportSecrets = async (args) => {
          if (answer === "no row") throw new apiModule.MissingSelectedSecretsError(["STRIPE_KEY"]);
          const result = await read(args);
          return { ...result, secrets: result.secrets.map((row) => ({ ...row, id: "s_other" })) };
        };
        const { deps } = createDeps(api, piped());

        await expect(
          secretsGet("STRIPE_KEY", { environment: "development", json: true }, deps),
        ).rejects.toThrow("exit 1");
        expect(JSON.parse(stdoutText())).toEqual({
          error: {
            code: "secret_not_found",
            message: 'Secret "STRIPE_KEY" not found in development.',
          },
        });
      },
    );
  });

  describe("secrets get", () => {
    test("decrypts locally and writes the raw value when stdout is not a terminal", async () => {
      const data = await seedEnvironmentData([
        { id: "s1", key: "STRIPE_KEY", value: VALUE, scope: "server" },
      ]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      const { deps, exits } = createDeps(api, terminal);

      await secretsGet("STRIPE_KEY", { environment: "development" }, deps);

      expect(exits).toEqual([]);
      expect(terminal.prompts).toEqual([]);
      expect(terminal.written).toEqual([VALUE]);
      expect(stdoutText()).toBe("");
      // stderr holds the progress of the spinner and nothing else.
      expect(stderrText()).toBe("- Checking authentication...\n- Decrypting...\n");
    });

    test("asks before printing to a terminal and prints nothing when declined", async () => {
      const data = await seedEnvironmentData([
        { id: "s1", key: "STRIPE_KEY", value: VALUE, scope: "server" },
      ]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({
        stdinIsTTY: true,
        stdoutIsTTY: true,
        answers: [false],
      });
      let setup = createDeps(api, terminal);

      await secretsGet("STRIPE_KEY", { environment: "development" }, setup.deps);

      expect(setup.exits).toEqual([]);
      expect(terminal.prompts).toEqual([
        "Print the value of STRIPE_KEY in development to this terminal?",
      ]);
      expect(terminal.written).toEqual([]);
      expect(stderrText()).toContain("Cancelled");

      const accepted = createTerminal({
        stdinIsTTY: true,
        stdoutIsTTY: true,
        answers: [true],
      });
      setup = createDeps(api, accepted);
      await secretsGet("STRIPE_KEY", { environment: "development" }, setup.deps);
      expect(accepted.written).toEqual([VALUE]);
    });

    test("skips the terminal confirmation with --yes", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: true, stdoutIsTTY: true });
      const { deps } = createDeps(api, terminal);

      await secretsGet("STRIPE_KEY", { environment: "development", yes: true }, deps);

      expect(terminal.prompts).toEqual([]);
      expect(terminal.written).toEqual([VALUE]);
    });

    test("requires --yes when stdout is a terminal but stdin is not", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: true });

      let setup = createDeps(api, terminal);
      await expect(
        secretsGet("STRIPE_KEY", { environment: "development" }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(setup.exits).toEqual([1]);
      expect(output()).toContain("--yes");
      expect(terminal.written).toEqual([]);

      setup = createDeps(api, terminal);
      await secretsGet("STRIPE_KEY", { environment: "development", yes: true }, setup.deps);
      expect(terminal.written).toEqual([VALUE]);
    });

    test("prints JSON with metadata and the decrypted value", async () => {
      const data = await seedEnvironmentData([
        {
          id: "s2",
          key: "DATABASE_URL",
          value: VALUE,
          folderId: "fld_db",
          scope: "server",
        },
      ]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      const { deps, exits } = createDeps(api, terminal);

      await secretsGet(
        "DATABASE_URL",
        { environment: "development", folder: "Database", json: true },
        deps,
      );

      expect(exits).toEqual([]);
      expect(terminal.written).toEqual([]);
      expect(JSON.parse(stdoutText())).toEqual({
        projectId: "proj_1",
        environment: "development",
        folder: "database",
        key: "DATABASE_URL",
        value: VALUE,
        scope: "server",
        valueType: "string",
      });
    });

    test("applies --scope as a filter and prints JSON errors", async () => {
      const data = await seedEnvironmentData([
        { id: "s1", key: "STRIPE_KEY", value: VALUE, scope: "server" },
      ]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      const { deps, exits } = createDeps(api, terminal);

      await expect(
        secretsGet("STRIPE_KEY", { environment: "development", scope: "client", json: true }, deps),
      ).rejects.toThrow("exit 1");

      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toEqual({
        error: {
          code: "secret_not_found",
          message: 'Secret "STRIPE_KEY" not found in development with scope client.',
        },
      });
      expect(terminal.written).toEqual([]);
    });

    test("does not repeat what was typed for the key when it cannot be a key", async () => {
      const { api } = createFakeApi(await seedEnvironmentData([]));
      const typed = `STRIPE_KEY=${VALUE}`;
      const { deps } = createDeps(api, createTerminal({ stdinIsTTY: false, stdoutIsTTY: false }));
      const options = { environment: "development", yes: true };
      for (const json of [true, false]) {
        await expect(secretsGet(typed, { ...options, json }, deps)).rejects.toThrow("exit 1");
        await expect(secretsDelete(typed, { ...options, json }, deps)).rejects.toThrow("exit 1");
        await expect(secretsScope(typed, "client", { ...options, json }, deps)).rejects.toThrow(
          "exit 1",
        );
        await expect(secretsSet(typed, { ...options, json }, deps)).rejects.toThrow("exit 1");
      }
      expect(output()).toContain("Secret not found in development.");
      expect(output()).not.toContain(VALUE);
    });

    test("uses the share key for a shared project", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api } = createFakeApi(data, {
        project: { ownerId: "owner_1" },
        user: { id: "user_2" },
        share: { encryptedProjectKey: "share_project_key" },
      });
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      const { deps, unlocked } = createDeps(api, terminal);

      await secretsGet("STRIPE_KEY", { environment: "development" }, deps);

      expect(unlocked).toEqual(["share_project_key"]);
      expect(terminal.written).toEqual([VALUE]);
    });

    test("reports a missing session as a JSON error", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      const { deps, exits } = createDeps(api, terminal);
      deps.hasSession = async () => false;

      await expect(
        secretsGet("STRIPE_KEY", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");

      expect(exits).toEqual([1]);
      expect(JSON.parse(stdoutText())).toMatchObject({
        error: { code: "not_logged_in" },
      });
      expect(terminal.written).toEqual([]);
    });

    test.each([
      ["no_keys", NO_KEYS_MESSAGE, new Error(NO_KEYS_MESSAGE)],
      [
        "password_required",
        NO_PASSWORD_MESSAGE,
        new ProjectKeyError(NO_PASSWORD_MESSAGE, "NO_PASSWORD"),
      ],
      ["password_incorrect", "Wrong.", new ProjectKeyError("Wrong.", "DECRYPTION_FAILED")],
      ["network", "Couldn't reach Relic (network error).", new AuthNetworkError()],
    ])("reports %s as a JSON error", async (code, message, failure) => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false, stdoutIsTTY: false });
      const { deps } = createDeps(api, terminal);
      deps.unlockProjectKey = async () => {
        throw failure;
      };

      await expect(
        secretsGet("STRIPE_KEY", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");

      expect(JSON.parse(stdoutText())).toEqual({ error: { code, message } });
    });
  });

  describe("secrets delete", () => {
    test("confirms and deletes the secret by id", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: true, answers: [true] });
      const { deps, exits } = createDeps(api, terminal);

      await secretsDelete("STRIPE_KEY", { environment: "development" }, deps);

      expect(exits).toEqual([]);
      expect(stderrText()).toContain('Deleted STRIPE_KEY from "development"');
      expect(terminal.prompts).toEqual([
        "Delete STRIPE_KEY from development? You can restore it from history.",
      ]);
      expect(calls.deleteSecret).toEqual(["s1"]);
      expect(output()).not.toContain(VALUE);
    });

    test("does not delete when confirmation is declined", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: true, answers: [false] });
      const { deps, exits } = createDeps(api, terminal);

      await secretsDelete("STRIPE_KEY", { environment: "development" }, deps);

      expect(exits).toEqual([]);
      expect(calls.deleteSecret).toEqual([]);
      expect(stderrText()).toContain("Cancelled");
    });

    test("requires --yes in non-interactive shells", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false });

      let setup = createDeps(api, terminal);
      await expect(
        secretsDelete("STRIPE_KEY", { environment: "development" }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(setup.exits).toEqual([1]);
      expect(output()).toContain("--yes");
      expect(calls.deleteSecret).toEqual([]);

      setup = createDeps(api, terminal);
      await secretsDelete("STRIPE_KEY", { environment: "development", yes: true }, setup.deps);
      expect(calls.deleteSecret).toEqual(["s1"]);
    });

    test("--json needs --yes and prints what was deleted", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api, calls } = createFakeApi(data);
      const { deps } = createDeps(api, createTerminal({ stdinIsTTY: true }));

      await expect(
        secretsDelete("STRIPE_KEY", { environment: "development", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(stdoutText()).error.code).toBe("invalid_option");
      expect(calls.deleteSecret).toEqual([]);

      logSpy.mockClear();
      await secretsDelete(
        "STRIPE_KEY",
        { environment: "development", json: true, yes: true },
        deps,
      );
      expect(JSON.parse(stdoutText())).toMatchObject({ status: "deleted", key: "STRIPE_KEY" });
      expect(calls.deleteSecret).toEqual(["s1"]);
    });

    test("targets a folder and applies the scope filter", async () => {
      const data = await seedEnvironmentData([
        { id: "s_root", key: "DATABASE_URL", value: OTHER_VALUE },
        {
          id: "s_folder",
          key: "DATABASE_URL",
          value: VALUE,
          folderId: "fld_db",
          scope: "server",
        },
      ]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false });

      let setup = createDeps(api, terminal);
      await secretsDelete(
        "DATABASE_URL",
        { environment: "development", folder: "database", scope: "server", yes: true },
        setup.deps,
      );
      expect(calls.deleteSecret).toEqual(["s_folder"]);

      setup = createDeps(api, terminal);
      await expect(
        secretsDelete(
          "DATABASE_URL",
          { environment: "development", folder: "database", scope: "client", yes: true },
          setup.deps,
        ),
      ).rejects.toThrow("exit 1");
      expect(output()).toContain("with scope client");
      expect(calls.deleteSecret).toEqual(["s_folder"]);
    });

    test("reports missing folders and environments without deleting", async () => {
      const data = await seedEnvironmentData([{ id: "s1", key: "STRIPE_KEY", value: VALUE }]);
      const { api, calls } = createFakeApi(data);
      const terminal = createTerminal({ stdinIsTTY: false });

      let setup = createDeps(api, terminal);
      await expect(
        secretsDelete(
          "STRIPE_KEY",
          { environment: "development", folder: "cache", yes: true },
          setup.deps,
        ),
      ).rejects.toThrow("exit 1");
      expect(output()).toContain('Folder "cache" not found');

      setup = createDeps(api, terminal);
      await expect(
        secretsDelete("STRIPE_KEY", { environment: "staging", yes: true }, setup.deps),
      ).rejects.toThrow("exit 1");
      expect(output()).toContain('Environment "staging" not found');
      expect(calls.deleteSecret).toEqual([]);
    });
  });
});

describe("registerSecretsCommands", () => {
  test("registers set, get, delete, and scope without value flags", () => {
    const program = new Command();
    registerSecretsCommands(program);
    const secretsCmd = program.commands.find((command) => command.name() === "secrets")!;

    expect(secretsCmd.commands.map((command) => command.name())).toEqual([
      "set",
      "get",
      "delete",
      "scope",
    ]);
    expect(secretsCmd.options.map((option) => option.long)).toEqual(
      expect.arrayContaining([
        "--environment",
        "--profile",
        "--folder",
        "--scope",
        "--project",
        "--json",
      ]),
    );

    const set = secretsCmd.commands.find((command) => command.name() === "set")!;
    expect(set.registeredArguments.map((argument) => argument.name())).toEqual(["key"]);
    expect(set.options.filter((option) => option.mandatory).map((option) => option.long)).toEqual([
      "--environment",
    ]);
    const flags = secretsCmd.commands.flatMap((command) =>
      command.options.map((option) => option.long),
    );
    for (const forbidden of ["--value", "--secret", "--plaintext"]) {
      expect(flags).not.toContain(forbidden);
    }
  });

  test("rejects a secret value passed as an argument to set", async () => {
    const program = new Command()
      .enablePositionalOptions()
      .exitOverride()
      .configureOutput({ writeErr: () => {}, writeOut: () => {} });
    registerSecretsCommands(program);
    const set = program.commands[0]!.commands.find((command) => command.name() === "set")!;
    set.action(() => {});

    await expect(
      program.parseAsync(["secrets", "set", "NEW_KEY", VALUE, "-e", "development"], {
        from: "user",
      }),
    ).rejects.toThrow("too many arguments");
  });

  test("parses subcommand flags and keeps the listing flags", async () => {
    const program = new Command().enablePositionalOptions().exitOverride();
    registerSecretsCommands(program);
    const secretsCmd = program.commands[0]!;
    const calls: unknown[] = [];

    for (const name of ["set", "get", "delete"]) {
      const subcommand = secretsCmd.commands.find((command) => command.name() === name)!;
      subcommand.action((key: string, options: unknown) => {
        calls.push([name, key, options]);
      });
    }
    secretsCmd.action((options: unknown) => {
      calls.push(["list", options]);
    });

    await program.parseAsync(
      [
        "secrets",
        "set",
        "NEW_KEY",
        "-e",
        "development",
        "-f",
        "database",
        "-p",
        "proj_1",
        "--scope",
        "server",
        "--json",
      ],
      { from: "user" },
    );
    await program.parseAsync(["secrets", "get", "NEW_KEY", "-e", "development", "--json", "-y"], {
      from: "user",
    });
    await program.parseAsync(["secrets", "delete", "NEW_KEY", "-e", "development", "--yes"], {
      from: "user",
    });
    await program.parseAsync(["secrets", "-e", "development", "--json"], { from: "user" });

    expect(calls).toEqual([
      [
        "set",
        "NEW_KEY",
        {
          environment: "development",
          folder: "database",
          project: "proj_1",
          scope: "server",
          json: true,
        },
      ],
      ["get", "NEW_KEY", { environment: "development", json: true, yes: true }],
      ["delete", "NEW_KEY", { environment: "development", yes: true }],
      ["list", { environment: "development", json: true }],
    ]);
  });
});

describe("toSecretsFailure", () => {
  test("a failed token refresh says that the server was not reached, not to log in", () => {
    expect(toSecretsFailure(new AuthNetworkError())).toEqual({
      code: "failed",
      message: "Couldn't reach Relic (network error).",
    });
  });

  test("maps backend errors to JSON error codes", () => {
    expect(
      toSecretsFailure(
        new ConvexError(JSON.stringify({ code: "ENVIRONMENT_NOT_FOUND", message: "missing env" })),
      ),
    ).toEqual({ code: "environment_not_found", message: "missing env" });
    expect(
      toSecretsFailure(
        new ConvexError(JSON.stringify({ code: "FOLDER_NOT_FOUND", message: "missing folder" })),
      ),
    ).toEqual({ code: "folder_not_found", message: "missing folder" });
    expect(
      toSecretsFailure(
        new ConvexError(JSON.stringify({ code: "SECRET_NOT_FOUND", message: "missing secret" })),
      ),
    ).toEqual({ code: "secret_not_found", message: "missing secret" });
    expect(
      toSecretsFailure(new ConvexError(JSON.stringify({ code: "UNAUTHORIZED", message: "nope" }))),
    ).toMatchObject({ code: "not_logged_in" });
  });
});

describe("through the real parser", () => {
  async function runCli(args: string[], stdin: string) {
    const home = await mkdtemp(join(tmpdir(), "relic-secrets-cmd-"));
    try {
      const child = Bun.spawnSync(
        [process.execPath, "--no-env-file", join(import.meta.dir, "..", "index.ts"), ...args],
        {
          cwd: home,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            APPDATA: home,
            USERPROFILE: home,
            RELIC_TELEMETRY: "false",
          },
          stdin: Buffer.from(stdin),
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      return { exitCode: child.exitCode, json: JSON.parse(child.stdout.toString()) };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each([
    ["secrets get KEY -e dev --project p --grant g --json", "not_logged_in"],
    ["secrets set KEY -e dev --project p --create-only --type number --json", "not_logged_in"],
    ["secrets set KEY -e dev --project p --type nope --json", "invalid_option"],
    ["secrets get KEY -e dev --project p --audit --json", "not_logged_in"],
    ["secrets scope KEY server -e dev --project p --json", "not_logged_in"],
    ["secrets scope KEY public -e dev --project p --json", "invalid_option"],
  ])(
    "relic %s fails with %s",
    async (line, code) => {
      const { exitCode, json } = await runCli(line.split(" "), "42");
      expect(exitCode).toBe(1);
      expect(json).toEqual({ error: { code, message: expect.any(String) } });
    },
    30_000,
  );
});
