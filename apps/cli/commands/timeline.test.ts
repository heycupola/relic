import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { AuthNetworkError } from "@repo/auth";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import type { Environment, EnvironmentData } from "../lib/api";
import type { TimelineApi, TimelineItem, TimelinePlan } from "../lib/timeline";
import { registerTimelineCommands, type TimelineCommandDeps, timeline } from "./timeline";

const AT = Date.UTC(2026, 11, 1, 9, 30);
const NOW = AT + 60 * 60 * 1000;
const AT_ISO = "2026-12-01T09:30:00Z";
const ENV_ID = "k17dhc0gzsnm3xa3bngkkyeg9s6y8dxr";
const FOLDER_ID = "j97a5hgrbk9s4y2yh9fmd7p9qx6z0wyh";

function item(overrides: Partial<TimelineItem>): TimelineItem {
  return {
    secretId: `secret_${overrides.key}`,
    key: "X",
    keyAtTarget: overrides.key ?? null,
    status: "unchanged",
    isDeleted: false,
    scope: "shared",
    valueType: "string",
    revision: "42",
    target: null,
    changes: [],
    restorable: false,
    blockedReason: null,
    unavailableReason: null,
    versionHints: [],
    ...overrides,
  };
}

const PLAN: TimelinePlan = {
  projectId: "proj_1",
  environmentId: "env_1",
  environmentName: "production",
  folderId: null,
  folderName: null,
  at: AT,
  generatedAt: NOW,
  keyVersion: 1,
  retentionLimit: 10,
  historyPurgedAt: null,
  canRestore: true,
  items: [
    item({
      key: "API_URL",
      status: "changed",
      changes: ["value"],
      restorable: true,
      target: {
        version: 2,
        replacedAt: AT + 1000,
        changeType: "updated",
        scope: "shared",
        valueType: "string",
        restorable: true,
      },
    }),
    item({ key: "NEW_FLAG", keyAtTarget: null, status: "added", blockedReason: "would_delete" }),
  ],
};

