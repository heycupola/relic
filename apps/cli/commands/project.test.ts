import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthNetworkError } from "@repo/auth";
import { createUserKeys, decryptWithAES, encryptSecret, unwrapProjectKey } from "@repo/crypto";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import type { CreateProjectResult, ProjectListItem } from "../lib/api";
import type { ResourceApi, ResourceCommandDeps } from "../lib/resources";
import { plain } from "../lib/ui.capture";
import {
  projectAccess,
  projectArchive,
  projectCreate,
  projectMove,
  projectRename,
  projectUnarchive,
  registerProjectCommands,
} from "./project";

const PASSWORD = "synthetic-password";
const USER_KEYS = await createUserKeys(PASSWORD);

function project(
  id: string,
  name: string,
  overrides: Partial<ProjectListItem> = {},
): ProjectListItem {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    status: "owned",
    isRestricted: false,
    isArchived: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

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
    unarchiveProject: async () => ({ status: "success" }),
    getProjectEnvironments: async () => [],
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
    resolveProjectId: async (projectId) => projectId ?? "proj_1",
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

/** What a person read, on either stream, without styles or line breaks. */
function said(): string {
  return plain(output.join("\n")).replace(/\s+/g, " ");
}

function jsonOutput(): unknown {
  const text = output.filter((line) => line.trim().startsWith("{")).at(-1)!;
  return JSON.parse(text);
}

describe("projectCreate", () => {
  test("generates and wraps a fresh project key for the user's public key", async () => {
    const keys = USER_KEYS;
    const calls: Array<{ name: string; encryptedProjectKey: string; confirmPayment?: boolean }> =
      [];
    const api = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: true,
        publicKey: keys.publicKey,
        encryptedPrivateKey: keys.encryptedPrivateKey,
        salt: keys.salt,
      }),
      createProject: async (args) => {
        calls.push(args);
        return { status: "success", projectId: "proj_new" };
      },
    });
    const { deps, exits } = makeDeps(api);

    await projectCreate("  My App  ", { json: true }, deps);

    expect(exits).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe("My App");
    expect(calls[0]?.confirmPayment).toBeUndefined();

    // The upload is an AES project key wrapped with the user's RSA public key.
    const projectKey = await unwrapProjectKey(
      calls[0]!.encryptedProjectKey,
      keys.encryptedPrivateKey,
      PASSWORD,
      keys.salt,
    );
    const ciphertext = await encryptSecret(projectKey, "value");
    expect(await decryptWithAES(projectKey, ciphertext)).toBe("value");

    expect(jsonOutput()).toEqual({ id: "proj_new", name: "My App" });
    expect(output.join("\n")).not.toContain(calls[0]!.encryptedProjectKey);
  });

  test("asks before creating a paid project and retries with confirmation", async () => {
    const calls: Array<{ confirmPayment?: boolean }> = [];
    const api = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: true,
        publicKey: USER_KEYS.publicKey,
        encryptedPrivateKey: USER_KEYS.encryptedPrivateKey,
        salt: USER_KEYS.salt,
      }),
      createProject: async (args) => {
        calls.push(args);
        if (args.confirmPayment) return { status: "success", projectId: "proj_paid" };
        return {
          status: "requiresConfirmation",
          balance: 0,
          freeLimit: 5,
          message: "Adding a project costs $5/month.",
        };
      },
    });
    const { deps, exits, confirms } = makeDeps(api);

    await projectCreate("Paid", {}, deps);

    expect(exits).toEqual([]);
    expect(calls.map((call) => call.confirmPayment)).toEqual([undefined, true]);
    expect(confirms).toEqual(["Adding a project costs $5/month."]);
    expect(output.join("\n")).toContain('Created project "Paid"');
  });

  test("requires --yes for paid projects in JSON or non-interactive runs", async () => {
    const calls: unknown[] = [];
    const api = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: true,
        publicKey: USER_KEYS.publicKey,
        encryptedPrivateKey: USER_KEYS.encryptedPrivateKey,
        salt: USER_KEYS.salt,
      }),
      createProject: async (args) => {
        calls.push(args);
        if (args.confirmPayment) return { status: "success", projectId: "proj_paid" };
        return {
          status: "requiresConfirmation",
          balance: 0,
          freeLimit: 5,
          message: "Adding a project costs $5/month.",
        };
      },
    });

    for (const overrides of [
      { isInteractive: () => false },
      {},
    ] as Partial<ResourceCommandDeps>[]) {
      calls.length = 0;
      const { deps, exits } = makeDeps(api, overrides);
      await projectCreate("Paid", { json: true }, deps);
      expect(exits).toEqual([1]);
      expect(calls).toHaveLength(1);
      expect(jsonOutput()).toMatchObject({
        error: {
          code: "invalid_option",
          message: expect.stringContaining("--yes"),
        },
      });
    }

    calls.length = 0;
    const { deps, exits } = makeDeps(api);
    await projectCreate("Paid", { json: true, yes: true }, deps);
    expect(exits).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ confirmPayment: true });
  });

  test("cancels without creating when paid confirmation is declined", async () => {
    const calls: unknown[] = [];
    const api = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: true,
        publicKey: USER_KEYS.publicKey,
        encryptedPrivateKey: USER_KEYS.encryptedPrivateKey,
        salt: USER_KEYS.salt,
      }),
      createProject: async (args) => {
        calls.push(args);
        return {
          status: "requiresConfirmation",
          balance: 0,
          freeLimit: 5,
          message: "Adding a project costs $5/month.",
        };
      },
    });
    const { deps, exits } = makeDeps(api, { confirm: async () => false });

    await projectCreate("Paid", {}, deps);

    expect(exits).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  test("surfaces the upgrade link when the plan limit is reached", async () => {
    const api = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: false,
        publicKey: USER_KEYS.publicKey,
        encryptedPrivateKey: USER_KEYS.encryptedPrivateKey,
        salt: USER_KEYS.salt,
      }),
      createProject: async () => ({
        status: "requiresProPlan",
        checkoutUrl: "https://example.test/upgrade",
        message: "Project limit reached.",
      }),
    });
    const { deps, exits } = makeDeps(api);

    await projectCreate("Another", { json: true }, deps);

    expect(exits).toEqual([1]);
    expect(jsonOutput()).toEqual({
      error: {
        code: "plan_required",
        message: "Project limit reached. Upgrade at: https://example.test/upgrade",
        upgradeUrl: "https://example.test/upgrade",
      },
    });

    output = [];
    await projectCreate("Another", {}, makeDeps(api).deps);
    expect(said()).toContain("Project limit reached. Upgrade at: https://example.test/upgrade");
  });

  /** An API with an account that has keys, whose server answers a creation with `result`. */
  function answering(result: CreateProjectResult): ResourceApi {
    return makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: true,
        publicKey: USER_KEYS.publicKey,
        encryptedPrivateKey: USER_KEYS.encryptedPrivateKey,
        salt: USER_KEYS.salt,
      }),
      createProject: async () => result,
    });
  }

  test("a plan refusal without a link has no upgradeUrl", async () => {
    const api = answering({
      status: "requiresProPlan",
      checkoutUrl: null,
      message: "Project limit reached.",
    });
    await projectCreate("Another", { json: true }, makeDeps(api).deps);
    expect(jsonOutput()).toEqual({
      error: { code: "plan_required", message: "Project limit reached." },
    });
  });

  test("names the payment to confirm, but not once --yes was given", async () => {
    const message = "Adding this project costs $4 per month. Continue?";
    const api = answering({ status: "requiresConfirmation", balance: 0, freeLimit: 5, message });
    await projectCreate("Paid", { json: true }, makeDeps(api).deps);
    expect(jsonOutput()).toEqual({
      error: {
        code: "invalid_option",
        message: `${message} Re-run with --yes to confirm.`,
        confirmation: "payment",
        confirmationMessage: message,
      },
    });

    await projectCreate("Paid", { json: true, yes: true }, makeDeps(api).deps);
    expect(jsonOutput()).toEqual({ error: { code: "invalid_option", message } });

    output = [];
    await projectCreate("Paid", {}, makeDeps(api, { isInteractive: () => false }).deps);
    expect(said()).toContain(`${message} Re-run with --yes to confirm.`);
  });

  test("reports a failed token refresh as a network error", async () => {
    const api = makeApi({
      getFullUser: async () => {
        throw new AuthNetworkError();
      },
    });
    await projectCreate("App", { json: true }, makeDeps(api).deps);
    expect(jsonOutput()).toEqual({
      error: { code: "network", message: "Couldn't reach Relic (network error)." },
    });
  });

  test("requires keys, a session, and a non-empty name", async () => {
    const noKeys = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: false,
      }),
    });
    const noKeysRun = makeDeps(noKeys);
    await projectCreate("App", { json: true }, noKeysRun.deps);
    expect(noKeysRun.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({
      error: { code: "no_keys", message: expect.stringContaining("No encryption keys") },
    });

    const loggedOut = makeDeps(makeApi(), { hasActiveSession: async () => false });
    await projectCreate("App", { json: true }, loggedOut.deps);
    expect(loggedOut.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "not_logged_in" } });

    const tokenRun = makeDeps(makeApi(), { env: { RELIC_API_KEY: "synthetic-key" } });
    await projectCreate("App", { json: true }, tokenRun.deps);
    expect(tokenRun.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "invalid_option" } });

    let called = false;
    const emptyName = makeDeps(
      makeApi({
        createProject: async () => {
          called = true;
          return { status: "success", projectId: "proj_new" };
        },
      }),
    );
    await projectCreate("   ", { json: true }, emptyName.deps);
    expect(emptyName.exits).toEqual([1]);
    expect(called).toBe(false);
    expect(jsonOutput()).toMatchObject({ error: { code: "invalid_option" } });
  });
});

