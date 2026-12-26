import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Command } from "commander";
import type { Environment, Folder } from "../lib/api";
import type { ResourceApi, ResourceCommandDeps } from "../lib/resources";
import { folderCreate, folderDelete, folderRename, registerFolderCommands } from "./folder";

const ENVIRONMENTS: Environment[] = [
  { id: "env_dev", name: "development", slug: "development", projectId: "proj_1" },
  { id: "env_prod", name: "production", slug: "production", projectId: "proj_1" },
];

const FOLDERS: Record<string, Folder[]> = {
  env_dev: [
    { id: "folder_db", name: "database", environmentId: "env_dev" },
    { id: "folder_api", name: "api", environmentId: "env_dev" },
  ],
  env_prod: [{ id: "folder_prod", name: "payments", environmentId: "env_prod" }],
};

function makeApi(overrides: Partial<ResourceApi> = {}): ResourceApi {
  return {
    getFullUser: async () => ({
      id: "user_1",
      name: "Test User",
      email: "test@example.com",
      hasPro: true,
    }),
    listProjects: async () => [],
    listSharedProjects: async () => [],
    createProject: async () => ({ status: "success", projectId: "proj_new" }),
    updateProject: async () => {},
    archiveProject: async () => {},
    getProjectEnvironments: async () => ENVIRONMENTS,
    getEnvironmentData: async (environmentId: string) => ({
      secrets: [],
      folders: FOLDERS[environmentId] ?? [],
    }),
    createEnvironment: async () => ({ id: "env_new" }),
    updateEnvironment: async () => {},
    deleteEnvironment: async () => {},
    createFolder: async () => ({ id: "folder_new" }),
    updateFolder: async () => {},
    deleteFolder: async () => {},
    ...overrides,
  } as unknown as ResourceApi;
}

function makeDeps(api: ResourceApi, overrides: Partial<ResourceCommandDeps> = {}) {
  const exits: number[] = [];
  const confirms: string[] = [];
  const { confirm: confirmOverride, ...rest } = overrides;
  const deps: ResourceCommandDeps = {
    api: () => api,
    hasActiveSession: async () => true,
    resolveProjectId: async (projectId) => projectId ?? "proj_cfg",
    confirm: async (message) => {
      confirms.push(message);
      return confirmOverride ? await confirmOverride(message) : true;
    },
    isInteractive: () => true,
    env: {},
    exit: async (code) => {
      exits.push(code);
      return undefined as never;
    },
    ...rest,
  };
  return { deps, exits, confirms };
}

let output: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
  output = [];
  const capture = (...args: unknown[]) => {
    output.push(args.map(String).join(" "));
  };
  spies.push(spyOn(console, "log").mockImplementation(capture));
  spies.push(spyOn(console, "error").mockImplementation(capture));
  spies.push(
    spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      output.push(String(chunk));
      return true;
    }),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

function jsonOutput(): unknown {
  const text = output.filter((line) => line.trim().startsWith("{")).at(-1)!;
  return JSON.parse(text);
}

describe("folderCreate", () => {
  test("resolves the environment and creates a folder", async () => {
    const created: Array<{ environmentId: string; name: string }> = [];
    const api = makeApi({
      createFolder: async (args) => {
        created.push(args);
        return { id: "folder_payments" };
      },
    });
    const { deps, exits } = makeDeps(api);

    await folderCreate("  Payments  ", { environment: "DEVELOPMENT", json: true }, deps);
    await folderCreate(
      "Root",
      {
        environment: "production",
        project: "proj_explicit",
        json: true,
      },
      deps,
    );

    expect(exits).toEqual([]);
    expect(created).toEqual([
      { environmentId: "env_dev", name: "Payments" },
      { environmentId: "env_prod", name: "Root" },
    ]);
    expect(jsonOutput()).toEqual({
      id: "folder_payments",
      name: "Root",
      environmentId: "env_prod",
      projectId: "proj_explicit",
    });
  });

  test("requires a project, environment, and non-empty name", async () => {
    let called = false;
    const api = makeApi({
      createFolder: async () => {
        called = true;
        return { id: "folder_new" };
      },
    });

    const noProject = makeDeps(api, { resolveProjectId: async () => null });
    await folderCreate("Payments", { environment: "development", json: true }, noProject.deps);
    expect(noProject.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "no_config" } });

    const missingEnv = makeDeps(api);
    await folderCreate("Payments", { environment: "staging", json: true }, missingEnv.deps);
    expect(missingEnv.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "environment_not_found" } });

    const empty = makeDeps(api);
    await folderCreate(" ", { environment: "development", json: true }, empty.deps);
    expect(empty.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "invalid_option" } });
    expect(called).toBe(false);
  });
});