describe("relic timeline", () => {
  let deps: TimelineCommandDeps;
  let fakeApi: { plan: ReturnType<typeof mock>; restore: ReturnType<typeof mock> };
  let lookups: string[];
  let confirm: ReturnType<typeof mock>;
  let logSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;
  let stdoutSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    fakeApi = {
      plan: mock(async () => PLAN),
      restore: mock(async () => [
        {
          secretId: "secret_API_URL",
          key: "API_URL",
          version: 2,
          wasDeleted: false,
          explicit: false,
        },
      ]),
    };
    lookups = [];
    confirm = mock(async () => true);
    deps = {
      timeline: () => fakeApi as unknown as TimelineApi,
      locationApi: () => ({
        getProjectEnvironments: async (projectId) => {
          lookups.push(projectId);
          return [{ id: ENV_ID, name: "production", projectId }] as Environment[];
        },
        getEnvironmentData: async (environmentId) => {
          lookups.push(environmentId);
          return {
            folders: [{ id: FOLDER_ID, name: "db", environmentId }],
            secrets: [],
          } as unknown as EnvironmentData;
        },
      }),
      hasActiveSession: async () => true,
      resolveProjectId: async (project) => project ?? "proj_1",
      confirm,
      isInteractive: () => true,
      now: () => NOW,
      exit: async (code) => {
        throw new Error(`exit ${code}`);
      },
    };
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
    stdoutSpy = spyOn(process.stdout, "write").mockImplementation(() => true);
    stderrSpy = spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  const logged = () => logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
  const stderr = () =>
    stderrSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("") +
    errorSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");

  test("prints a names-only plan without restoring", async () => {
    await timeline({ environment: "production", at: AT_ISO, folder: "db" }, deps);

    expect(fakeApi.plan).toHaveBeenCalledWith({
      projectId: "proj_1",
      environmentName: "production",
      folderName: "db",
      at: AT,
    });
    expect(fakeApi.restore).not.toHaveBeenCalled();
    const output = logged();
    expect(output).toContain("API_URL");
    expect(output).toContain("NEW_FLAG");
    expect(output).toContain("--restore API_URL");
  });

  test("--json prints a parseable plan", async () => {
    await timeline({ environment: "production", at: AT_ISO, json: true }, deps);
    const parsed = JSON.parse(logged());
    expect(parsed.at).toBe(new Date(AT).toISOString());
    expect(parsed.summary).toMatchObject({ changed: 1, added: 1, restorable: 1 });
    expect(parsed.secrets.map((s: { key: string }) => s.key)).toEqual(["API_URL", "NEW_FLAG"]);
  });

  test("restores a confirmed selection with the reviewed revision", async () => {
    await timeline({ environment: "production", at: AT_ISO, restore: "API_URL" }, deps);

    expect(stderr()).toContain('Restored 1 secret in "production" to ');
    expect(confirm).toHaveBeenCalledWith("Restore 1 secret in production?");
    expect(fakeApi.restore).toHaveBeenCalledWith(PLAN, [
      {
        secretId: "secret_API_URL",
        key: "API_URL",
        version: 2,
        revision: "42",
        explicit: false,
        wasDeleted: false,
      },
    ]);
    expect(logged()).toMatch(/API_URL\s+v2\s+replace the current value/);
    expect(logged()).toContain("API_URL → v2");
  });

  test("a declined confirmation restores nothing", async () => {
    confirm.mockImplementation(async () => false);
    await timeline({ environment: "production", at: AT_ISO, restore: "API_URL" }, deps);
    expect(fakeApi.restore).not.toHaveBeenCalled();
    expect(logged()).toContain("Cancelled. Nothing was restored.");
  });

  test("--yes skips the prompt and --json reports only names and versions", async () => {
    await timeline(
      { environment: "production", at: AT_ISO, restore: "API_URL", yes: true, json: true },
      deps,
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(JSON.parse(logged())).toEqual({
      projectId: "proj_1",
      environment: "production",
      folder: null,
      at: new Date(AT).toISOString(),
      restored: [{ key: "API_URL", version: 2, wasDeleted: false, explicit: false }],
    });
  });

  test("refuses to restore without confirmation in JSON or non-interactive mode", async () => {
    await expect(
      timeline({ environment: "production", at: AT_ISO, restore: "API_URL", json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(logged()).error).toEqual({
      code: "invalid_option",
      message:
        "--json with --restore needs --yes, because the confirmation prompt cannot be shown.",
    });

    deps.isInteractive = () => false;
    await expect(
      timeline({ environment: "production", at: AT_ISO, restore: "API_URL" }, deps),
    ).rejects.toThrow("exit 1");
    expect(stderr()).toContain("Re-run with --yes");
    expect(fakeApi.plan).not.toHaveBeenCalled();
  });

  test("refuses unsafe selections before calling restore", async () => {
    await expect(
      timeline(
        { environment: "production", at: AT_ISO, restore: "API_URL,NEW_FLAG", yes: true },
        deps,
      ),
    ).rejects.toThrow("exit 1");
    expect(stderr()).toContain("never deletes");
    expect(fakeApi.restore).not.toHaveBeenCalled();
  });

  test("refuses to restore in a project shared as read-only", async () => {
    const message =
      "Only the project owner can restore secrets. This project is shared with you as read-only.";
    const options = { environment: "production", at: AT_ISO, restore: "API_URL", yes: true };
    fakeApi.plan.mockImplementation(async () => ({ ...PLAN, canRestore: false }));

    await expect(timeline({ ...options, json: true }, deps)).rejects.toThrow("exit 1");
    expect(JSON.parse(logged())).toEqual({ error: { code: "permission_denied", message } });

    await expect(timeline(options, deps)).rejects.toThrow("exit 1");
    expect(stderr()).toContain(message);
    expect(fakeApi.restore).not.toHaveBeenCalled();
  });

  test("validates --at before any network call", async () => {
    await expect(
      timeline({ environment: "production", at: "2026-12-01 09:30", json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(logged()).error.code).toBe("invalid_option");
    expect(fakeApi.plan).not.toHaveBeenCalled();
  });

  test("maps session and backend errors", async () => {
    deps.hasActiveSession = async () => false;
    await expect(
      timeline({ environment: "production", at: AT_ISO, json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(logged()).error.code).toBe("not_logged_in");

    logSpy.mockClear();
    deps.hasActiveSession = async () => true;
    fakeApi.plan.mockImplementation(async () => {
      throw new ConvexError({ code: "FOLDER_NOT_FOUND", message: 'Folder "db" not found' });
    });
    await expect(
      timeline({ environment: "production", at: AT_ISO, folder: "db", json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(logged()).error).toEqual({
      code: "folder_not_found",
      message: 'Folder "db" not found',
    });

    logSpy.mockClear();
    fakeApi.plan.mockImplementation(async () => {
      throw new AuthNetworkError();
    });
    await expect(
      timeline({ environment: "production", at: AT_ISO, json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(logged()).error).toEqual({
      code: "network",
      message: "Couldn't reach Relic (network error).",
    });
  });

  test("--json carries how long the server asks to wait", async () => {
    fakeApi.plan.mockImplementation(async () => {
      throw new ConvexError({
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      });
    });
    await expect(
      timeline({ environment: "production", at: AT_ISO, json: true }, deps),
    ).rejects.toThrow("exit 1");
    expect(JSON.parse(logged())).toEqual({
      error: {
        code: "rate_limited",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      },
    });
  });

  test("--json with IDs plans with the stored names", async () => {
    fakeApi.plan.mockImplementation(
      async (args: { environmentName: string; folderName: string }) => ({
        ...PLAN,
        environmentName: args.environmentName,
        folderName: args.folderName,
      }),
    );
    await timeline({ environment: ENV_ID, folder: FOLDER_ID, at: AT_ISO, json: true }, deps);

    expect(lookups).toEqual(["proj_1", ENV_ID]);
    expect(fakeApi.plan).toHaveBeenCalledWith({
      projectId: "proj_1",
      environmentName: "production",
      folderName: "db",
      at: AT,
    });
    expect(JSON.parse(logged())).toMatchObject({ environment: "production", folder: "db" });
  });

  test("--json with names makes no lookup", async () => {
    await timeline({ environment: "PRODUCTION", folder: "Db", at: AT_ISO, json: true }, deps);

    expect(lookups).toEqual([]);
    expect(fakeApi.plan).toHaveBeenCalledWith({
      projectId: "proj_1",
      environmentName: "PRODUCTION",
      folderName: "Db",
      at: AT,
    });
  });

  test("--json leaves an unknown ID to the server", async () => {
    const unknown = "k17zzzzzzzzzzzzzzzzzzzzzzzzzzzzz";
    fakeApi.plan.mockImplementation(async () => {
      throw new ConvexError({ code: "ENVIRONMENT_NOT_FOUND", message: "Environment not found" });
    });
    await expect(timeline({ environment: unknown, at: AT_ISO, json: true }, deps)).rejects.toThrow(
      "exit 1",
    );

    expect(fakeApi.plan.mock.calls[0]?.[0]).toMatchObject({ environmentName: unknown });
    expect(JSON.parse(logged())).toEqual({
      error: { code: "environment_not_found", message: "Environment not found" },
    });
  });

  test("--json reports a failed lookup as an envelope", async () => {
    deps.locationApi = () => ({
      getProjectEnvironments: async () => {
        throw new AuthNetworkError();
      },
      getEnvironmentData: async () => {
        throw new AuthNetworkError();
      },
    });
    await expect(timeline({ environment: ENV_ID, at: AT_ISO, json: true }, deps)).rejects.toThrow(
      "exit 1",
    );

    expect(fakeApi.plan).not.toHaveBeenCalled();
    expect(JSON.parse(logged()).error.code).toBe("network");
  });

  test("registers the command and its options", () => {
    const program = new Command();
    registerTimelineCommands(program);
    const command = program.commands.find((c) => c.name() === "timeline");
    expect(command).toBeDefined();
    expect(command!.options.map((o) => o.long)).toEqual([
      "--environment",
      "--at",
      "--folder",
      "--project",
      "--restore",
      "--yes",
      "--json",
    ]);
    expect(command!.options.filter((o) => o.mandatory).map((o) => o.long)).toEqual([
      "--environment",
      "--at",
    ]);
  });
});
