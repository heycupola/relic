import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import type { Environment } from "../lib/api";
import type { ResourceApi, ResourceCommandDeps } from "../lib/resources";
import { plain } from "../lib/ui.capture";
import { registerEnvCommands } from "./env";
import {
  environmentCreate,
  environmentDelete,
  environmentRename,
  registerEnvironmentCommands,
} from "./environment";

const ENVIRONMENTS: Environment[] = [
  { id: "env_dev", name: "development", slug: "development", projectId: "proj_1" },
  { id: "env_prod", name: "production", slug: "production", projectId: "proj_1" },
];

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
    getEnvironmentData: async () => ({ secrets: [], folders: [] }),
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

describe("environmentCreate", () => {
  test("creates an environment in the resolved project", async () => {
    const created: Array<{ projectId: string; name: string }> = [];
    const api = makeApi({
      createEnvironment: async (args) => {
        created.push(args);
        return { id: "env_staging" };
      },
    });
    const { deps, exits } = makeDeps(api);

    await environmentCreate("  Staging  ", { json: true }, deps);
    await environmentCreate("QA", { json: true, project: "proj_explicit" }, deps);

    expect(exits).toEqual([]);
    expect(created).toEqual([
      { projectId: "proj_cfg", name: "Staging" },
      { projectId: "proj_explicit", name: "QA" },
    ]);
    expect(jsonOutput()).toEqual({
      id: "env_staging",
      name: "QA",
      projectId: "proj_explicit",
    });
  });

  test("requires a session, a project, and a non-empty name", async () => {
    let called = false;
    const api = makeApi({
      createEnvironment: async () => {
        called = true;
        return { id: "env_new" };
      },
    });

    const noProject = makeDeps(api, { resolveProjectId: async () => null });
    await environmentCreate("Staging", { json: true }, noProject.deps);
    expect(noProject.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "no_config" } });

    const loggedOut = makeDeps(api, { hasActiveSession: async () => false });
    await environmentCreate("Staging", { json: true }, loggedOut.deps);
    expect(loggedOut.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "not_logged_in" } });

    const empty = makeDeps(api);
    await environmentCreate(" ", { json: true }, empty.deps);
    expect(empty.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "invalid_option" } });
    expect(called).toBe(false);
  });
});

test("a role that doesn't allow the action is permission_denied", async () => {
  const message = "You don't have permission to create environments";
  const api = makeApi({
    createEnvironment: async () => {
      throw new ConvexError({ code: "INSUFFICIENT_PERMISSION", message });
    },
  });
  const { deps, exits } = makeDeps(api);
  await environmentCreate("Staging", { json: true }, deps);
  expect(jsonOutput()).toEqual({ error: { code: "permission_denied", message } });
  expect(exits).toEqual([1]);

  output = [];
  await environmentCreate("Staging", {}, deps);
  expect(plain(output.join("\n")).replace(/\s+/g, " ")).toContain(message);
});

describe("environmentRename", () => {
  test("matches environments by name or slug and renames them", async () => {
    const updated: Array<{ environmentId: string; name: string }> = [];
    const api = makeApi({
      updateEnvironment: async (args) => {
        updated.push(args);
      },
    });
    const { deps, exits } = makeDeps(api);

    await environmentRename("PRODUCTION", "Prod", { json: true }, deps);
    await environmentRename("env_dev", "Local", { json: true, project: "proj_1" }, deps);

    expect(exits).toEqual([]);
    expect(updated).toEqual([
      { environmentId: "env_prod", name: "Prod" },
      { environmentId: "env_dev", name: "Local" },
    ]);
    expect(jsonOutput()).toEqual({
      id: "env_dev",
      name: "Local",
      projectId: "proj_1",
    });
  });

  test("reports unknown environments and backend conflicts", async () => {
    const api = makeApi();
    const missing = makeDeps(api);
    await environmentRename("nope", "New", { json: true }, missing.deps);
    expect(missing.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({
      error: {
        code: "environment_not_found",
        message: expect.stringContaining("development, production"),
      },
    });

    const conflictApi = makeApi({
      updateEnvironment: async () => {
        throw new ConvexError(
          JSON.stringify({
            code: "RESOURCE_ALREADY_EXISTS",
            message: "Environment already exists",
          }),
        );
      },
    });
    const conflict = makeDeps(conflictApi);
    await environmentRename("production", "development", { json: true }, conflict.deps);
    expect(conflict.exits).toEqual([1]);
    expect(jsonOutput()).toEqual({
      error: { code: "failed", message: "Environment already exists" },
    });
  });
});

describe("environmentDelete", () => {
  test("requires confirmation and deletes with --yes", async () => {
    const deleted: string[] = [];
    const api = makeApi({
      deleteEnvironment: async (environmentId) => {
        deleted.push(environmentId);
      },
    });

    const blocked = makeDeps(api, { isInteractive: () => false });
    await environmentDelete("production", { json: true }, blocked.deps);
    expect(blocked.exits).toEqual([1]);
    expect(deleted).toEqual([]);
    expect(jsonOutput()).toMatchObject({
      error: { code: "invalid_option", message: expect.stringContaining("--yes") },
    });

    const confirmed = makeDeps(api);
    await environmentDelete("production", { json: true, yes: true }, confirmed.deps);
    expect(confirmed.exits).toEqual([]);
    expect(deleted).toEqual(["env_prod"]);
    expect(jsonOutput()).toEqual({
      id: "env_prod",
      name: "production",
      projectId: "proj_cfg",
      deleted: true,
    });
  });

  test("asks interactively and keeps the environment when declined", async () => {
    const deleted: string[] = [];
    const api = makeApi({
      deleteEnvironment: async (environmentId) => {
        deleted.push(environmentId);
      },
    });
    const declined = makeDeps(api, { confirm: async () => false });
    await environmentDelete("development", {}, declined.deps);
    expect(deleted).toEqual([]);
    expect(output.join("\n")).toContain("Cancelled. Nothing was deleted.");
    expect(declined.confirms).toEqual(['Delete environment "development"?']);

    const accepted = makeDeps(api);
    await environmentDelete("development", {}, accepted.deps);
    expect(deleted).toEqual(["env_dev"]);
  });

  test("reports non-empty environments from the backend", async () => {
    const api = makeApi({
      deleteEnvironment: async () => {
        throw new ConvexError(
          JSON.stringify({
            code: "CANNOT_DELETE_NON_EMPTY",
            message: "Cannot delete environment with active secrets.",
          }),
        );
      },
    });
    const { deps, exits } = makeDeps(api);
    await environmentDelete("production", { json: true, yes: true }, deps);
    expect(exits).toEqual([1]);
    expect(jsonOutput()).toEqual({
      error: { code: "failed", message: "Cannot delete environment with active secrets." },
    });
  });
});

describe("registerEnvironmentCommands", () => {
  test("registers create, rename, and delete without clashing with env previews", () => {
    const program = new Command().enablePositionalOptions();
    registerEnvCommands(program);
    registerEnvironmentCommands(program);

    expect(program.commands.map((command) => command.name())).toEqual(["env", "environment"]);
    const environment = program.commands.find((command) => command.name() === "environment")!;
    expect(environment.commands.map((command) => command.name())).toEqual([
      "create",
      "rename",
      "delete",
    ]);
    for (const command of environment.commands) {
      expect(command.options.map((option) => option.long)).toContain("--json");
    }
    expect(
      environment.commands
        .find((command) => command.name() === "delete")!
        .options.map((option) => option.long),
    ).toEqual(expect.arrayContaining(["--yes", "--json", "--project"]));
  });
});