const ACME = { id: "org_1", name: "Acme", slug: "acme", role: "owner", isAdmin: true };
const BETA = { id: "org_2", name: "Beta", slug: "beta", role: "member", isAdmin: false };

describe("organization projects", () => {
  test("creates a project in an organization", async () => {
    const created: Array<Record<string, unknown>> = [];
    const api = makeApi({
      getFullUser: async () => ({
        id: "user_1",
        name: "Test User",
        email: "test@example.com",
        hasPro: false,
        ...USER_KEYS,
      }),
      listOrganizations: async () => [ACME, BETA],
      createProject: async (args) => {
        created.push(args);
        return { status: "success", projectId: "proj_new" };
      },
    });
    const { deps, exits } = makeDeps(api);

    await projectCreate("Api", { org: "acme", access: "editor", json: true }, deps);
    expect(created[0]).toMatchObject({ organizationId: "org_1", organizationAccess: "editor" });
    expect(jsonOutput()).toMatchObject({ organizationId: "org_1", organizationAccess: "editor" });

    await projectCreate("Web", { org: "acme" }, deps);
    expect(said()).toContain(' Created project "Web" in "Acme" (proj_new)');

    await projectCreate("Personal", { json: true }, deps);
    expect(created[2]).not.toHaveProperty("organizationId");
    expect(exits).toEqual([]);

    await projectCreate("Api", { access: "editor", json: true }, deps);
    await projectCreate("Api", { org: "acme", access: "owner", json: true }, deps);
    await projectCreate("Api", { org: "unknown", json: true }, deps);
    expect(exits).toEqual([1, 1, 1]);
    expect(created).toHaveLength(3);
  });

  test("asks before moving a project and needs --org when there is a choice", async () => {
    const moved: unknown[] = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api")],
      listOrganizations: async () => [ACME, BETA],
      moveProjectToOrganization: async (args) => {
        moved.push(args);
      },
    });
    const { deps, exits, confirms } = makeDeps(api);

    await projectMove("api", { yes: true, json: true }, deps);
    expect(exits).toEqual([1]);
    expect(moved).toEqual([]);

    await projectMove("api", { org: "Acme" }, deps);
    expect(confirms[0]).toContain("can't move it back");
    expect(moved).toEqual([
      { projectId: "proj_1", organizationId: "org_1", organizationAccess: "none" },
    ]);
    expect(said()).toContain(' Moved "Api" to "Acme" ');
    expect(said()).toContain(" Organization admins and the members you add can open it. ");
  });

  test("lets an admin manage a project someone else owns", async () => {
    const updated: unknown[] = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Personal")],
      listSharedProjects: async () => [
        project("proj_2", "Api", { status: "shared", organizationId: "org_1", canManage: true }),
      ],
      updateProject: async (args) => {
        updated.push(args);
      },
    });
    const { deps, exits } = makeDeps(api);

    await projectAccess("api", "viewer", { json: true }, deps);
    expect(updated).toEqual([{ projectId: "proj_2", organizationAccess: "viewer" }]);
    await projectAccess("personal", "viewer", { json: true }, deps);
    expect(exits).toEqual([1]);
  });
});

