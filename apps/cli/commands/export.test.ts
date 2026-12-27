import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDotenv, validateBulkImportJson } from "@repo/bulk-import";
import { generateAESKey } from "@repo/crypto";
import { ConvexError } from "convex/values";
import type { Environment, FullUser, ProtectedApi } from "../lib/api";
import { NO_PASSWORD_MESSAGE } from "../lib/cli";
import { encryptSecretValue, ProjectKeyError } from "../lib/crypto";
import {
  createExportDeps,
  type ExportDeps,
  type ExportedSecret,
  exportCommand,
  formatDotenv,
} from "./export";

const ROOT_VALUE = "synthetic-root-value-123";
const FOLDER_VALUE = "synthetic-folder-value-456";
const projectKey = await generateAESKey();

const folders = [{ id: "fld_db", name: "database", environmentId: "env_dev" }];
const stored = [
  { key: "STRIPE_KEY", value: ROOT_VALUE, folderId: undefined, scope: "server" as const },
  { key: "DATABASE_URL", value: FOLDER_VALUE, folderId: "fld_db", scope: "shared" as const },
];

type ExportArgs = Parameters<ProtectedApi["exportSecrets"]>[0];

function setup(
  options: {
    environment?: Partial<Environment>;
    secrets?: typeof stored;
    stdoutIsTTY?: boolean;
    stdinIsTTY?: boolean;
    answer?: boolean;
  } = {},
) {
  const requests: ExportArgs[] = [];
  const prompts: string[] = [];
  const exits: number[] = [];
  const secrets = options.secrets ?? stored;
  const api = {
    getProjectEnvironments: async () => [
      { id: "env_dev", name: "development", projectId: "proj_1", ...options.environment },
    ],
    getEnvironmentData: async () => ({ folders, secrets: [] }),
    getFullUser: async () => ({ id: "user_1" }) as FullUser,
    exportSecrets: async (args: ExportArgs) => {
      requests.push(args);
      const matching = secrets.filter(
        (secret) =>
          secret.folderId === args.folderId && (!args.scope || secret.scope === args.scope),
      );
      return {
        secrets: await Promise.all(
          matching.map(async (secret) => ({
            id: secret.key,
            key: secret.key,
            encryptedValue: await encryptSecretValue(projectKey, secret.value),
            scope: secret.scope,
            valueType: "string" as const,
          })),
        ),
        count: matching.length,
        encryptedProjectKey: "enc_project_key",
        environmentId: "env_dev",
        folderId: args.folderId ?? null,
      };
    },
  } as unknown as ProtectedApi;
  const deps: ExportDeps = {
    ...createExportDeps(),
    api: () => api,
    hasSession: async () => true,
    resolveProjectId: async () => "proj_1",
    unlockProjectKey: async () => projectKey,
    terminal: {
      stdinIsTTY: options.stdinIsTTY ?? false,
      stdoutIsTTY: options.stdoutIsTTY ?? false,
      readStdin: async () => "",
      promptSecret: async () => undefined,
      confirm: async (message) => {
        prompts.push(message);
        return options.answer ?? false;
      },
      writeValue: () => {},
    },
    exit: async (code) => {
      exits.push(code);
      throw new Error(`exit ${code}`);
    },
  };
  return { deps, requests, prompts, exits };
}

describe("formatDotenv", () => {
  test("round-trips awkward values through the import parser", () => {
    const values = [
      "plain",
      "==",
      "-----BEGIN X-----",
      "two\nlines",
      "windows\r\nlines",
      'say "hi"',
      "C:\\new\\table",
      "# not a comment",
      "a=b $HOME `x` 'y'",
      "\ttabbed ",
      "${{ shared.OTHER_KEY }}",
    ];
    const secrets = values.map((value, index): ExportedSecret => ({
      key: `KEY_${index}`,
      value,
      type: "string",
      scope: "shared",
      folder: index > 6 ? "database" : null,
    }));

    const parsed = parseDotenv(formatDotenv(secrets));

    expect(parsed.invalidLines).toEqual([]);
    expect(parsed.secrets.map(({ key, value }) => ({ key, value }))).toEqual(
      secrets.map(({ key, value }) => ({ key, value })),
    );
  });

  test("a folder name cannot start a new line", () => {
    const text = formatDotenv([
      { key: "A", value: "1", type: "string", scope: "shared", folder: "x\nINJECTED=1" },
    ]);
    expect(parseDotenv(text).secrets.map((secret) => secret.key)).toEqual(["A"]);
  });
});