describe("folderRename", () => {
  test("matches folders by name or ID and renames them", async () => {
    const updated: Array<{ folderId: string; name: string }> = [];
    const api = makeApi({
      updateFolder: async (args) => {
        updated.push(args);
      },
    });
    const { deps, exits } = makeDeps(api);

    await folderRename("DATABASE", "DB", { environment: "development", json: true }, deps);
    await folderRename("folder_api", "Gateway", { environment: "env_dev", json: true }, deps);

    expect(exits).toEqual([]);
    expect(updated).toEqual([
      { folderId: "folder_db", name: "DB" },
      { folderId: "folder_api", name: "Gateway" },
    ]);
    expect(jsonOutput()).toEqual({
      id: "folder_api",
      name: "Gateway",
      environmentId: "env_dev",
      projectId: "proj_cfg",
    });
  });

  test("reports unknown folders and environments", async () => {
    const api = makeApi();
    const missing = makeDeps(api);
    await folderRename("nope", "New", { environment: "development", json: true }, missing.deps);
    expect(missing.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({
      error: {
        code: "folder_not_found",
        message: expect.stringContaining('in environment "development"'),
      },
    });

    const missingEnv = makeDeps(api);
    await folderRename("database", "New", { environment: "staging", json: true }, missingEnv.deps);
    expect(missingEnv.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "environment_not_found" } });
  });
});

describe("folderDelete", () => {
  test("requires confirmation and deletes with --yes", async () => {
    const deleted: string[] = [];
    const api = makeApi({
      deleteFolder: async (folderId) => {
        deleted.push(folderId);
      },
    });

    const blocked = makeDeps(api, { isInteractive: () => false });
    await folderDelete("database", { environment: "development", json: true }, blocked.deps);
    expect(blocked.exits).toEqual([1]);
    expect(deleted).toEqual([]);
    expect(jsonOutput()).toMatchObject({
      error: { code: "invalid_option", message: expect.stringContaining("--yes") },
    });

    const confirmed = makeDeps(api);
    await folderDelete(
      "database",
      { environment: "development", json: true, yes: true },
      confirmed.deps,
    );
    expect(confirmed.exits).toEqual([]);
    expect(deleted).toEqual(["folder_db"]);
    expect(jsonOutput()).toEqual({
      id: "folder_db",
      name: "database",
      environmentId: "env_dev",
      projectId: "proj_cfg",
      deleted: true,
    });
  });

  test("asks interactively and keeps the folder when declined", async () => {
    const deleted: string[] = [];
    const api = makeApi({
      deleteFolder: async (folderId) => {
        deleted.push(folderId);
      },
    });
    const declined = makeDeps(api, { confirm: async () => false });
    await folderDelete("api", { environment: "development" }, declined.deps);
    expect(deleted).toEqual([]);
    expect(output.join("\n")).toContain("Cancelled. Nothing was deleted.");
    expect(declined.confirms).toEqual(['Delete folder "api" in environment "development"?']);

    const accepted = makeDeps(api);
    await folderDelete("api", { environment: "development" }, accepted.deps);
    expect(deleted).toEqual(["folder_api"]);
  });
});

describe("registerFolderCommands", () => {
  test("registers create, rename, and delete with environment selection and JSON output", () => {
    const program = new Command().enablePositionalOptions();
    registerFolderCommands(program);

    expect(program.commands.map((command) => command.name())).toEqual(["folder"]);
    const folder = program.commands[0]!;
    expect(folder.commands.map((command) => command.name())).toEqual([
      "create",
      "rename",
      "delete",
    ]);
    for (const command of folder.commands) {
      const longOptions = command.options.map((option) => option.long);
      expect(longOptions).toEqual(expect.arrayContaining(["--environment", "--project", "--json"]));
      expect(command.options.find((option) => option.long === "--environment")?.mandatory).toBe(
        true,
      );
    }
    expect(
      folder.commands.find((command) => command.name() === "delete")!.options.map((o) => o.long),
    ).toEqual(expect.arrayContaining(["--yes"]));
  });
});