describe("projectRename", () => {
  test("resolves a project by name or slug and renames it", async () => {
    const updated: Array<{ projectId: string; name?: string }> = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api"), project("proj_2", "Web App")],
      updateProject: async (args) => {
        updated.push(args);
      },
    });
    const { deps, exits } = makeDeps(api);

    await projectRename("web app", "  Website  ", { json: true }, deps);
    await projectRename("proj_1", "Backend", { json: true }, deps);

    expect(exits).toEqual([]);
    expect(updated).toEqual([
      { projectId: "proj_2", name: "Website" },
      { projectId: "proj_1", name: "Backend" },
    ]);
    expect(jsonOutput()).toEqual({ id: "proj_1", name: "Backend" });
  });

  test("reports missing, shared, and ambiguous projects", async () => {
    const api = makeApi({
      listProjects: async () => [
        project("proj_1", "Api"),
        project("proj_2", "api", { slug: "api-2", isArchived: true }),
      ],
      listSharedProjects: async () => [
        project("proj_shared", "Shared", { status: "shared", canManage: false }),
      ],
    });
    let updateCalls = 0;
    api.updateProject = async () => {
      updateCalls++;
    };

    const ambiguous = makeDeps(api);
    await projectRename("API", "New", { json: true }, ambiguous.deps);
    expect(ambiguous.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({
      error: { code: "invalid_option", message: expect.stringContaining("Multiple projects") },
    });

    const missing = makeDeps(api);
    await projectRename("Nope", "New", { json: true }, missing.deps);
    expect(missing.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({ error: { code: "project_not_found" } });

    const shared = makeDeps(api);
    await projectRename("Shared", "New", { json: true }, shared.deps);
    expect(shared.exits).toEqual([1]);
    expect(jsonOutput()).toMatchObject({
      error: {
        code: "permission_denied",
        message:
          'Project "Shared" is shared with you. Only the project owner or an organization admin can change it.',
      },
    });
    expect(updateCalls).toBe(0);
  });

  test("maps backend errors to JSON error codes", async () => {
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api")],
      updateProject: async () => {
        throw new ConvexError(
          JSON.stringify({ code: "RESOURCE_ALREADY_EXISTS", message: "Already exists" }),
        );
      },
    });
    const { deps, exits } = makeDeps(api);
    await projectRename("Api", "Taken", { json: true }, deps);
    expect(exits).toEqual([1]);
    expect(jsonOutput()).toEqual({
      error: { code: "failed", message: "Already exists" },
    });
  });
});

