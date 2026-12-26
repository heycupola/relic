import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  buildRotationPayload,
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  type ProjectKeyGrant,
  type SerializedKeyPair,
  unwrapAESKeyWithRSA,
  unwrapProjectKey,
} from "@repo/crypto";
import type { ResourceApi } from "../lib/resources";
import { plain } from "../lib/ui.capture";
import type { MemberApi } from "./member";
import {
  type OrgApi,
  orgApprove,
  type OrgCommandDeps,
  orgList,
  orgProjects,
  orgRotate,
  orgRotations,
  orgWaiting,
  type PendingGrant,
  selectGrants,
} from "./org";

const PASSWORD = "Synthetic admin password 123!";
const ACME = { id: "org_1", name: "Acme", slug: "acme", role: "owner", isAdmin: true };

let admin: SerializedKeyPair;
let alice: SerializedKeyPair;
let output: string[] = [];
let spy: { mockRestore: () => void };

beforeAll(async () => {
  [admin, alice] = await Promise.all([createUserKeys(PASSWORD), createUserKeys(PASSWORD)]);
});

beforeEach(() => {
  output = [];
  spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    output.push(plain(args.map(String).join(" ")));
  });
});

afterEach(() => spy.mockRestore());

function pending(encryptedProjectKey: string): PendingGrant {
  return {
    projectId: "proj_1",
    projectName: "Api",
    organizationId: ACME.id,
    keyVersion: 3,
    encryptedProjectKey,
    members: [
      { userId: "user_alice", email: "alice@acme.test", name: "Alice", publicKey: alice.publicKey },
      { userId: "user_new", email: "new@acme.test", name: "New", publicKey: null },
    ],
  };
}

function setup(org: Partial<OrgApi>, member: Partial<MemberApi> = {}, confirmResult = true) {
  const exits: number[] = [];
  const confirms: string[] = [];
  const deps: OrgCommandDeps = {
    api: () =>
      ({
        listOrganizations: async () => [ACME],
        getFullUser: async () => ({
          id: "user_admin",
          name: "Admin",
          email: "admin@acme.test",
          hasPro: false,
          ...admin,
        }),
      }) as unknown as ResourceApi,
    org: org as OrgApi,
    member: {
      api: member as MemberApi,
      unlockProjectKey: (key, privateKey, salt) =>
        unwrapProjectKey(key, privateKey, PASSWORD, salt),
      buildRotationPayload,
      sleep: async () => {},
    },
    hasActiveSession: async () => true,
    resolveProjectId: async () => null,
    confirm: async (message) => {
      confirms.push(message);
      return confirmResult;
    },
    isInteractive: () => true,
    env: {},
    exit: async (code) => {
      exits.push(code);
      return undefined as never;
    },
  };
  return { deps, exits, confirms };
}

const json = () => JSON.parse(output.at(-1)!);

describe("org waiting", () => {
  test("lists who can be approved without exposing keys", async () => {
    const { deps } = setup({ listPendingKeyGrants: async () => [pending("wrapped-key")] });
    await orgWaiting({ json: true }, deps);
    expect(json().projects).toEqual([
      {
        id: "proj_1",
        name: "Api",
        members: [
          { email: "alice@acme.test", name: "Alice", canApprove: true },
          { email: "new@acme.test", name: "New", canApprove: false },
        ],
      },
    ]);
    expect(output.join("")).not.toContain("wrapped-key");
  });

  test("prints a table and the next step", async () => {
    const { deps } = setup({ listPendingKeyGrants: async () => [pending("wrapped-key")] });
    await orgWaiting({}, deps);
    expect(output).toEqual([
      "PROJECT  EMAIL            NAME   STATUS",
      "Api      alice@acme.test  Alice  ready to approve",
      "Api      new@acme.test    New    hasn't set a master password",
      "",
      "Give them access with relic org approve",
    ]);
  });
});

