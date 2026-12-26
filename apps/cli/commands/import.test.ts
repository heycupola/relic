import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as auth from "@repo/auth";
import { ConvexError } from "convex/values";
import * as apiModule from "../lib/api";
import * as cryptoModule from "../lib/crypto";
import * as telemetryModule from "../lib/telemetry";
import { plain } from "../lib/ui.capture";
import importSecrets, { type ImportOptions } from "./import";
import * as runModule from "./run";

const EXISTING_VALUE = "synthetic-existing";
const TTY = [process.stdin, process.stdout].map((stream) => ({ stream, isTTY: stream.isTTY }));

describe("relic import", () => {
  const spies: Array<{ mockRestore: () => void }> = [];
  let logSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  let uploads: Array<{ secrets: Array<{ key: string }> }>;
  let upload: () => void;
  let archived: boolean;
  let directory: string;
  let file: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "relic-import-"));
    file = join(directory, "source.env");
    writeFileSync(file, "NEW_KEY=synthetic-new\nCHANGED=synthetic-changed\n");
    uploads = [];
    upload = () => {};
    archived = false;
    for (const { stream } of TTY) {
      Object.defineProperty(stream, "isTTY", { value: false, configurable: true });
    }

    const add = <T extends { mockRestore: () => void }>(spy: T): T => {
      spies.push(spy);
      return spy;
    };
    const api = {
      getProject: async () => ({
        id: "proj_1",
        name: "shop",
        ownerId: "user_1",
        isArchived: archived,
      }),
      getCurrentUser: async () => ({ id: "user_1" }),
      getProjectEnvironments: async () => [{ id: "env_1", name: "staging", projectId: "proj_1" }],
      getEnvironmentData: async () => ({
        folders: [{ id: "folder_1", name: "database", environmentId: "env_1" }],
        secrets: [
          { id: "s1", key: "CHANGED", encryptedValue: "x", valueType: "string", scope: "server" },
        ],
      }),
      updateSecretBulk: async (args: { secrets: Array<{ key: string }> }) => {
        upload();
        uploads.push(args);
        return { createdCount: 1, updatedCount: args.secrets.length - 1 };
      },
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
    add(spyOn(apiModule, "getApi").mockReturnValue(api as unknown as apiModule.ProtectedApi));
    add(spyOn(runModule, "resolveUserKeys").mockResolvedValue({} as never));
    add(spyOn(runModule, "resolveProjectKey").mockResolvedValue({} as CryptoKey));
    add(spyOn(cryptoModule, "decryptSecretValue").mockResolvedValue(EXISTING_VALUE));
    add(spyOn(cryptoModule, "encryptSecretValue").mockResolvedValue("ciphertext"));
    add(
      spyOn(telemetryModule, "exitWithTelemetry").mockImplementation(async (code) => {
        throw new Error(`exit ${code}`);
      }),
    );
    logSpy = add(spyOn(console, "log").mockImplementation(() => {}));
    stderrSpy = add(spyOn(process.stderr, "write").mockImplementation(() => true));
  });

  afterEach(() => {
    const printed = [...stdout(), stderr()].join("\n");
    for (const spy of spies.splice(0)) spy.mockRestore();
    for (const { stream, isTTY } of TTY) {
      Object.defineProperty(stream, "isTTY", { value: isTTY, configurable: true });
    }
    rmSync(directory, { recursive: true, force: true });
    expect(printed).not.toBe("");
    expect(printed).not.toContain("synthetic-");
  });

  const stdout = () => logSpy.mock.calls.map((call: unknown[]) => plain(String(call[0] ?? "")));
  const stderr = () =>
    plain(stderrSpy.mock.calls.map((call: unknown[]) => String(call[0])).join(""));
  const run = (options: Partial<ImportOptions>) =>
    importSecrets(file, { environment: "staging", project: "proj_1", ...options });

  test("a dry run prints the plan and uploads nothing", async () => {
    await run({ dryRun: true });

    expect(uploads).toEqual([]);
    expect(stdout()).toEqual([
      "NAME     CHANGE     SCOPE",
      "NEW_KEY  new        shared",
      "CHANGED  different  server",
      "",
      `1 new · 1 with a different value, from ${file} to shop / staging`,
      expect.stringMatching(/^\S Dry run\. Nothing was imported\.$/),
    ]);
  });

  test.each([
    [true, "ignore"],
    [false, "inherit"],
  ] as const)("with json %p the CLI of a provider gets stdin %p", async (json, stdin) => {
    const spawn = spyOn(Bun, "spawn").mockImplementation((() => ({
      stdout: new Response('{"NEW_KEY":"synthetic-new"}').body,
      stderr: new Response("").body,
      exited: Promise.resolve(0),
    })) as unknown as typeof Bun.spawn);
    spies.push(spawn);
    await importSecrets("doppler", {
      environment: "staging",
      project: "proj_1",
      dryRun: true,
      json,
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]).toEqual([
      expect.arrayContaining(["doppler"]),
      expect.objectContaining({ stdin }),
    ] as never);
  });

  test("counts what it imported and names the next steps", async () => {
    await run({ overwrite: true });

    expect(uploads.map((args) => args.secrets.map((secret) => secret.key))).toEqual([
      ["NEW_KEY", "CHANGED"],
    ]);
    expect(stderr()).toContain("Imported 2 secrets (1 new, 1 updated)");
    expect(stdout().slice(-3)).toEqual([
      "",
      `Delete ${file} so plaintext secrets don't stay on disk`,
      "Load secrets from Relic instead with relic run -e staging -- <command>",
    ]);
  });

  test("the next step names the stored location when IDs were given", async () => {
    await run({ environment: "env_1", folder: "folder_1", yes: true });
    expect(stdout().at(-1)).toBe(
      "Load secrets from Relic instead with relic run -e staging -f database -- <command>",
    );
  });

  test("keeps the source when an entry was not imported, and deletes it otherwise", async () => {
    await run({ skipExisting: true, deleteSource: true, yes: true });
    expect(existsSync(file)).toBe(true);
    expect(stdout().join("\n")).toContain(`Kept "${file}" because some entries were not imported`);

    await run({ overwrite: true, deleteSource: true, yes: true });
    expect(existsSync(file)).toBe(false);
    expect(stdout().join("\n")).toContain(`Deleted "${file}"`);
  });

  test("a conflict without a choice fails on stderr", async () => {
    await expect(run({ yes: true })).rejects.toThrow("exit 1");
    expect(uploads).toEqual([]);
    expect(stderr()).toMatch(
      /\S 1 secret already exists with a different value\. Re-run with --overwrite or --skip-existing\./,
    );
  });

  describe("--json", () => {
    const document = () => {
      expect(stderr()).toBe("");
      expect(logSpy.mock.calls).toHaveLength(1);
      return JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    };
    const base = {
      projectId: "proj_1",
      environment: "staging",
      folder: null,
      created: ["NEW_KEY"],
      updated: [],
      unchanged: [],
      skipped: [],
      conflicts: [],
      invalid: [],
      warnings: [],
    };

    test("a dry run lists conflicts and uploads nothing", async () => {
      writeFileSync(
        file,
        `NEW_KEY=synthetic-new\nCHANGED=synthetic-changed\nbad-key=synthetic-bad\nsynthetic-line\n`,
      );
      await run({ json: true, dryRun: true });

      expect(uploads).toEqual([]);
      expect(document()).toEqual({
        ...base,
        status: "planned",
        conflicts: ["CHANGED"],
        invalid: [
          { key: "line 4", reason: "Expected KEY=value" },
          { key: "bad-key", reason: expect.stringContaining("Invalid key") },
        ],
      });
    });

    test("a dry run takes IDs and prints the stored names", async () => {
      await run({ json: true, dryRun: true, environment: "env_1", folder: "folder_1" });
      expect(document()).toEqual({
        ...base,
        status: "planned",
        folder: "database",
        created: ["NEW_KEY", "CHANGED"],
      });
    });

    test("a dry run with --overwrite lists them as updated", async () => {
      await run({ json: true, dryRun: true, overwrite: true });
      expect(uploads).toEqual([]);
      expect(document()).toEqual({ ...base, status: "planned", updated: ["CHANGED"] });
    });

    test("a real run with --skip-existing writes the new ones", async () => {
      await run({ json: true, yes: true, skipExisting: true, deleteSource: true });
      expect(uploads.map((args) => args.secrets.map((secret) => secret.key))).toEqual([
        ["NEW_KEY"],
      ]);
      expect(existsSync(file)).toBe(true);
      expect(document()).toEqual({
        ...base,
        status: "imported",
        skipped: ["CHANGED"],
        sourceDeleted: false,
      });
    });

    test("a real run with --overwrite can delete the source", async () => {
      await run({ json: true, yes: true, overwrite: true, deleteSource: true });
      expect(existsSync(file)).toBe(false);
      expect(document()).toEqual({
        ...base,
        status: "imported",
        updated: ["CHANGED"],
        sourceDeleted: true,
      });
    });

    test("a real run with nothing to write is imported", async () => {
      writeFileSync(file, `CHANGED=${EXISTING_VALUE}\n`);
      await run({ json: true, yes: true, scope: "server" });
      expect(uploads).toEqual([]);
      expect(document()).toEqual({
        ...base,
        status: "imported",
        created: [],
        unchanged: ["CHANGED"],
      });
    });

    test("reads stdin, names the folder, and never prompts on a terminal", async () => {
      Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
      spies.push(spyOn(Bun.stdin, "text").mockResolvedValue("PIPED=synthetic-piped\n"));
      await importSecrets("-", {
        environment: "staging",
        project: "proj_1",
        folder: "database",
        json: true,
        yes: true,
      });
      expect(uploads).toHaveLength(1);
      expect(document()).toEqual({
        ...base,
        status: "imported",
        folder: "database",
        created: ["PIPED"],
      });
    });

    const failures: Array<[string, Partial<ImportOptions>, string, string]> = [
      ["neither --dry-run nor --yes", {}, "invalid_option", "--json needs --dry-run or --yes."],
      [
        "conflicts without a decision",
        { yes: true },
        "invalid_option",
        "1 secret already exists with a different value. Re-run with --overwrite or --skip-existing.",
      ],
      [
        "a bad scope",
        { yes: true, scope: "all" },
        "invalid_option",
        "--scope must be: client, server, or shared",
      ],
      [
        "an unknown environment",
        { dryRun: true, environment: "nope" },
        "environment_not_found",
        'Environment "nope" not found in "shop". Available: staging',
      ],
      [
        "an unknown folder",
        { dryRun: true, folder: "nope" },
        "folder_not_found",
        'Folder "nope" not found in "staging". Create it in the TUI first. Available: database',
      ],
    ];
    test.each(failures)("fails on %s", async (_name, options, code, message) => {
      await expect(run({ ...options, json: true })).rejects.toThrow("exit 1");
      expect(uploads).toEqual([]);
      expect(document()).toEqual({ error: { code, message } });
    });

    test("a bad flag combination fails before the session is read", async () => {
      await expect(run({ json: true })).rejects.toThrow("exit 1");
      expect(auth.validateSession).not.toHaveBeenCalled();
      expect(apiModule.getApi).not.toHaveBeenCalled();
    });

    test("a missing source and invalid JSON are failed", async () => {
      rmSync(file);
      await expect(run({ json: true, dryRun: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({
        error: { code: "failed", message: `File not found: ${file}` },
      });

      logSpy.mockClear();
      writeFileSync(file, '{ "A": synthetic-broken }');
      await expect(run({ json: true, dryRun: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({ error: { code: "failed", message: "Invalid JSON" } });
    });

    test("a partial write says how many were written", async () => {
      const lines = Array.from({ length: 101 }, (_, i) => `KEY_${i}=synthetic-${i}`);
      writeFileSync(file, lines.join("\n"));
      upload = () => {
        if (uploads.length === 1) throw new apiModule.NetworkError("Couldn't reach Relic.");
      };
      await expect(run({ json: true, yes: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({
        error: {
          code: "failed",
          message: "Import stopped after 100 of 101 secrets: Couldn't reach Relic.",
        },
      });
    });

    test("a failure before the first write keeps the code of its cause", async () => {
      upload = () => {
        throw new apiModule.NetworkError("Couldn't reach Relic.");
      };
      await expect(run({ json: true, yes: true, overwrite: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({
        error: { code: "network", message: "Import failed: Couldn't reach Relic." },
      });
    });

    test("a server refusal keeps its details only when nothing was written", async () => {
      const refuse = () => {
        throw new ConvexError({
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests. Please wait 7 seconds.",
          retryAfterSeconds: 7,
        });
      };
      upload = refuse;
      await expect(run({ json: true, yes: true, overwrite: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({
        error: {
          code: "rate_limited",
          message: "Import failed: Too many requests. Please wait 7 seconds.",
          retryAfterSeconds: 7,
        },
      });

      logSpy.mockClear();
      const lines = Array.from({ length: 101 }, (_, i) => `KEY_${i}=synthetic-${i}`);
      writeFileSync(file, lines.join("\n"));
      upload = () => {
        if (uploads.length === 1) refuse();
      };
      await expect(run({ json: true, yes: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({
        error: {
          code: "failed",
          message:
            "Import stopped after 100 of 101 secrets: Too many requests. Please wait 7 seconds.",
        },
      });
    });

    test("an archived project is inaccessible", async () => {
      archived = true;
      await expect(run({ json: true, dryRun: true })).rejects.toThrow("exit 1");
      expect(document()).toEqual({
        error: { code: "project_inaccessible", message: 'Project "shop" is archived.' },
      });
    });
  });
});

describe("relic import through the real parser", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "relic-import-cli-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const runCli = (args: string[]) => {
    const child = Bun.spawnSync(
      [process.execPath, "--no-env-file", join(import.meta.dir, "../index.ts"), ...args],
      {
        cwd: home,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          APPDATA: home,
          USERPROFILE: home,
          RELIC_TELEMETRY: "false",
        },
        stdin: Buffer.from("API_KEY=synthetic-piped\n"),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    return {
      exitCode: child.exitCode,
      stdout: child.stdout.toString(),
      stderr: child.stderr.toString(),
    };
  };

  test("prints the not_logged_in envelope for a piped source", () => {
    const args = ["import", "-", "-e", "dev", "--json", "--dry-run"];
    const first = runCli(args);
    // The first command in a new HOME also introduces Relic on stderr.
    const second = runCli(args);

    for (const { exitCode, stdout } of [first, second]) {
      expect(JSON.parse(stdout)).toEqual({
        error: { code: "not_logged_in", message: "Not logged in. Run `relic login` first." },
      });
      expect(exitCode).toBe(1);
    }
    expect(first.stderr).not.toContain("synthetic-");
    expect(second.stderr).toBe("");
  });

  test("refuses --json alone", () => {
    const { exitCode, stdout } = runCli(["import", "-", "-e", "dev", "--json"]);
    expect(JSON.parse(stdout)).toEqual({
      error: { code: "invalid_option", message: "--json needs --dry-run or --yes." },
    });
    expect(exitCode).toBe(1);
  });
});
