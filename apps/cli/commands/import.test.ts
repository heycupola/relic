import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as prompts from "@clack/prompts";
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

  const uploadedKeys = () => uploads.map((args) => args.secrets.map((secret) => secret.key));

  describe("pieces of an unquoted private key", () => {
    const BODY = [
      "SYNTHETICbodyLineOne0123456789abcdef",
      "SYNTHETICbody+Line/Two0123456789abcdef",
      "SYNTHETICnameLikeEnd0123456789a=",
      "SYNTHETICnameLikeEnd0123456789==",
      "SYNTHETICfragment+End/0123456789=",
      "SYNTHETICfragment+End/0123456789==",
    ];
    const HEADER = "-----BEGIN SYNTHETIC BLOCK-----";
    const FOOTER = "-----END SYNTHETIC BLOCK-----";
    const sources: Array<[string, string[], number]> = [
      ["a whole block", [`PEM=${HEADER}`, ...BODY, FOOTER], 1],
      ["a block without its last line", [`PEM=${HEADER}`, ...BODY], 1 + BODY.length],
      ["a block without a name", [HEADER, ...BODY, FOOTER], 2 + BODY.length],
    ];
    const write = (block: string[]) =>
      writeFileSync(
        file,
        ["NEW_KEY=synthetic-new", ...block, "LAST_KEY=synthetic-last", ""].join("\n"),
      );
    const expectNoFragment = () => {
      const printed = JSON.stringify([logSpy.mock.calls, stderrSpy.mock.calls]);
      expect(printed).not.toContain("SYNTHETIC");
    };

    test.each(sources)(
      "%s is not in the JSON document or the upload",
      async (_name, block, count) => {
        write(block);
        for (const options of [{ dryRun: true }, { yes: true }]) {
          logSpy.mockClear();
          await run({ json: true, ...options });

          const { created, invalid } = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
          expect(created).toEqual(["NEW_KEY", "LAST_KEY"]);
          expect(invalid).toHaveLength(count);
          for (const { key } of invalid) expect(key).toMatch(/^line \d+$/);
          expectNoFragment();
        }
        expect(uploadedKeys()).toEqual([["NEW_KEY", "LAST_KEY"]]);
      },
    );

    test.each(sources)("%s is not in the printed plan or the upload", async (_name, block) => {
      write(block);
      await run({ dryRun: true });
      await run({ yes: true });

      expect(stdout().join("\n")).toMatch(/line 2\s+invalid/);
      expectNoFragment();
      expect(uploadedKeys()).toEqual([["NEW_KEY", "LAST_KEY"]]);
    });
  });

  test("a dotenv entry that Relic refuses is reported by line", async () => {
    writeFileSync(file, `NEW_KEY=synthetic-a\nNEW_KEY=synthetic-b\nLONG=${"x".repeat(10001)}\n`);
    await run({ json: true, dryRun: true });
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({
      created: ["NEW_KEY"],
      invalid: [
        { key: "line 2", reason: "Duplicate key (first occurrence kept)" },
        { key: "line 3", reason: expect.stringContaining("Invalid value") },
      ],
    });
  });

  test.each([
    ["dotenv", "NEW_KEY=synthetic-new\nA=\n", "line 2"],
    ["a flat object", '{"NEW_KEY": "synthetic-new", "A": ""}', "A"],
    [
      "the array format",
      '[{"key": "NEW_KEY", "value": "synthetic-new"}, {"key": "A", "value": ""}]',
      "A",
    ],
  ])("an empty value in %s is invalid and keeps the file", async (_name, content, key) => {
    writeFileSync(file, content);
    await run({ json: true, yes: true, deleteSource: true });

    expect(uploadedKeys()).toEqual([["NEW_KEY"]]);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({
      status: "imported",
      created: ["NEW_KEY"],
      invalid: [{ key, reason: "Value cannot be empty" }],
      warnings: [],
      sourceDeleted: false,
    });
    expect(existsSync(file)).toBe(true);
  });

  describe("--delete-source", () => {
    const UNCHANGED = `CHANGED=${EXISTING_VALUE}\n`;
    const NOT_IMPORTED = () => `Kept "${file}" because some entries were not imported`;
    const SYMLINK = () =>
      `Kept "${file}" because it is a symbolic link. The file it points to still holds the values.`;
    const FAILED = () => `Could not delete "${file}"`;

    const linkSource = (content: string) => {
      const target = join(directory, "target.env");
      writeFileSync(target, content);
      rmSync(file);
      symlinkSync(target, file);
      return () => {
        expect(lstatSync(file).isSymbolicLink()).toBe(true);
        expect(readFileSync(target, "utf8")).toBe(content);
      };
    };
    /** `unlink` refuses a directory, also for root. */
    const blockDeletion = () => {
      upload = () => {
        rmSync(file);
        mkdirSync(file);
      };
    };
    const onTerminal = (answer: boolean) => {
      for (const { stream } of TTY) {
        Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
      }
      const confirm = spyOn(prompts, "confirm").mockResolvedValue(answer);
      spies.push(confirm);
      return confirm;
    };

    describe("with --json", () => {
      const deletion = async (options: Partial<ImportOptions> = {}) => {
        await run({ json: true, yes: true, scope: "server", deleteSource: true, ...options });
        expect(stderr()).toBe("");
        expect(logSpy.mock.calls).toHaveLength(1);
        const { status, sourceDeleted, warnings } = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
        expect(status).toBe("imported");
        return { sourceDeleted, warnings };
      };

      test("has no field without the flag", async () => {
        writeFileSync(file, UNCHANGED);
        expect(await deletion({ deleteSource: undefined })).toEqual({
          sourceDeleted: undefined,
          warnings: [],
        });
        expect(existsSync(file)).toBe(true);
      });

      test("keeps an empty file", async () => {
        writeFileSync(file, "# nothing\n");
        expect(await deletion()).toEqual({ sourceDeleted: false, warnings: [] });
        expect(existsSync(file)).toBe(true);
      });

      test.each([
        ["invalid", `${UNCHANGED}EMPTY=\n`],
        ["kept", "CHANGED=synthetic-changed\n"],
      ])("keeps a file with an entry that was %s", async (_name, content) => {
        writeFileSync(file, content);
        expect(await deletion({ skipExisting: true })).toEqual({
          sourceDeleted: false,
          warnings: [],
        });
        expect(existsSync(file)).toBe(true);
      });

      test("deletes a file whose secrets are all in Relic already", async () => {
        writeFileSync(file, UNCHANGED);
        expect(await deletion()).toEqual({ sourceDeleted: true, warnings: [] });
        expect(uploads).toEqual([]);
        expect(existsSync(file)).toBe(false);
      });

      test.each([
        ["after a write", "NEW_KEY=synthetic-new\n", 1],
        ["with nothing to write", UNCHANGED, 0],
      ])("keeps a symbolic link %s", async (_name, content, writes) => {
        const expectBothFiles = linkSource(content);
        expect(await deletion()).toEqual({ sourceDeleted: false, warnings: [SYMLINK()] });
        expect(uploads).toHaveLength(writes);
        expectBothFiles();
      });

      test("deletes a file in a symlinked directory", async () => {
        const link = join(directory, "link");
        symlinkSync(directory, link);
        await importSecrets(join(link, "source.env"), {
          environment: "staging",
          project: "proj_1",
          json: true,
          yes: true,
          overwrite: true,
          deleteSource: true,
        });
        expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({
          sourceDeleted: true,
        });
        expect(existsSync(file)).toBe(false);
      });

      test("is a finished import when the file cannot be deleted", async () => {
        blockDeletion();
        expect(await deletion({ overwrite: true })).toEqual({
          sourceDeleted: false,
          warnings: [FAILED()],
        });
      });

      test("is a finished import when the file is gone", async () => {
        upload = () => rmSync(file);
        expect(await deletion({ overwrite: true })).toEqual({
          sourceDeleted: false,
          warnings: [FAILED()],
        });
      });

      test("a dry run deletes nothing", async () => {
        writeFileSync(file, UNCHANGED);
        await run({ json: true, dryRun: true, deleteSource: true });
        expect(existsSync(file)).toBe(true);
      });
    });

    describe("in text mode", () => {
      const deletion = async (options: Partial<ImportOptions> = {}) => {
        await run({ scope: "server", yes: true, deleteSource: true, ...options });
        return stdout()
          .filter((line: string) => /Kept|Delete|Could not/.test(line))
          .map((line: string) => line.replace(/^\S /, ""));
      };

      test("says nothing about deletion without the flag", async () => {
        writeFileSync(file, UNCHANGED);
        expect(await deletion({ deleteSource: undefined })).toEqual([]);
        expect(existsSync(file)).toBe(true);
      });

      test("keeps an empty file without a question", async () => {
        const confirm = onTerminal(true);
        writeFileSync(file, "");
        expect(await deletion()).toEqual([]);
        expect(confirm).not.toHaveBeenCalled();
        expect(existsSync(file)).toBe(true);
      });

      test.each([
        ["one entry was invalid", `${UNCHANGED}EMPTY=\n`],
        ["every entry was invalid", "EMPTY=\n"],
        ["an entry was kept", "CHANGED=synthetic-changed\n"],
      ])("keeps the file without a question when %s", async (_name, content) => {
        const confirm = onTerminal(true);
        writeFileSync(file, content);
        expect(await deletion({ skipExisting: true })).toEqual([NOT_IMPORTED()]);
        expect(confirm).not.toHaveBeenCalled();
        expect(existsSync(file)).toBe(true);
      });

      test.each([
        ["after a write", "NEW_KEY=synthetic-new\n"],
        ["with nothing to write", UNCHANGED],
      ])("keeps a symbolic link without a question %s", async (_name, content) => {
        const confirm = onTerminal(true);
        const expectBothFiles = linkSource(content);
        expect(await deletion()).toEqual([SYMLINK()]);
        expect(confirm).not.toHaveBeenCalled();
        expectBothFiles();
      });

      test.each([
        [true, "Deleted"],
        [false, "Kept"],
      ])("asks when everything is in Relic already, answer %p", async (answer, result) => {
        const confirm = onTerminal(answer);
        writeFileSync(file, UNCHANGED);
        expect(await deletion({ yes: undefined })).toEqual([`${result} "${file}"`]);
        expect(stdout().at(-2)).toMatch(/^\S Nothing to import$/);
        expect(confirm.mock.calls).toEqual([[{ message: `Delete ${file}?` }]]);
        expect(existsSync(file)).toBe(!answer);
      });

      test("without a terminal it needs --yes", async () => {
        writeFileSync(file, UNCHANGED);
        expect(await deletion({ yes: undefined })).toEqual([`Kept "${file}"`]);
        expect(existsSync(file)).toBe(true);
        expect((await deletion()).at(-1)).toBe(`Deleted "${file}"`);
        expect(existsSync(file)).toBe(false);
      });

      test("is a finished import when the file cannot be deleted", async () => {
        blockDeletion();
        expect(await deletion({ overwrite: true })).toEqual([FAILED()]);
        expect(stdout().at(-1)).toContain("Load secrets from Relic instead");
        expect(telemetryModule.exitWithTelemetry).not.toHaveBeenCalled();
      });
    });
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
          { key: "line 3", reason: expect.stringContaining("Invalid key") },
          { key: "line 4", reason: "Expected KEY=value" },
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