describe("relic export", () => {
  let logSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;
  let stdoutSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "relic-export-"));
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
    stdoutSpy = spyOn(process.stdout, "write").mockImplementation((() => true) as never);
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
  });

  afterEach(async () => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
    await rm(directory, { recursive: true, force: true });
  });

  const text = (...spies: Array<ReturnType<typeof spyOn>>) =>
    spies.flatMap((spy) => spy.mock.calls.map((call: unknown[]) => call.join(" "))).join("\n");

  test("writes the environment and every folder to stdout", async () => {
    const { deps, requests } = setup();
    await exportCommand({ environment: "Development" }, deps);

    expect(requests.map((request) => request.folderId)).toEqual([undefined, "fld_db"]);
    expect(text(stdoutSpy)).toBe(
      `STRIPE_KEY="${ROOT_VALUE}"\n\n# Folder: database\nDATABASE_URL="${FOLDER_VALUE}"\n`,
    );
    expect(text(errorSpy, stderrSpy)).not.toContain("synthetic-");
  });

  test("exports one folder and filters by scope", async () => {
    const { deps, requests } = setup();
    await exportCommand({ environment: "development", folder: "DATABASE", scope: "shared" }, deps);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ folderId: "fld_db", scope: "shared" });
  });

  test("prints JSON that import accepts", async () => {
    const { deps } = setup();
    await exportCommand({ environment: "development", json: true }, deps);
    const output = JSON.parse(text(logSpy));
    expect(output).toEqual([
      { key: "STRIPE_KEY", value: ROOT_VALUE, type: "string", scope: "server", folder: null },
      {
        key: "DATABASE_URL",
        value: FOLDER_VALUE,
        type: "string",
        scope: "shared",
        folder: "database",
      },
    ]);
    expect(validateBulkImportJson(output).errors).toEqual([]);
  });

  test("asks before printing to a terminal and fetches nothing when declined", async () => {
    const { deps, requests, prompts } = setup({ stdoutIsTTY: true, stdinIsTTY: true });
    await exportCommand({ environment: "development" }, deps);
    expect(prompts).toEqual(["Print every secret value in development to this terminal?"]);
    expect(requests).toEqual([]);
  });

  test("replaces a file only after confirmation and makes it private", async () => {
    const path = join(directory, "backup.env");
    await writeFile(path, "old", { mode: 0o644 });

    const refused = setup();
    await expect(
      exportCommand({ environment: "development", output: path }, refused.deps),
    ).rejects.toThrow("exit 1");
    expect(refused.requests).toEqual([]);
    expect(await readFile(path, "utf8")).toBe("old");

    const { deps } = setup();
    await exportCommand({ environment: "development", output: path, yes: true }, deps);
    expect(parseDotenv(await readFile(path, "utf8")).secrets).toHaveLength(2);
    expect(text(stderrSpy)).toContain(`Exported 2 secrets from "development" to "${path}"`);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(["backup.env"]);
    expect(text(stdoutSpy, logSpy, errorSpy, stderrSpy)).not.toContain("synthetic-");
  });

  test("exports one location of a protected environment and says folders were left out", async () => {
    const { deps, requests } = setup({ environment: { isProtected: true } });
    await exportCommand({ environment: "development", grant: "grant_1" }, deps);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ authorizationId: "grant_1" });
    expect(text(stderrSpy)).toContain("Folders were not exported");
  });

  test("warns about keys that repeat across folders", async () => {
    const { deps } = setup({
      secrets: stored.map((secret) => ({ ...secret, key: "SAME_KEY" })),
    });
    await exportCommand({ environment: "development" }, deps);
    expect(text(stderrSpy)).toContain("more than once");
    expect(text(stderrSpy)).toContain("SAME_KEY");
  });

  test("takes the ID of the environment and the folder and prints their names", async () => {
    const { deps, requests } = setup();
    await exportCommand({ environment: "env_dev", folder: "fld_db", json: true }, deps);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ environmentId: "env_dev", folderId: "fld_db" });
    expect(JSON.parse(text(logSpy))).toMatchObject([{ key: "DATABASE_URL", folder: "database" }]);

    const path = join(directory, "folder.env");
    await exportCommand({ environment: "env_dev", folder: "fld_db", output: path }, deps);
    expect(text(stderrSpy)).toContain('Exported 1 secret from "development/database"');
  });

  test("reports a folder ID that matches nothing as JSON", async () => {
    const { deps } = setup();
    await expect(
      exportCommand({ environment: "env_dev", folder: "fld_x", json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(text(logSpy)).error).toEqual({
      code: "folder_not_found",
      message: 'Folder "fld_x" not found. Available: database',
    });
  });

  test("reports an unknown environment as JSON", async () => {
    const { deps, exits } = setup();
    await expect(exportCommand({ environment: "nope", json: true }, deps)).rejects.toThrow(
      "exit 1",
    );
    expect(exits).toEqual([1]);
    expect(JSON.parse(text(logSpy)).error.code).toBe("environment_not_found");
  });

  test("reports a missing password as JSON", async () => {
    const { deps } = setup();
    deps.unlockProjectKey = async () => {
      throw new ProjectKeyError(NO_PASSWORD_MESSAGE, "NO_PASSWORD");
    };
    await expect(exportCommand({ environment: "development", json: true }, deps)).rejects.toThrow(
      "exit 1",
    );
    expect(JSON.parse(text(logSpy)).error).toEqual({
      code: "password_required",
      message: NO_PASSWORD_MESSAGE,
    });
  });

  test("reports what the server refused as JSON, with its message", async () => {
    const refusals = [
      [
        "RATE_LIMIT_EXCEEDED",
        {
          code: "rate_limited",
          message: "Too many requests. Please wait 7 seconds.",
          retryAfterSeconds: 7,
        },
      ],
      [
        "PROTECTED_ENVIRONMENT_ACCESS_REQUIRED",
        { code: "grant_required", message: "Development is protected. Request access first." },
      ],
      ["INSUFFICIENT_PERMISSION", { code: "permission_denied", message: "Not allowed." }],
      ["PROJECT_INACCESSIBLE", { code: "project_inaccessible", message: "Project is archived." }],
      ["PRO_PLAN_REQUIRED", { code: "plan_required", message: "Pro is required." }],
    ] as const;
    for (const [code, error] of refusals) {
      logSpy.mockClear();
      const { deps } = setup();
      deps.api().exportSecrets = async () => {
        throw new ConvexError({ ...error, code });
      };
      await expect(exportCommand({ environment: "development", json: true }, deps)).rejects.toThrow(
        "exit 1",
      );
      expect(JSON.parse(text(logSpy))).toEqual({ error });
    }
  });
});