describe("org approve", () => {
  test("wraps the project key for members who have their own keys", async () => {
    const { encryptedProjectKey, projectKey } = await createProjectKey(admin.publicKey);
    const calls: Array<{ projectId: string; keyVersion: number; grants: ProjectKeyGrant[] }> = [];
    const { deps, exits } = setup({
      listPendingKeyGrants: async () => [pending(encryptedProjectKey)],
      grantProjectKeys: async (args) => {
        calls.push(args);
        return { granted: args.grants.length };
      },
    });

    await orgApprove([], { yes: true, json: true }, deps);

    expect(exits).toEqual([]);
    expect(json()).toEqual({
      status: "approved",
      projects: [{ id: "proj_1", name: "Api", members: ["alice@acme.test"] }],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ projectId: "proj_1", keyVersion: 3 });
    expect(calls[0]!.grants.map((grant) => grant.userId)).toEqual(["user_alice"]);
    const received = await unwrapAESKeyWithRSA(
      calls[0]!.grants[0]!.encryptedProjectKey,
      await decryptPrivateKeyWithPassword(alice.encryptedPrivateKey, PASSWORD, alice.salt),
    );
    const raw = async (key: CryptoKey) =>
      Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64");
    expect(await raw(received)).toBe(await raw(projectKey));
  });

  test("shows names and stops when declined", async () => {
    const { deps, confirms } = setup(
      { listPendingKeyGrants: async () => [pending("unused")] },
      {},
      false,
    );
    await orgApprove([], {}, deps);
    expect(output.slice(0, 3)).toEqual(["Api", "└─ alice@acme.test  Alice", ""]);
    expect(output.join("\n")).not.toContain("new@acme.test");
    expect(confirms).toHaveLength(1);
    expect(output.at(-1)).toContain("Nobody got access");
  });

  test("requires --yes with --json and rejects people who aren't ready", async () => {
    const { deps, exits } = setup({ listPendingKeyGrants: async () => [pending("unused")] });
    await orgApprove([], { json: true }, deps);
    expect(json().error.code).toBe("invalid_option");
    await orgApprove(["new@acme.test"], { yes: true, json: true }, deps);
    expect(json().error.message).toContain("new@acme.test");
    expect(exits).toEqual([1, 1]);
  });

  const WEB = {
    id: "proj_web",
    name: "Web",
    organizationAccess: "viewer" as const,
    memberCount: 2,
    role: "owner",
    canManage: true,
  };

  test("an unknown --project is project_not_found", async () => {
    const asked: string[] = [];
    const { deps, exits, confirms } = setup({
      listPendingKeyGrants: async () => [pending("unused")],
      listOrganizationProjects: async (id) => {
        asked.push(id);
        return { canAddProjects: true, projects: [WEB] };
      },
    });
    for (const emails of [[], ["alice@acme.test"]]) {
      await orgApprove(emails, { yes: true, json: true, project: "nope" }, deps);
      expect(json()).toEqual({
        error: {
          code: "project_not_found",
          // `plain` drops the backticks.
          message: 'Project "nope" not found. Check relic org projects.',
        },
      });
    }
    expect(exits).toEqual([1, 1]);
    expect(asked).toEqual([ACME.id, ACME.id]);
    expect(confirms).toEqual([]);
  });

  test("an empty --project selects nothing", async () => {
    const { deps, exits, confirms } = setup({ listPendingKeyGrants: async () => [pending("a")] });
    for (const project of ["", "  "]) {
      await orgApprove([], { yes: true, json: true, project }, deps);
      expect(json()).toEqual({
        error: { code: "invalid_option", message: "--project needs a name or an ID." },
      });
    }
    expect(exits).toEqual([1, 1]);
    expect(confirms).toEqual([]);
  });

  test("a project where nobody waits is still a success with an empty list", async () => {
    const { deps, exits } = setup({
      listPendingKeyGrants: async () => [pending("unused")],
      listOrganizationProjects: async () => ({ canAddProjects: true, projects: [WEB] }),
    });
    for (const project of ["proj_web", "WEB", " Web "]) {
      await orgApprove([], { yes: true, json: true, project }, deps);
      expect(json()).toEqual({ status: "approved", projects: [] });
    }
    await orgApprove([], { yes: true, project: "Web" }, deps);
    expect(output.at(-1)).toContain("Nobody is ready to approve");
    expect(exits).toEqual([]);
  });

  test("asks for no list of projects when the project has people waiting", async () => {
    const grant = { ...pending("unused"), members: [pending("unused").members[1]!] };
    const { deps, exits } = setup({ listPendingKeyGrants: async () => [grant] });
    await orgApprove([], { yes: true, json: true, project: "api" }, deps);
    expect(json()).toEqual({ status: "approved", projects: [] });
    expect(exits).toEqual([]);
  });

  test("narrows by project and email", () => {
    const items = [pending("a"), { ...pending("b"), projectId: "proj_2", projectName: "Web" }];
    expect(selectGrants(items, [], "web").map((item) => item.projectId)).toEqual(["proj_2"]);
    expect(selectGrants(items, ["ALICE@acme.test"])).toHaveLength(2);
    expect(selectGrants(items, ["bob@acme.test"])).toEqual([]);
  });
});