describe("projectArchive", () => {
  test("requires confirmation and archives with --yes", async () => {
    const archived: string[] = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api")],
      archiveProject: async (projectId) => {
        archived.push(projectId);
      },
    });

    const blocked = makeDeps(api, { isInteractive: () => false });
    await projectArchive("Api", { json: true }, blocked.deps);
    expect(blocked.exits).toEqual([1]);
    expect(archived).toEqual([]);
    expect(jsonOutput()).toMatchObject({
      error: { code: "invalid_option", message: expect.stringContaining("--yes") },
    });

    const confirmed = makeDeps(api);
    await projectArchive("Api", { json: true, yes: true }, confirmed.deps);
    expect(confirmed.exits).toEqual([]);
    expect(archived).toEqual(["proj_1"]);
    expect(jsonOutput()).toEqual({ id: "proj_1", name: "Api", isArchived: true });
  });

  test("asks interactively and does nothing when declined", async () => {
    const archived: string[] = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api")],
      archiveProject: async (projectId) => {
        archived.push(projectId);
      },
    });
    const declined = makeDeps(api, { confirm: async () => false });
    await projectArchive("proj_1", {}, declined.deps);
    expect(archived).toEqual([]);
    expect(declined.confirms).toEqual(['Archive project "Api"?']);
    expect(said()).toContain(" Nothing was archived.");

    const accepted = makeDeps(api);
    await projectArchive("proj_1", {}, accepted.deps);
    expect(archived).toEqual(["proj_1"]);
    expect(said()).toContain(' Archived project "Api"');
  });
});

