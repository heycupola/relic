import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  buildRotationPayload,
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  type SerializedKeyPair,
  unwrapAESKeyWithRSA,
  unwrapProjectKey,
} from "@repo/crypto";
import { Command } from "commander";
import { fingerprintPublicKey } from "../lib/access-request";
import {
  type ConsentAction,
  DesktopConsentError,
  needsTerminalMessage,
} from "../lib/desktop-consent";
import type { JsonErrorCode } from "../lib/json";
import type { ResourceApi } from "../lib/resources";
import { plain } from "../lib/ui.capture";
import type { MemberApi } from "./member";
import {
  type OrgApi,
  orgApprove,
  type OrgApproveOptions,
  type OrgCommandDeps,
  orgList,
  orgProjects,
  orgRotate,
  orgRotations,
  orgWaiting,
  type PendingGrant,
  registerOrgCommands,
  selectGrants,
} from "./org";

const PASSWORD = "Synthetic admin password 123!";
const TICKET = "ab".repeat(32);
const REVIEW = { review: true, json: true };
/** How Relic Desktop calls `org approve`. */
const DESKTOP = { desktop: true, stdin: true, json: true };
const ACME = { id: "org_1", name: "Acme", slug: "acme", role: "owner", isAdmin: true };

let admin: SerializedKeyPair;
let alice: SerializedKeyPair;
let bob: SerializedKeyPair;
let output: string[] = [];
let spy: { mockRestore: () => void };