describe("org rotate", () => {
  test("finishes a waiting rotation", async () => {
    const { encryptedProjectKey } = await createProjectKey(admin.publicKey);
    const calls: Array<{ pendingRotationId: string; newEncryptedProjectKey: string }> = [];
    const { deps, exits } = setup(
      {
        listPendingKeyRotations: async () => [
          {
            id: "rotation_1",
            projectId: "proj_1",
            projectName: "Api",
            revokedUserEmail: "old@acme.test",
            requestedAt: 0,
          },
        ],
      },
      {
        listMembers: async () => [],
        getFullUser: async () => ({
          id: "user_admin",
          name: "Admin",
          email: "admin@acme.test",
          hasPro: false,
          ...admin,
        }),
        getProject: async () => ({
          id: "proj_1",
          name: "Api",
          slug: "api",
          encryptedProjectKey,
          keyVersion: 1,
          isArchived: false,
          ownerId: "user_admin",
        }),
        listServiceAccounts: async () => [],
        getAllSecretsForProject: async () => [],
        getAllSecretHistoryForProject: async () => [],
        completePendingKeyRotation: async (args) => {
          calls.push(args);
        },
      },
    );

    await orgRotate("api", { yes: true, json: true }, deps);
    expect(exits).toEqual([]);
    expect(json()).toEqual({ status: "rotated", project: { id: "proj_1", name: "Api" } });
    expect(calls[0]!.pendingRotationId).toBe("rotation_1");
    expect(calls[0]!.newEncryptedProjectKey).not.toBe(encryptedProjectKey);

    await orgRotate("web", { yes: true, json: true }, deps);
    expect(json().error.code).toBe("project_not_found");
  });
});

describe("org tables", () => {
  test("lists organizations", async () => {
    const { deps } = setup({});
    await orgList({}, deps);
    expect(output).toEqual(["NAME  SLUG  ROLE   ID", "Acme  acme  owner  org_1"]);
  });

  test("lists projects and says who waits for access", async () => {
    const project = { id: "proj_1", name: "Api", memberCount: 12, canManage: true };
    const { deps } = setup({
      listOrganizationProjects: async () => ({
        canAddProjects: true,
        projects: [
          { ...project, organizationAccess: "viewer", role: "admin" },
          { ...project, id: "proj_2", organizationAccess: "none", role: null },
        ],
      }),
    });
    await orgProjects({}, deps);
    expect(output).toEqual([
      "NAME  YOUR ROLE           EVERY MEMBER  PEOPLE  ID",
      "Api   admin               viewer            12  proj_1",
      "Api   waiting for access  none              12  proj_2",
    ]);
  });

  test("quotes the name of an organization without projects", async () => {
    const { deps } = setup({
      listOrganizationProjects: async () => ({ canAddProjects: true, projects: [] }),
    });
    await orgProjects({}, deps);
    expect(output).toEqual([expect.stringMatching(/^\S No projects in "Acme"$/)]);
  });

  test("lists key rotations and how to finish one", async () => {
    const { deps } = setup({
      listPendingKeyRotations: async () => [
        {
          id: "rotation_1",
          projectId: "proj_1",
          projectName: "Api",
          revokedUserEmail: null,
          requestedAt: 0,
        },
      ],
    });
    await orgRotations({}, deps);
    expect(output).toEqual([
      "PROJECT  REMOVED  SINCE       PROJECT ID",
      "Api      unknown  1970-01-01  proj_1",
      "",
      "Finish one with relic org rotate <project>",
    ]);
  });

  test("is one line when there is nothing to list", async () => {
    const { deps } = setup({ listPendingKeyRotations: async () => [] });
    await orgRotations({}, deps);
    expect(output).toEqual([
      expect.stringMatching(/^\S No project key is waiting for a rotation$/),
    ]);
  });
});
