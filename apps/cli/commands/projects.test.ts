import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import { ConvexError } from "convex/values";
import * as apiModule from "../lib/api";
import type { Project, ProjectListItem } from "../lib/api";
import { NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import { loadProjectTree, type ProjectTreeApi } from "../lib/projects";
import * as telemetryModule from "../lib/telemetry";
import { capturePrinter, plain } from "../lib/ui.capture";
import projects, { renderProjectTree, toProjectsJson } from "./projects";

function project(id: string, name: string): ProjectListItem {
  return {
    id,
    name,
    slug: name.toLowerCase(),
    status: "owned",
    isRestricted: false,
    isArchived: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

const fakeApi: ProjectTreeApi = {
  getProject: async () => {
    throw new Error("only a project with an organization needs this request");
  },
  listProjects: async () => [project("proj_1", "Api")],
  listSharedProjects: async () => [project("proj_2", "Shared")],
  getProjectEnvironments: async (projectId: string) => [
    { id: `${projectId}_dev`, name: "development", projectId, color: "green" },
  ],
  getEnvironmentData: async (environmentId: string) => ({
    folders: [{ id: `${environmentId}_db`, name: "database", environmentId }],
    secrets: [
      {
        id: "s1",
        key: "DATABASE_URL",
        encryptedValue: "ciphertext",
        environmentId,
        valueType: "string" as const,
        scope: "server" as const,
      },
    ],
  }),
};

describe("loadProjectTree", () => {
  test("loads owned and shared projects with environments and folders", async () => {
    const projects = await loadProjectTree(fakeApi);
    expect(projects.map((p) => [p.id, p.isShared])).toEqual([
      ["proj_1", false],
      ["proj_2", true],
    ]);
    expect(projects[0]?.environments[0]?.folders[0]?.name).toBe("database");
  });

  test("filters to a single project", async () => {
    const projects = await loadProjectTree(fakeApi, undefined, "proj_2");
    expect(projects.map((p) => p.id)).toEqual(["proj_2"]);
  });
});

describe("toProjectsJson", () => {
  test("exposes structure only, never secrets", async () => {
    const json = toProjectsJson(await loadProjectTree(fakeApi, undefined, "proj_1"));
    expect(json).toEqual([
      {
        id: "proj_1",
        name: "Api",
        slug: "api",
        isShared: false,
        isArchived: false,
        organization: null,
        canEdit: true,
        canManage: true,
        isRestricted: false,
        organizationAccess: null,
        environments: [
          {
            id: "proj_1_dev",
            name: "development",
            color: "green",
            isProtected: false,
            rotateEveryDays: null,
            folders: [{ id: "proj_1_dev_db", name: "database" }],
          },
        ],
      },
    ]);
    expect(JSON.stringify(json)).not.toContain("ciphertext");
    expect(JSON.stringify(json)).not.toContain("DATABASE_URL");
  });
});

const orgProject = (id: string): ProjectListItem => ({
  ...project(id, "Billing"),
  organizationId: "org_1",
  organizationName: "Acme",
});

const details = (organizationAccess: Project["organizationAccess"]) =>
  ({ organizationAccess }) as Project;

describe("loadProjectTree with failures", () => {
  test("asks for the organization access once for each organization project", async () => {
    const asked: string[] = [];
    const tree = await loadProjectTree({
      ...fakeApi,
      listProjects: async () => [project("proj_1", "Api"), orgProject("proj_3")],
      getProject: async (id) => {
        asked.push(id);
        return details("viewer");
      },
    });

    expect(asked).toEqual(["proj_3"]);
    expect(tree.map((p) => p.organizationAccess)).toEqual([null, "viewer", null]);
  });

  test("a failure of one project sets its loadError and keeps the rest", async () => {
    const tree = await loadProjectTree({
      ...fakeApi,
      listProjects: async () => [
        project("no_envs", "A"),
        project("no_folders", "B"),
        orgProject("no_details"),
      ],
      getProject: async () => {
        throw new Error("details failed");
      },
      getProjectEnvironments: async (id) => {
        if (id === "no_envs") {
          throw new ConvexError({ code: "PLAN_LIMIT", message: "This project is locked" });
        }
        return fakeApi.getProjectEnvironments(id);
      },
      getEnvironmentData: async (id) => {
        if (id === "no_folders_dev") throw new Error("folders failed");
        return fakeApi.getEnvironmentData(id);
      },
    });

    expect(tree.map((p) => [p.id, p.loadError, p.environments.length])).toEqual([
      ["no_envs", "This project is locked", 0],
      ["no_folders", "folders failed", 1],
      ["no_details", "details failed", 1],
      ["proj_2", undefined, 1],
    ]);
    expect(tree[1]?.environments[0]?.folders).toEqual([]);
    expect(tree[2]?.environments[0]?.folders).toHaveLength(1);
    const json = toProjectsJson(tree);
    expect(json[2]).toMatchObject({ organizationAccess: null, loadError: "details failed" });
    expect(json[3]).not.toHaveProperty("loadError");
  });

  test("an archived or restricted project that is refused has no loadError", async () => {
    const asked: string[] = [];
    const refuse = async (): Promise<never> => {
      throw new ConvexError({ code: "PROJECT_INACCESSIBLE", message: "This project is archived" });
    };
    const tree = await loadProjectTree({
      ...fakeApi,
      listProjects: async () => [{ ...orgProject("archived"), isArchived: true }],
      listSharedProjects: async () => [{ ...project("locked", "Locked"), isRestricted: true }],
      getProject: async (id) => {
        asked.push(id);
        return refuse();
      },
      getProjectEnvironments: async (id) =>
        id === "locked" ? refuse() : fakeApi.getProjectEnvironments(id),
      getEnvironmentData: refuse,
    });

    expect(asked).toEqual([]);
    expect(tree.map((p) => [p.id, p.loadError, p.environments.length])).toEqual([
      ["archived", undefined, 1],
      ["locked", undefined, 0],
    ]);
    expect(tree[0]?.environments[0]?.folders).toEqual([]);
    expect(tree[0]?.organizationAccess).toBeNull();
  });

  test.each(["getProject", "getProjectEnvironments", "getEnvironmentData"] as const)(
    "an unreachable server in %s fails the whole load",
    async (request) => {
      const load = loadProjectTree({
        ...fakeApi,
        listProjects: async () => [orgProject("proj_3")],
        getProject: async () => details("none"),
        [request]: async () => {
          throw new apiModule.NetworkError("Couldn't reach Relic.");
        },
      });
      await expect(load).rejects.toThrow("Couldn't reach Relic.");
    },
  );
});

describe("relic projects", () => {
  const spies: Array<{ mockRestore: () => void }> = [];
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  async function run(api: Partial<ProjectTreeApi>, json: boolean) {
    const log = spyOn(console, "log").mockImplementation(() => {});
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = spyOn(telemetryModule, "exitWithTelemetry").mockImplementation(async (code) => {
      throw new Error(`exit ${code}`);
    });
    const session = { isValid: true, isExpired: false };
    spies.push(
      log,
      stderr,
      exit,
      spyOn(auth, "validateSession").mockResolvedValue(
        session as Awaited<ReturnType<typeof auth.validateSession>>,
      ),
      spyOn(apiModule, "getApi").mockReturnValue({
        ...fakeApi,
        ...api,
      } as unknown as apiModule.ProtectedApi),
    );
    const failed = await projects({ json }).then(
      () => null,
      (err: Error) => err.message,
    );
    return {
      failed,
      stdout: log.mock.calls.map((call) => String(call[0])).join("\n"),
      stderr: plain(stderr.mock.calls.map((call) => String(call[0])).join("")),
    };
  }

  test("--json prints every field in order", async () => {
    const { failed, stdout, stderr } = await run(
      {
        listProjects: async () => [],
        listSharedProjects: async () => [
          { ...orgProject("proj_3"), isRestricted: true, canEdit: true, canManage: false },
        ],
        getProject: async () => details("editor"),
        getProjectEnvironments: async (projectId) => [
          { id: "env_1", name: "production", projectId, isProtected: true, rotateEveryDays: 90 },
        ],
      },
      true,
    );

    expect(failed).toBeNull();
    expect(stderr).toBe("");
    expect(stdout).toBe(
      JSON.stringify(
        [
          {
            id: "proj_3",
            name: "Billing",
            slug: "billing",
            isShared: true,
            isArchived: false,
            organization: { id: "org_1", name: "Acme" },
            canEdit: true,
            canManage: false,
            isRestricted: true,
            organizationAccess: "editor",
            environments: [
              {
                id: "env_1",
                name: "production",
                color: null,
                isProtected: true,
                rotateEveryDays: 90,
                folders: [{ id: "env_1_db", name: "database" }],
              },
            ],
          },
        ],
        null,
        2,
      ),
    );
  });

  test("--json reports a lost server and a lost session as the whole result", async () => {
    const network = await run(
      {
        getProjectEnvironments: async () => {
          throw new apiModule.NetworkError("Couldn't reach Relic.");
        },
      },
      true,
    );
    expect(network.failed).toBe("exit 1");
    expect(network.stderr).toBe("");
    expect(JSON.parse(network.stdout)).toEqual({
      error: { code: "network", message: "Couldn't reach Relic." },
    });
    for (const spy of spies.splice(0)) spy.mockRestore();

    const session = await run(
      {
        getEnvironmentData: async () => {
          throw new ConvexError({ code: "UNAUTHORIZED", message: "Unauthorized" });
        },
      },
      true,
    );
    expect(session.failed).toBe("exit 1");
    expect(JSON.parse(session.stdout)).toEqual({
      error: { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE },
    });
  });

  test("text mode fails on a lost server and draws a partly loaded project as before", async () => {
    const network = await run(
      {
        getEnvironmentData: async () => {
          throw new apiModule.NetworkError("Couldn't reach Relic.");
        },
      },
      false,
    );
    expect(network.failed).toBe("exit 1");
    expect(network.stdout).toBe("");
    expect(network.stderr).toContain("Couldn't reach Relic.");
    for (const spy of spies.splice(0)) spy.mockRestore();

    const partial = await run(
      {
        listSharedProjects: async () => [],
        getEnvironmentData: async () => {
          throw new Error("folders failed");
        },
      },
      false,
    );
    expect(partial.failed).toBeNull();
    expect(plain(partial.stdout)).toBe("Api\n└─ development");
    expect(partial.stderr).not.toContain("folders failed");
  });
});

describe("renderProjectTree", () => {
  test("draws one tree for each project and says which are shared", async () => {
    const { lines, to } = capturePrinter();
    renderProjectTree(await loadProjectTree(fakeApi), to);

    expect(lines).toEqual([
      "Api",
      "└─ development",
      "   └─ database/",
      "",
      "Shared  shared",
      "└─ development",
      "   └─ database/",
    ]);
    expect(lines.join("\n")).not.toContain("DATABASE_URL");
  });

  test("names the organization in place of shared, and marks an archived project", () => {
    const { lines, to } = capturePrinter();
    renderProjectTree(
      [
        {
          ...project("proj_3", "Billing"),
          isShared: true,
          isArchived: true,
          organizationName: "Acme",
          environments: [],
        },
      ],
      to,
    );

    expect(lines).toEqual(["Billing  Acme, archived"]);
  });

  test("says how to create the first project", () => {
    const { lines, to } = capturePrinter();
    renderProjectTree([], to);

    expect(lines).toEqual([
      expect.stringMatching(
        /^\S No projects yet\. Run relic to open the terminal UI and create one\.$/,
      ),
    ]);
  });
});
