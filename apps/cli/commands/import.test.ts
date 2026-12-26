import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as auth from "@repo/auth";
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
  let directory: string;
  let file: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "relic-import-"));
    file = join(directory, "source.env");
    writeFileSync(file, "NEW_KEY=synthetic-new\nCHANGED=synthetic-changed\n");
    uploads = [];
    for (const { stream } of TTY) {
      Object.defineProperty(stream, "isTTY", { value: false, configurable: true });
    }

    const add = <T extends { mockRestore: () => void }>(spy: T): T => {
      spies.push(spy);
      return spy;
    };
    const api = {
      getProject: async () => ({ id: "proj_1", name: "shop", ownerId: "user_1" }),
      getCurrentUser: async () => ({ id: "user_1" }),
      getProjectEnvironments: async () => [{ id: "env_1", name: "staging", projectId: "proj_1" }],
      getEnvironmentData: async () => ({
        folders: [],
        secrets: [
          { id: "s1", key: "CHANGED", encryptedValue: "x", valueType: "string", scope: "server" },
        ],
      }),
      updateSecretBulk: async (args: { secrets: Array<{ key: string }> }) => {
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
});