describe("projectUnarchive", () => {
  const PAID = "Unarchiving this project adds a paid project ($2/month). Confirm to proceed.";

  /** An API whose one archived project becomes a paid one. */
  function paidApi() {
    const calls: Array<{ projectId: string; confirmPayment?: boolean }> = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api", { isArchived: true })],
      unarchiveProject: async (args) => {
        calls.push(args);
        if (args.confirmPayment) return { status: "success" };
        return { status: "requiresConfirmation", balance: 0, freeLimit: 5, message: PAID };
      },
    });
    return { api, calls };
  }

  test("unarchives without a question when nothing is paid", async () => {
    const calls: unknown[] = [];
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api", { isArchived: true })],
      unarchiveProject: async (args) => {
        calls.push(args);
        return { status: "success" };
      },
    });
    const { deps, exits, confirms } = makeDeps(api, { isInteractive: () => false });

    await projectUnarchive("api", { json: true }, deps);
    expect(JSON.parse(output.splice(0).join("\n"))).toEqual({
      id: "proj_1",
      name: "Api",
      isArchived: false,
    });

    await projectUnarchive("api", {}, deps);
    expect(said()).toContain(' Unarchived project "Api"');
    expect(calls).toEqual([{ projectId: "proj_1" }, { projectId: "proj_1" }]);
    expect(confirms).toEqual([]);
    expect(exits).toEqual([]);
  });

  test("needs --yes for a paid project in JSON mode or without a terminal", async () => {
    const { api, calls } = paidApi();
    const { deps, exits } = makeDeps(api);
    await projectUnarchive("Api", { json: true }, deps);
    expect(JSON.parse(output.splice(0).join("\n"))).toEqual({
      error: {
        code: "invalid_option",
        message: `${PAID} Re-run with --yes to confirm.`,
        confirmation: "payment",
        confirmationMessage: PAID,
      },
    });
    expect(exits).toEqual([1]);

    const piped = makeDeps(api, { isInteractive: () => false });
    await projectUnarchive("Api", {}, piped.deps);
    expect(said()).toContain("Re-run with --yes to confirm.");
    expect(piped.exits).toEqual([1]);
    expect(piped.confirms).toEqual([]);
    expect(calls).toEqual([{ projectId: "proj_1" }, { projectId: "proj_1" }]);
  });

  test("--yes confirms the payment on the first call", async () => {
    const { api, calls } = paidApi();
    const { deps, exits } = makeDeps(api);
    await projectUnarchive("Api", { json: true, yes: true }, deps);
    expect(calls).toEqual([{ projectId: "proj_1", confirmPayment: true }]);
    expect(jsonOutput()).toEqual({ id: "proj_1", name: "Api", isArchived: false });
    expect(exits).toEqual([]);
  });

  test("asks at a terminal, then calls again", async () => {
    const { api, calls } = paidApi();
    const declined = makeDeps(api, { confirm: async () => false });
    await projectUnarchive("Api", {}, declined.deps);
    expect(declined.confirms).toEqual([PAID]);
    expect(calls).toHaveLength(1);
    expect(said()).toContain(" Nothing was unarchived.");

    calls.length = 0;
    await projectUnarchive("Api", {}, makeDeps(api).deps);
    expect(calls.map((call) => call.confirmPayment)).toEqual([undefined, true]);
    expect(said()).toContain(' Unarchived project "Api"');
  });

  test("passes on a refusal of the server", async () => {
    const api = makeApi({
      listProjects: async () => [project("proj_1", "Api")],
      unarchiveProject: async () => {
        throw new ConvexError({ code: "INVALID_OPERATION", message: "Project is not archived" });
      },
    });
    const { deps, exits } = makeDeps(api);
    await projectUnarchive("Api", { json: true }, deps);
    expect(JSON.parse(output.join("\n"))).toEqual({
      error: { code: "failed", message: "Project is not archived" },
    });
    expect(exits).toEqual([1]);
  });
});

describe("registerProjectCommands", () => {
  test("registers its subcommands without clashing with projects", () => {
    const program = new Command().enablePositionalOptions();
    program.command("projects");
    registerProjectCommands(program);

    expect(program.commands.map((command) => command.name())).toEqual(["projects", "project"]);
    const project = program.commands.find((command) => command.name() === "project")!;
    expect(project.commands.map((command) => command.name())).toEqual([
      "create",
      "rename",
      "move",
      "access",
      "archive",
      "unarchive",
    ]);
    for (const command of project.commands) {
      expect(command.options.map((option) => option.long)).toContain("--json");
    }
    expect(
      project.commands.find((command) => command.name() === "archive")!.options.map((o) => o.long),
    ).toEqual(expect.arrayContaining(["--yes", "--json"]));
  });
});

describe("through the real parser", () => {
  async function runCli(args: string[]) {
    const home = await mkdtemp(join(tmpdir(), "relic-project-cmd-"));
    try {
      // The environment is built from nothing, so the CI variables of a workflow stay out of it.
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
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      return { exitCode: child.exitCode, json: JSON.parse(child.stdout.toString()) };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each([["project unarchive x --json", "not_logged_in"]])(
    "relic %s fails with %s",
    async (line, code) => {
      const { exitCode, json } = await runCli(line.split(" "));
      expect(exitCode).toBe(1);
      expect(json).toEqual({ error: { code, message: expect.any(String) } });
    },
    30_000,
  );
});
