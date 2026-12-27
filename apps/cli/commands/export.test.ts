import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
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

describe("writePrivate", () => {
  const { writePrivate } = createExportDeps().files;
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "relic-export-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const mode = async (path: string) => (await lstat(path)).mode & 0o777;

  test("creates a private file", async () => {
    const path = join(directory, "new.env");
    await writePrivate(path, "A=1\n");
    expect(await readFile(path, "utf8")).toBe("A=1\n");
    expect(await mode(path)).toBe(0o600);
  });

  test("makes the file private when it replaces one that everyone could write", async () => {
    const path = join(directory, "open.env");
    await writeFile(path, "a longer old content");
    await chmod(path, 0o666);
    await writePrivate(path, "A=1\n");
    expect(await readFile(path, "utf8")).toBe("A=1\n");
    expect(await mode(path)).toBe(0o600);
  });

  test("replaces a link and leaves the file it pointed to alone", async () => {
    const linked = join(directory, "linked.txt");
    const path = join(directory, "link.env");
    await writeFile(linked, "untouched");
    await chmod(linked, 0o644);
    await symlink(linked, path);
    await writePrivate(path, "A=1\n");
    expect((await lstat(path)).isFile()).toBe(true);
    expect(await mode(path)).toBe(0o600);
    expect(await readFile(path, "utf8")).toBe("A=1\n");
    expect(await readFile(linked, "utf8")).toBe("untouched");
    expect(await mode(linked)).toBe(0o644);
  });

  test("fails on a directory and keeps it, empty or not", async () => {
    const empty = join(directory, "empty");
    const full = join(directory, "full");
    await mkdir(empty);
    await mkdir(full);
    await writeFile(join(full, "kept"), "kept");
    await expect(writePrivate(empty, "A=1\n")).rejects.toThrow();
    await expect(writePrivate(full, "A=1\n")).rejects.toThrow();
    expect((await readdir(directory)).sort()).toEqual(["empty", "full"]);
    expect(await readdir(empty)).toEqual([]);
    expect(await readFile(join(full, "kept"), "utf8")).toBe("kept");
  });

  test("removes the partial file when the write fails", async () => {
    const path = join(directory, "partial.env");
    let existed = false;
    // `writeFile` also takes chunks, which is a way to fail after the file was created.
    const chunks = (async function* () {
      yield "A=1\n";
      existed = (await lstat(path)).isFile();
      throw new Error("disk failure");
    })();
    await expect(writePrivate(path, chunks as unknown as string)).rejects.toThrow("disk failure");
    expect(existed).toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });

  test("leaves nothing when the folder does not exist", async () => {
    await expect(writePrivate(join(directory, "missing", "a.env"), "A=1\n")).rejects.toThrow(
      "ENOENT",
    );
    expect(await readdir(directory)).toEqual([]);
  });

  test("writes into the named file and never into another one", async () => {
    const path = join(directory, "target.env");
    await writeFile(join(directory, "neighbor"), "kept");
    for (const replaces of [false, true]) {
      let during: string[] = [];
      let inode = 0;
      // Content that comes in chunks lets the test look at the folder in the middle of the write.
      const chunks = (async function* () {
        yield "A=1\n";
        during = (await readdir(directory)).sort();
        inode = (await lstat(path)).ino;
        yield `REPLACES=${replaces}\n`;
      })();
      await writePrivate(path, chunks as unknown as string);

      expect(during).toEqual(["neighbor", "target.env"]);
      // A file that was renamed or copied into place would be another one.
      expect((await lstat(path)).ino).toBe(inode);
      expect(await readFile(path, "utf8")).toBe(`A=1\nREPLACES=${replaces}\n`);
      expect((await readdir(directory)).sort()).toEqual(["neighbor", "target.env"]);
    }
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

  test("--format picks the file format without --json", async () => {
    const legacy = join(directory, "legacy.json");
    const chosen = join(directory, "chosen.json");
    const dotenv = join(directory, "chosen.env");
    await exportCommand({ environment: "development", output: legacy, json: true }, setup().deps);
    stderrSpy.mockClear();
    await exportCommand(
      { environment: "development", output: chosen, format: "JSON" },
      setup().deps,
    );
    expect(await readFile(chosen, "utf8")).toBe(await readFile(legacy, "utf8"));
    expect(text(stderrSpy)).toContain(`Exported 2 secrets from "development" to "${chosen}"`);
    expect(text(logSpy, stdoutSpy)).toBe("");

    await exportCommand(
      { environment: "development", output: dotenv, format: "env" },
      setup().deps,
    );
    expect(parseDotenv(await readFile(dotenv, "utf8")).secrets).toHaveLength(2);

    await exportCommand({ environment: "development", format: "json" }, setup().deps);
    expect(`${text(logSpy)}\n`).toBe(await readFile(legacy, "utf8"));
  });

  test("--format json without --json fails with text on stderr", async () => {
    const { deps } = setup();
    await expect(exportCommand({ environment: "nope", format: "json" }, deps)).rejects.toThrow(
      "exit 1",
    );
    expect(text(stderrSpy)).toContain('Environment "nope" not found. Available: development');
    expect(text(logSpy, stdoutSpy)).toBe("");
  });

  test("refuses an unknown --format before it asks the server", async () => {
    for (const json of [false, true]) {
      logSpy.mockClear();
      stderrSpy.mockClear();
      const { deps } = setup();
      let calls = 0;
      deps.hasSession = async () => {
        calls += 1;
        return true;
      };
      deps.api = () => {
        throw new Error("no request expected");
      };
      await expect(
        exportCommand({ environment: "development", format: "yaml", json }, deps),
      ).rejects.toThrow("exit 1");
      expect(calls).toBe(0);
      const message = "--format must be: env or json";
      if (json) {
        expect(JSON.parse(text(logSpy))).toEqual({ error: { code: "invalid_option", message } });
        expect(text(stderrSpy)).toBe("");
      } else {
        expect(text(stderrSpy)).toContain(message);
        expect(text(logSpy)).toBe("");
      }
    }
  });

  describe("with --format and --json", () => {
    const silent = () => {
      expect(text(stderrSpy, errorSpy, stdoutSpy)).toBe("");
      expect(text(logSpy)).not.toContain("synthetic-");
    };

    test("prints what was written, in both formats", async () => {
      for (const format of ["env", "json"] as const) {
        logSpy.mockClear();
        const path = join(directory, `result.${format}`);
        const { deps } = setup();
        await exportCommand(
          { environment: "DEVELOPMENT", output: path, format: format.toUpperCase(), json: true },
          deps,
        );
        expect(text(logSpy)).toBe(
          JSON.stringify(
            {
              status: "exported",
              projectId: "proj_1",
              environment: "development",
              folder: null,
              format,
              output: path,
              count: 2,
              warnings: [],
            },
            null,
            2,
          ),
        );
        silent();
        const content = await readFile(path, "utf8");
        const written = format === "env" ? parseDotenv(content).secrets : JSON.parse(content);
        expect(written.map((secret: { value: string }) => secret.value)).toEqual([
          ROOT_VALUE,
          FOLDER_VALUE,
        ]);
      }
    });

    test("prints the stored folder name and an absolute path", async () => {
      const path = join(directory, "folder.env");
      await exportCommand(
        {
          environment: "env_dev",
          folder: "DATABASE",
          output: relative(process.cwd(), path),
          format: "env",
          json: true,
        },
        setup().deps,
      );
      expect(JSON.parse(text(logSpy))).toEqual({
        status: "exported",
        projectId: "proj_1",
        environment: "development",
        folder: "database",
        format: "env",
        output: path,
        count: 1,
        warnings: [],
      });
      silent();
    });

    test("puts the warnings into the document", async () => {
      const secrets = [
        { key: "SAME_KEY", value: ROOT_VALUE, folderId: undefined, scope: "server" as const },
        { key: "SAME_KEY", value: FOLDER_VALUE, folderId: undefined, scope: "shared" as const },
      ] as unknown as typeof stored;
      const left =
        "Folders were not exported. In a protected environment, export each folder with --folder.";
      const repeated =
        "These keys appear more than once, and most tools keep only the last: SAME_KEY. Use --folder or --format json to keep them apart.";
      for (const [format, warnings] of [
        ["env", [left, repeated]],
        ["json", [left]],
      ] as const) {
        logSpy.mockClear();
        const { deps } = setup({ environment: { isProtected: true }, secrets });
        const output = join(directory, `warnings.${format}`);
        await exportCommand({ environment: "development", output, format, json: true }, deps);
        expect(JSON.parse(text(logSpy))).toMatchObject({ count: 2, warnings: [...warnings] });
        silent();
      }
    });

    test("needs --output", async () => {
      const { deps, requests } = setup();
      await expect(
        exportCommand({ environment: "development", format: "env", json: true }, deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(text(logSpy))).toEqual({
        error: {
          code: "invalid_option",
          message: "With --format, --json prints the result and needs --output <file>.",
        },
      });
      expect(requests).toEqual([]);
      silent();
    });

    test("never asks before it replaces a file", async () => {
      const path = join(directory, "existing.env");
      await writeFile(path, "old");
      for (const stdinIsTTY of [true, false]) {
        logSpy.mockClear();
        const { deps, prompts, requests } = setup({ stdinIsTTY, stdoutIsTTY: true, answer: true });
        await expect(
          exportCommand(
            { environment: "development", output: path, format: "env", json: true },
            deps,
          ),
        ).rejects.toThrow("exit 1");
        expect(JSON.parse(text(logSpy))).toEqual({
          error: {
            code: "invalid_option",
            message: "Confirmation required. Re-run with --yes in non-interactive shells.",
          },
        });
        expect(prompts).toEqual([]);
        expect(requests).toEqual([]);
        expect(await readFile(path, "utf8")).toBe("old");
        silent();
      }

      logSpy.mockClear();
      await exportCommand(
        { environment: "development", output: path, format: "env", json: true, yes: true },
        setup().deps,
      );
      expect(JSON.parse(text(logSpy)).status).toBe("exported");
      expect(await readFile(path, "utf8")).toContain(ROOT_VALUE);
      silent();
    });

    test("prints a failure as JSON, also for the .env format", async () => {
      const output = join(directory, "never.env");
      await expect(
        exportCommand({ environment: "nope", output, format: "env", json: true }, setup().deps),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(text(logSpy))).toEqual({
        error: {
          code: "environment_not_found",
          message: 'Environment "nope" not found. Available: development',
        },
      });
      expect(await readdir(directory)).toEqual([]);
      silent();
    });

    test("prints a failed write as JSON, without the values", async () => {
      const output = join(directory, "folder");
      await mkdir(output);
      await expect(
        exportCommand(
          { environment: "development", output, format: "env", json: true, yes: true },
          setup().deps,
        ),
      ).rejects.toThrow("exit 1");
      expect(JSON.parse(text(logSpy)).error.code).toBe("failed");
      expect((await stat(output)).isDirectory()).toBe(true);
      silent();
    });
  });
});