beforeAll(async () => {
  [admin, alice, bob] = await Promise.all([
    createUserKeys(PASSWORD),
    createUserKeys(PASSWORD),
    createUserKeys(PASSWORD),
  ]);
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

function setup(org: Partial<OrgApi>, member: Partial<MemberApi> = {}) {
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
      askText: async () => {
        throw new Error("asked at the terminal");
      },
      isInteractive: () => true,
      isCi: () => false,
      assertDesktopAllowed: () => {},
      readTicket: async () => TICKET,
      requestConsent: async () => {
        throw new Error("asked Relic Desktop");
      },
    },
    hasActiveSession: async () => true,
    resolveProjectId: async () => null,
    confirm: async (message) => {
      confirms.push(message);
      return true;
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
  type Grant = Parameters<OrgApi["grantProjectKeys"]>[0];
  interface State {
    pending?: PendingGrant[];
    typed?: string | null;
    refusal?: Error;
    interactive?: boolean;
    ci?: boolean;
    keys?: boolean;
  }

  let encryptedProjectKey: string;
  let projectKey: CryptoKey;

  beforeAll(async () => {
    ({ encryptedProjectKey, projectKey } = await createProjectKey(admin.publicKey));
  });

  const web = (members: PendingGrant["members"]): PendingGrant => ({
    ...pending(encryptedProjectKey),
    projectId: "proj_2",
    projectName: "Web",
    keyVersion: 7,
    members,
  });
  const aliceRow = () => pending("").members[0]!;
  const bobRow = () => ({
    userId: "user_bob",
    email: "bob@acme.test",
    name: "Bob",
    publicKey: bob.publicKey,
  });
  /** Alice waits in both projects and Bob in one, so three grants are for two people. */
  const two = () => [pending(encryptedProjectKey), web([aliceRow(), bobRow()])];

  /** `events` holds every step that reads from Relic, asks someone or changes something. */
  function approveSetup(state: State = {}) {
    const events: string[] = [];
    const calls: Grant[] = [];
    const questions: string[] = [];
    const consents: Array<{ action: ConsentAction; ticket: string }> = [];
    const { deps, exits, confirms } = setup({
      listPendingKeyGrants: async () => {
        events.push("pending");
        return state.pending ?? [pending(encryptedProjectKey)];
      },
      grantProjectKeys: async (args) => {
        events.push("grant");
        calls.push(args);
        return { granted: args.grants.length };
      },
    });
    const api = deps.api();
    deps.hasActiveSession = async () => {
      events.push("session");
      return true;
    };
    deps.api = () => ({
      ...api,
      getFullUser: async () => {
        events.push("user");
        const user = await api.getFullUser();
        return state.keys === false
          ? { ...user, publicKey: undefined, encryptedPrivateKey: undefined, salt: undefined }
          : user;
      },
    });
    deps.member = {
      ...deps.member,
      isInteractive: () => state.interactive ?? true,
      isCi: () => state.ci ?? false,
      askText: async (message) => {
        events.push("ask");
        questions.push(message);
        return state.typed ?? null;
      },
      readTicket: async () => {
        events.push("ticket");
        return TICKET;
      },
      requestConsent: async (action, ticket) => {
        events.push("consent");
        consents.push({ action, ticket });
        if (state.refusal) throw state.refusal;
      },
    };
    return { deps, exits, confirms, events, calls, questions, consents };
  }

  /** Runs with stderr captured, where a failure at the terminal is printed. */
  async function stderrOf(run: () => Promise<void>): Promise<string> {
    let text = "";
    const stderr = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      text += String(chunk);
      return true;
    });
    try {
      await run();
    } finally {
      stderr.mockRestore();
    }
    return plain(text).replace(/\s+/g, " ");
  }

  // The first sentence of a status line loses its period where the terminal draws the dots.
  const CANCELLED = /Cancelled\.? Nobody got access\.$/;
  const printed = () => output.join(" ").replace(/\s+/g, " ");

  const rawKey = async (key: CryptoKey) =>
    Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64");

  async function opens(wrapped: string, keys: SerializedKeyPair): Promise<boolean> {
    const received = await unwrapAESKeyWithRSA(
      wrapped,
      await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, PASSWORD, keys.salt),
    );
    return (await rawKey(received)) === (await rawKey(projectKey));
  }

  test("--json alone is approval_required and reads nothing, also with --yes", async () => {
    for (const extra of [{}, { yes: true }]) {
      const { deps, exits, events } = approveSetup({ typed: "alice@acme.test" });
      await orgApprove([], { json: true, ...extra }, deps);
      expect(json()).toEqual({
        error: {
          code: "approval_required",
          message:
            "Approving members needs a person. Run this command in a terminal, or confirm it in Relic Desktop.",
        },
      });
      expect(exits).toEqual([1]);
      expect(events).toEqual([]);
    }
  });

  test("refuses a wrong combination of flags and reads nothing", async () => {
    const wrong: Array<[OrgApproveOptions, JsonErrorCode]> = [
      [{ desktop: true, json: true }, "approval_required"],
      [{ stdin: true, json: true }, "invalid_option"],
      [{ review: true, stdin: true, json: true }, "invalid_option"],
      [{ review: true, desktop: true, stdin: true, json: true }, "invalid_option"],
    ];
    for (const [options, code] of wrong) {
      const { deps, exits, events } = approveSetup();
      await orgApprove([], options, deps);
      expect(json().error.code).toBe(code);
      expect(exits).toEqual([1]);
      expect(events).toEqual([]);
    }
  });

  test("a shell without a terminal and CI are refused, also with --yes", async () => {
    for (const state of [{ interactive: false }, { ci: true }]) {
      for (const options of [{}, { yes: true }]) {
        const { deps, exits, events } = approveSetup({ ...state, typed: "alice@acme.test" });
        const stderr = await stderrOf(() => orgApprove([], options, deps));
        expect(stderr).toContain(needsTerminalMessage("Approving members"));
        expect(output).toEqual([]);
        expect(exits).toEqual([1]);
        expect(events).toEqual([]);
      }
    }
  });

  test("--desktop is refused where the app can't be asked, before the ticket is read", async () => {
    const { deps, exits, events } = approveSetup();
    deps.member.assertDesktopAllowed = () => {
      throw new DesktopConsentError("--desktop can't be used in CI.", "invalid_option");
    };
    await orgApprove([], DESKTOP, deps);
    expect(json().error).toEqual({
      code: "invalid_option",
      message: "--desktop can't be used in CI.",
    });
    expect(exits).toEqual([1]);
    expect(events).toEqual([]);
  });

  test("one person gets the project key after their email is typed", async () => {
    const { deps, exits, events, calls, questions } = approveSetup({ typed: "  ALICE@acme.test " });
    await orgApprove([], {}, deps);

    expect(output).toEqual([
      "Api",
      "└─ alice@acme.test  Alice",
      "",
      "They can then decrypt the secrets of these projects.",
      "",
    ]);
    expect(questions).toEqual([
      "Type alice@acme.test to give them the project keys (anything else cancels)",
    ]);
    expect(events).toEqual(["session", "pending", "user", "ask", "grant"]);
    expect(exits).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ projectId: "proj_1", keyVersion: 3 });
    expect(calls[0]!.grants).toHaveLength(1);
    expect(calls[0]!.grants[0]).toMatchObject({
      userId: "user_alice",
      publicKey: alice.publicKey,
    });
    expect(await opens(calls[0]!.grants[0]!.encryptedProjectKey, alice)).toBe(true);
  });

  test("one person in two projects is still confirmed by email", async () => {
    const { deps, calls, questions } = approveSetup({ pending: two(), typed: "alice@acme.test" });
    await orgApprove(["alice@acme.test"], {}, deps);
    expect(questions).toEqual([
      "Type alice@acme.test to give them the project keys (anything else cancels)",
    ]);
    expect(calls.map((call) => call.projectId)).toEqual(["proj_1", "proj_2"]);
  });

  test("several people get the project keys after their number is typed", async () => {
    const { deps, exits, calls, questions } = approveSetup({ pending: two(), typed: " 2 " });
    await orgApprove([], {}, deps);
    expect(questions).toEqual([
      "Type 2 to give these 2 people the project keys (anything else cancels)",
    ]);
    expect(exits).toEqual([]);
    expect(
      calls.map((call) => [call.projectId, call.keyVersion, call.grants.map((g) => g.userId)]),
    ).toEqual([
      ["proj_1", 3, ["user_alice"]],
      ["proj_2", 7, ["user_alice", "user_bob"]],
    ]);
    expect(await opens(calls[1]!.grants[1]!.encryptedProjectKey, bob)).toBe(true);
  });

  test("another answer gives nobody access, also with --yes", async () => {
    const wrong: Array<[PendingGrant[], Array<string | null>]> = [
      [[pending(encryptedProjectKey)], ["bob@acme.test", "yes", "y", "1", "", "  ", null]],
      [two(), ["3", "1", "yes", "alice@acme.test", "", null]],
    ];
    for (const [waiting, answers] of wrong) {
      for (const typed of answers) {
        const { deps, exits, events, confirms } = approveSetup({ pending: waiting, typed });
        await orgApprove([], { yes: true }, deps);
        expect(printed()).toMatch(CANCELLED);
        expect(events).toEqual(["session", "pending", "user", "ask"]);
        expect(confirms).toEqual([]);
        expect(exits).toEqual([]);
        output = [];
      }
    }
  });

  test("draws no control characters from a name, an email or a project", async () => {
    const row = { ...aliceRow(), email: "alice\u202e@acme.test", name: "Al\u001b[2Kice" };
    const { deps, questions } = approveSetup({
      pending: [{ ...pending(encryptedProjectKey), projectName: "Api\u0007", members: [row] }],
    });
    await orgApprove([], {}, deps);
    expect(output.slice(0, 2)).toEqual(["Api?", "└─ alice?@acme.test  Al?[2Kice"]);
    expect(questions[0]).toContain("Type alice?@acme.test to give");
  });

  test("--review prints the action with fingerprints and changes nothing", async () => {
    const { deps, exits, events } = approveSetup({ pending: two(), interactive: false });
    await orgApprove([], REVIEW, deps);
    const [aliceKey, bobKey] = await Promise.all(
      [alice, bob].map((keys) => fingerprintPublicKey(keys.publicKey)),
    );
    const aliceMember = {
      userId: "user_alice",
      email: "alice@acme.test",
      name: "Alice",
      keyFingerprint: aliceKey,
    };
    const bobMember = {
      userId: "user_bob",
      email: "bob@acme.test",
      name: "Bob",
      keyFingerprint: bobKey,
    };
    const action = {
      kind: "org.approve",
      organizationId: "org_1",
      organizationName: "Acme",
      projects: [
        { projectId: "proj_1", projectName: "Api", keyVersion: 3, members: [aliceMember] },
        {
          projectId: "proj_2",
          projectName: "Web",
          keyVersion: 7,
          members: [aliceMember, bobMember],
        },
      ],
    };
    expect(output).toEqual([JSON.stringify({ action }, null, 2)]);
    expect(events).toEqual(["session", "pending", "user"]);
    expect(exits).toEqual([]);
  });

  test("--desktop asks about what --review printed, then grants exactly those members", async () => {
    const review = approveSetup({ pending: two() });
    await orgApprove([], REVIEW, review.deps);
    const reviewed = json().action;

    const { deps, exits, events, calls, consents } = approveSetup({
      pending: two(),
      interactive: false,
    });
    await orgApprove([], DESKTOP, deps);
    expect(consents).toHaveLength(1);
    expect(consents[0]!.ticket).toBe(TICKET);
    expect(JSON.stringify(consents[0]!.action)).toBe(JSON.stringify(reviewed));
    expect(events).toEqual(["ticket", "session", "pending", "user", "consent", "grant", "grant"]);
    const granted = await Promise.all(
      calls.map(async (call) => ({
        projectId: call.projectId,
        keyVersion: call.keyVersion,
        members: await Promise.all(
          call.grants.map(async (grant) => [
            grant.userId,
            await fingerprintPublicKey(grant.publicKey),
          ]),
        ),
      })),
    );
    expect(granted).toEqual(
      reviewed.projects.map(
        (project: {
          projectId: string;
          keyVersion: number;
          members: Array<{ userId: string; keyFingerprint: string }>;
        }) => ({
          projectId: project.projectId,
          keyVersion: project.keyVersion,
          members: project.members.map((member) => [member.userId, member.keyFingerprint]),
        }),
      ),
    );
    expect(await opens(calls[1]!.grants[1]!.encryptedProjectKey, bob)).toBe(true);
    expect(json()).toEqual({
      status: "approved",
      projects: [
        { id: "proj_1", name: "Api", members: ["alice@acme.test"] },
        { id: "proj_2", name: "Web", members: ["alice@acme.test", "bob@acme.test"] },
      ],
    });
    expect(output.join("")).not.toContain(TICKET);
    expect(exits).toEqual([]);
  });

  test("a refusal by Relic Desktop grants nothing and keeps its code", async () => {
    for (const code of [
      "desktop_unavailable",
      "desktop_unsupported",
      "approval_busy",
      "approval_failed",
      "ticket_rejected",
      "review_changed",
    ] as const) {
      const { deps, exits, events } = approveSetup({
        refusal: new DesktopConsentError("The text of the refusal.", code),
      });
      await orgApprove([], DESKTOP, deps);
      expect(json()).toEqual({ error: { code, message: "The text of the refusal." } });
      expect(events).toEqual(["ticket", "session", "pending", "user", "consent"]);
      expect(exits).toEqual([1]);
    }
  });

  test("an account without keys is refused before anyone is asked", async () => {
    for (const options of [REVIEW, DESKTOP]) {
      const { deps, exits, events } = approveSetup({ keys: false });
      await orgApprove([], options, deps);
      expect(json().error.code).toBe("no_keys");
      expect(events.slice(-1)).toEqual(["user"]);
      expect(exits).toEqual([1]);
    }
    const { deps, exits, events } = approveSetup({ keys: false, typed: "alice@acme.test" });
    const stderr = await stderrOf(() => orgApprove([], {}, deps));
    expect(stderr).toContain("No encryption keys found");
    expect(events).toEqual(["session", "pending", "user"]);
    expect(exits).toEqual([1]);
  });

  test("people who aren't ready are refused before anyone is asked", async () => {
    for (const options of [REVIEW, DESKTOP]) {
      const { deps, exits, events } = approveSetup();
      await orgApprove(["alice@acme.test", "new@acme.test"], options, deps);
      expect(json().error).toEqual({
        code: "invalid_option",
        message: "Not ready to approve: new@acme.test. Check relic org waiting.",
      });
      expect(events.slice(-1)).toEqual(["pending"]);
      expect(exits).toEqual([1]);
    }
  });

  test("nobody is asked when nobody is ready", async () => {
    const waiting = [{ ...pending(encryptedProjectKey), members: [pending("").members[1]!] }];
    const results: Array<[OrgApproveOptions, unknown]> = [
      [
        REVIEW,
        {
          action: {
            kind: "org.approve",
            organizationId: "org_1",
            organizationName: "Acme",
            projects: [],
          },
        },
      ],
      [DESKTOP, { status: "approved", projects: [] }],
    ];
    for (const [options, result] of results) {
      const { deps, exits, events } = approveSetup({ pending: waiting });
      await orgApprove([], options, deps);
      expect(json()).toEqual(result);
      expect(events.slice(-1)).toEqual(["pending"]);
      expect(exits).toEqual([]);
    }
    const { deps, exits, events } = approveSetup({ pending: waiting });
    await orgApprove([], {}, deps);
    expect(output.at(-1)).toContain("Nobody is ready to approve");
    expect(events).toEqual(["session", "pending"]);
    expect(exits).toEqual([]);
  });

  test("offers the flags of Relic Desktop and hides --yes", () => {
    const program = new Command();
    registerOrgCommands(program);
    const org = program.commands.find((command) => command.name() === "org")!;
    const approve = org.commands.find((command) => command.name() === "approve")!;
    const flags = approve.options.map((option) => option.long);
    for (const flag of ["--review", "--desktop", "--stdin", "--json", "--yes"]) {
      expect(flags).toContain(flag);
    }
    const help = approve.helpInformation();
    for (const flag of ["--review", "--desktop", "--stdin"]) expect(help).toContain(flag);
    expect(help).not.toContain("--yes");
    const rotate = org.commands.find((command) => command.name() === "rotate")!;
    expect(rotate.helpInformation()).toContain("--yes");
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
    const { deps, exits } = setup({
      listPendingKeyGrants: async () => [pending("unused")],
      listOrganizationProjects: async (id) => {
        asked.push(id);
        return { canAddProjects: true, projects: [WEB] };
      },
    });
    for (const emails of [[], ["alice@acme.test"]]) {
      await orgApprove(emails, { ...DESKTOP, project: "nope" }, deps);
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
  });

  test("an empty --project selects nothing", async () => {
    const { deps, exits } = setup({ listPendingKeyGrants: async () => [pending("a")] });
    for (const project of ["", "  "]) {
      await orgApprove([], { ...DESKTOP, project }, deps);
      expect(json()).toEqual({
        error: { code: "invalid_option", message: "--project needs a name or an ID." },
      });
    }
    expect(exits).toEqual([1, 1]);
  });

  test("a project where nobody waits is still a success with an empty list", async () => {
    const { deps, exits } = setup({
      listPendingKeyGrants: async () => [pending("unused")],
      listOrganizationProjects: async () => ({ canAddProjects: true, projects: [WEB] }),
    });
    for (const project of ["proj_web", "WEB", " Web "]) {
      await orgApprove([], { ...DESKTOP, project }, deps);
      expect(json()).toEqual({ status: "approved", projects: [] });
    }
    await orgApprove([], { project: "Web" }, deps);
    expect(output.at(-1)).toContain("Nobody is ready to approve");
    expect(exits).toEqual([]);
  });

  test("asks for no list of projects when the project has people waiting", async () => {
    const grant = { ...pending("unused"), members: [pending("unused").members[1]!] };
    const { deps, exits } = setup({ listPendingKeyGrants: async () => [grant] });
    await orgApprove([], { ...DESKTOP, project: "api" }, deps);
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
