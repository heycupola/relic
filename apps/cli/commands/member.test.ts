import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { AuthNetworkError } from "@repo/auth";
import {
  buildRotationPayload,
  createProjectKey,
  createServiceAccountKeys,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  decryptSecret,
  encryptSecret,
  generateAESKey,
  unwrapAESKeyWithRSA,
  unwrapProjectKey,
  unwrapProjectKeyWithServiceToken,
  wrapProjectKeyFor,
  type RotationPayload,
  type SerializedKeyPair,
} from "@repo/crypto";
import { Command, CommanderError } from "commander";
import { ConvexError } from "convex/values";
import type { ServiceAccount } from "../lib/api";
import { NO_PASSWORD_MESSAGE } from "../lib/cli";
import { fingerprintPublicKey, formatFingerprint } from "../lib/access-request";
import { ProjectKeyError } from "../lib/crypto";
import {
  assertDesktopAllowed,
  type ConsentAction,
  DesktopConsentError,
  needsTerminalMessage,
} from "../lib/desktop-consent";
import type { JsonErrorCode, JsonErrorDetails } from "../lib/json";
import { capturePrinter, plain as unstyled } from "../lib/ui.capture";
import {
  buildMemberListJson,
  type MemberApi,
  type MemberDeps,
  type MemberHandlers,
  type MemberRecord,
  memberAdd,
  type MemberAddOptions,
  memberAllow,
  memberAllowed,
  memberDisallow,
  memberList,
  memberRemove,
  memberRole,
  prepareRotation,
  registerMemberCommands,
  renderAllowedLookups,
  renderMemberAddReview,
  renderMemberList,
  resolveMember,
  type ShareProjectResult,
} from "./member";

const PASSWORD = "Synthetic owner password 123!";
const SA_TOKEN = "relic_sa_test_token";
const PROJECT_ID = "project_1";
const TICKET = "ab".repeat(32);
const NOBODY_FOUND =
  "No account that you can share with has this email. Its owner first has to run `relic member allow owner@example.com`.";
/** How Relic Desktop calls `member add`. */
const DESKTOP = { desktop: true, stdin: true, json: true };

class ExitError extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

async function rawKey(key: CryptoKey): Promise<string> {
  return Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64");
}

async function makeUser(): Promise<{ keys: SerializedKeyPair; privateKey: CryptoKey }> {
  const keys = await createUserKeys(PASSWORD);
  const privateKey = await decryptPrivateKeyWithPassword(
    keys.encryptedPrivateKey,
    PASSWORD,
    keys.salt,
  );
  return { keys, privateKey };
}

let owner: Awaited<ReturnType<typeof makeUser>>;
let alice: Awaited<ReturnType<typeof makeUser>>;
let bob: Awaited<ReturnType<typeof makeUser>>;
let serviceAccountKeys: SerializedKeyPair;

beforeAll(async () => {
  [owner, alice, bob, serviceAccountKeys] = await Promise.all([
    makeUser(),
    makeUser(),
    makeUser(),
    createServiceAccountKeys(SA_TOKEN),
  ]);
});

function ownerFullUser() {
  return {
    id: "user_owner",
    name: "Owner",
    email: "owner@example.com",
    hasPro: true,
    publicKey: owner.keys.publicKey,
    encryptedPrivateKey: owner.keys.encryptedPrivateKey,
    salt: owner.keys.salt,
  };
}

function project(encryptedProjectKey: string) {
  return {
    id: PROJECT_ID,
    name: "App",
    slug: "app",
    encryptedProjectKey,
    keyVersion: 1,
    isArchived: false,
    ownerId: "user_owner",
  };
}

function member(
  overrides: Partial<MemberRecord> & Pick<MemberRecord, "id" | "email">,
): MemberRecord {
  return {
    name: overrides.email,
    publicKey: null,
    sharedAt: Date.UTC(2026, 11, 21),
    ...overrides,
  };
}

function makeApi(overrides: Partial<MemberApi> = {}): MemberApi {
  const unexpected = (name: string) => () => {
    throw new Error(`unexpected api call: ${name}`);
  };
  return {
    listMembers: async () => [],
    getShareLimits: unexpected("getShareLimits"),
    getProPlan: unexpected("getProPlan"),
    getUserPublicKeyByEmail: unexpected("getUserPublicKeyByEmail"),
    getFullUser: unexpected("getFullUser"),
    getProject: unexpected("getProject"),
    shareProject: unexpected("shareProject"),
    revokeShare: unexpected("revokeShare"),
    setShareRole: unexpected("setShareRole"),
    revokeShareWithRotation: unexpected("revokeShareWithRotation"),
    completePendingKeyRotation: unexpected("completePendingKeyRotation"),
    listServiceAccounts: unexpected("listServiceAccounts"),
    getAllSecretsForProject: unexpected("getAllSecretsForProject"),
    getAllSecretHistoryForProject: unexpected("getAllSecretHistoryForProject"),
    allowKeyLookup: unexpected("allowKeyLookup"),
    disallowKeyLookup: unexpected("disallowKeyLookup"),
    listAllowedKeyLookups: unexpected("listAllowedKeyLookups"),
    ...overrides,
  };
}

function makeDeps(
  api: MemberApi,
  overrides: Partial<MemberDeps> & {
    interactive?: boolean;
    confirmResult?: boolean;
    typed?: string | null;
  } = {},
) {
  const exits: number[] = [];
  const sleeps: number[] = [];
  const confirmations: string[] = [];
  const questions: string[] = [];
  const consents: Array<{ action: ConsentAction; ticket: string }> = [];
  const { interactive = false, confirmResult = false, typed = null, ...rest } = overrides;
  const deps: MemberDeps = {
    api,
    hasSession: async () => true,
    resolveProjectId: async () => PROJECT_ID,
    unlockProjectKey: (encryptedProjectKey, encryptedPrivateKey, salt) =>
      unwrapProjectKey(encryptedProjectKey, encryptedPrivateKey, PASSWORD, salt),
    wrapProjectKeyFor,
    buildRotationPayload,
    confirm: async (message) => {
      confirmations.push(message);
      return confirmResult;
    },
    askText: async (message) => {
      questions.push(message);
      return typed;
    },
    isInteractive: () => interactive,
    isCi: () => false,
    assertDesktopAllowed: () => {},
    readTicket: async () => TICKET,
    requestConsent: async (action, ticket) => {
      consents.push({ action, ticket });
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    exit: async (code) => {
      exits.push(code);
      throw new ExitError(code);
    },
    ...rest,
  };
  return { deps, exits, sleeps, confirmations, questions, consents };
}

async function captureJson(fn: () => Promise<void>): Promise<unknown> {
  const logs: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  try {
    await fn();
  } finally {
    spy.mockRestore();
  }
  expect(logs).toHaveLength(1);
  return JSON.parse(logs[0]!);
}

async function captureJsonFailure(fn: () => Promise<void>): Promise<{
  code: number;
  payload: { error: JsonErrorDetails & { code: string; message: string } };
}> {
  const logs: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  const error = await fn().then(
    () => {
      throw new Error("expected command to fail");
    },
    (err: unknown) => err,
  );
  spy.mockRestore();
  expect(error).toBeInstanceOf(ExitError);
  expect(logs).toHaveLength(1);
  return {
    code: (error as ExitError).code,
    payload: JSON.parse(logs[0]!),
  };
}

function setupCli() {
  const calls: Array<[keyof MemberHandlers, ...unknown[]]> = [];
  const handlers: MemberHandlers = {
    list: async (options) => {
      calls.push(["list", options]);
    },
    add: async (email, options) => {
      calls.push(["add", email, options]);
    },
    role: async (identifier, role, options) => {
      calls.push(["role", identifier, role, options]);
    },
    remove: async (identifier, options) => {
      calls.push(["remove", identifier, options]);
    },
    allow: async (email, options) => {
      calls.push(["allow", email, options]);
    },
    allowed: async (options) => {
      calls.push(["allowed", options]);
    },
    disallow: async (email, options) => {
      calls.push(["disallow", email, options]);
    },
  };
  const program = new Command()
    .name("relic")
    .enablePositionalOptions()
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} });
  registerMemberCommands(program, handlers);
  const parse = (...argv: string[]) => program.parseAsync(argv, { from: "user" });
  return { calls, program, parse };
}

function plain(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

describe("member command parsing", () => {
  test("registers every member command", () => {
    const { program } = setupCli();
    const member = program.commands.find((cmd) => cmd.name() === "member");
    expect(member?.commands.map((cmd) => cmd.name())).toEqual([
      "list",
      "add",
      "role",
      "remove",
      "allow",
      "allowed",
      "disallow",
    ]);
  });

  test("parses list, add and remove options", async () => {
    const { calls, parse } = setupCli();
    await parse("member", "list", "--json", "-p", "proj_1");
    await parse("member", "add", "alice@example.com", "--yes", "--json");
    await parse("member", "add", "alice@example.com", "--review", "--json");
    await parse("member", "add", "alice@example.com", "--desktop", "--stdin", "--json");
    await parse("member", "remove", "share_1", "--yes", "--no-rotate", "--json", "-p", "proj_1");
    await parse("member", "remove", "alice@example.com");
    expect(plain(calls)).toEqual([
      ["list", { project: "proj_1", json: true }],
      ["add", "alice@example.com", { yes: true, json: true }],
      ["add", "alice@example.com", { review: true, json: true }],
      ["add", "alice@example.com", { desktop: true, stdin: true, json: true }],
      ["remove", "share_1", { yes: true, rotate: false, json: true, project: "proj_1" }],
      ["remove", "alice@example.com", { rotate: true }],
    ]);
  });

  test("parses allow, allowed and disallow", async () => {
    const { calls, parse } = setupCli();
    await parse("member", "allow", "alice@example.com");
    await parse("member", "allowed", "--json");
    await parse("member", "disallow", "alice@example.com", "--json");
    expect(plain(calls)).toEqual([
      ["allow", "alice@example.com", {}],
      ["allowed", { json: true }],
      ["disallow", "alice@example.com", { json: true }],
    ]);
  });

  test("requires an email or member identifier", async () => {
    const { parse } = setupCli();
    for (const argv of [
      ["member", "add"],
      ["member", "remove"],
      ["member", "allow"],
      ["member", "disallow"],
    ]) {
      const error = await parse(...argv).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(CommanderError);
      expect((error as CommanderError).code).toBe("commander.missingArgument");
    }
  });
});

describe("member helpers", () => {
  test("resolves a member by share id or case-insensitive email", () => {
    const members = [
      member({ id: "share_alice", email: "alice@example.com", name: "Alice" }),
      member({ id: "share_bob", email: "bob@example.com", name: "Bob" }),
    ];
    expect(resolveMember(members, "share_bob")?.email).toBe("bob@example.com");
    expect(resolveMember(members, "ALICE@example.com")?.id).toBe("share_alice");
    expect(resolveMember(members, "carol@example.com")).toBeUndefined();
    expect(resolveMember(members, "  ")).toBeUndefined();
  });

  test("formats list output with share ids and ISO timestamps in JSON", () => {
    const members = [
      member({ id: "share_alice", email: "alice@example.com", name: "Alice", publicKey: "pk" }),
    ];
    expect(buildMemberListJson(PROJECT_ID, members)).toEqual({
      projectId: PROJECT_ID,
      members: [
        {
          id: "share_alice",
          email: "alice@example.com",
          name: "Alice",
          role: "viewer",
          sharedAt: "2026-12-21T00:00:00.000Z",
        },
      ],
    });

    const list = capturePrinter();
    renderMemberList(members, list.to);
    expect(list.lines).toEqual([
      "EMAIL              NAME   ROLE    SHARE ID     SHARED",
      "alice@example.com  Alice  viewer  share_alice  2026-12-21",
    ]);

    const empty = capturePrinter();
    renderMemberList([], empty.to);
    expect(empty.lines).toEqual([expect.stringMatching(/^\S No collaborators in this project$/)]);
  });
});

describe("member list", () => {
  test("prints members as JSON for a project", async () => {
    const api = makeApi({
      listMembers: async (projectId) => {
        expect(projectId).toBe(PROJECT_ID);
        return [
          member({
            id: "share_alice",
            email: "alice@example.com",
            name: "Alice",
            publicKey: alice.keys.publicKey,
          }),
        ];
      },
    });
    const { deps } = makeDeps(api);
    const output = await captureJson(() => memberList({ project: PROJECT_ID, json: true }, deps));
    expect(output).toEqual({
      projectId: PROJECT_ID,
      members: [
        {
          id: "share_alice",
          email: "alice@example.com",
          name: "Alice",
          role: "viewer",
          sharedAt: "2026-12-21T00:00:00.000Z",
        },
      ],
    });
  });

  test("reports not logged in as a JSON error", async () => {
    const api = makeApi();
    const { deps } = makeDeps(api, { hasSession: async () => false });
    const { code, payload } = await captureJsonFailure(() => memberList({ json: true }, deps));
    expect(code).toBe(1);
    expect(payload.error.code).toBe("not_logged_in");
  });

  test("reports an unreachable server as a network error", async () => {
    const api = makeApi({
      listMembers: async () => {
        throw new AuthNetworkError();
      },
    });
    const { deps } = makeDeps(api);
    const { payload } = await captureJsonFailure(() => memberList({ json: true }, deps));
    expect(payload.error).toEqual({
      code: "network",
      message: "Couldn't reach Relic (network error).",
    });
  });
});

describe("member role", () => {
  test("changes a collaborator's role", async () => {
    const calls: unknown[] = [];
    const api = makeApi({
      listMembers: async () => [member({ id: "share_alice", email: "alice@example.com" })],
      setShareRole: async (args) => {
        calls.push(args);
      },
    });
    const { deps } = makeDeps(api);
    const output = await captureJson(() =>
      memberRole("alice@example.com", "Editor", { project: PROJECT_ID, json: true }, deps),
    );
    expect(output).toMatchObject({ status: "updated", member: { role: "editor" } });
    expect(calls).toEqual([{ shareId: "share_alice", role: "editor" }]);
  });

  test("rejects an unknown role and an organization admin", async () => {
    const api = makeApi({
      listMembers: async () => [
        member({ id: "share_alice", email: "alice@example.com", role: "admin" }),
      ],
    });
    const { deps } = makeDeps(api);
    const run = (role: string) =>
      captureJsonFailure(() => memberRole("share_alice", role, { json: true }, deps));
    expect((await run("owner")).payload.error.code).toBe("invalid_option");
    expect((await run("editor")).payload.error.message).toContain("organization admin");
  });
});

describe("a collaborator who is not in the project", () => {
  test("is item_not_found for role and remove", async () => {
    const { deps } = makeDeps(makeApi());
    const expected = {
      code: "item_not_found",
      message: 'Collaborator "x@example.com" not found in this project.',
    };
    const role = await captureJsonFailure(() =>
      memberRole("x@example.com", "viewer", { json: true }, deps),
    );
    expect(role.payload.error).toEqual(expected);
    const remove = await captureJsonFailure(() =>
      memberRemove("x@example.com", { json: true, yes: true }, deps),
    );
    expect(remove.payload.error).toEqual(expected);
  });

  test("is item_not_found when the share is gone at the server", async () => {
    const api = makeApi({
      listMembers: async () => [member({ id: "share_alice", email: "alice@example.com" })],
      revokeShare: async () => {
        throw new ConvexError({ code: "SHARE_NOT_FOUND", message: "Project share not found" });
      },
    });
    const { payload } = await captureJsonFailure(() =>
      memberRemove("share_alice", { json: true, yes: true, rotate: false }, makeDeps(api).deps),
    );
    expect(payload.error).toEqual({ code: "item_not_found", message: "Project share not found" });
  });
});

describe("prepareRotation", () => {
  test("wraps the new key for the project owner when an admin rotates", async () => {
    const { projectKey } = await createProjectKey(owner.keys.publicKey);
    const api = makeApi({
      getFullUser: async () => ({
        ...ownerFullUser(),
        id: "user_alice",
        publicKey: alice.keys.publicKey,
        encryptedPrivateKey: alice.keys.encryptedPrivateKey,
        salt: alice.keys.salt,
      }),
      getProject: async () => ({
        ...project(await wrapProjectKeyFor(projectKey, alice.keys.publicKey)),
        ownerPublicKey: owner.keys.publicKey,
      }),
      listServiceAccounts: async () => [],
      getAllSecretsForProject: async () => [],
      getAllSecretHistoryForProject: async () => [],
    });
    const { deps } = makeDeps(api);
    const payload = await prepareRotation(deps, {
      projectId: PROJECT_ID,
      members: [
        member({
          id: "share_alice",
          email: "alice@example.com",
          publicKey: alice.keys.publicKey,
        }),
      ],
      revokedShareId: "",
    });

    expect(payload.wrappedForOwnerId).toBe("user_owner");
    const [forOwner, forAlice] = await Promise.all([
      unwrapAESKeyWithRSA(payload.newEncryptedProjectKey, owner.privateKey),
      unwrapAESKeyWithRSA(payload.rewrappedShares[0]!.newEncryptedProjectKey, alice.privateKey),
    ]);
    expect(await rawKey(forOwner)).toBe(await rawKey(forAlice));
    expect(await rawKey(forOwner)).not.toBe(await rawKey(projectKey));
  });
});

describe("member add", () => {
  test("wraps the project key for the collaborator public key", async () => {
    const { projectKey, encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    const shareCalls: Array<Record<string, unknown>> = [];
    const api = makeApi({
      getShareLimits: async () => ({
        hasPro: true,
        freeShareLimit: 5,
        purchasedSharesCount: 0,
        totalSharesCount: 1,
        unusedShares: 4,
      }),
      getUserPublicKeyByEmail: async (email) => {
        expect(email).toBe("alice@example.com");
        return { publicKey: alice.keys.publicKey };
      },
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      shareProject: async (args) => {
        shareCalls.push(args);
        return { success: true, shareId: "share_alice" };
      },
    });
    const { deps } = makeDeps(api);

    const output = await captureJson(() =>
      memberAdd(" alice@example.com ", { project: PROJECT_ID, ...DESKTOP }, deps),
    );

    expect(output).toEqual({
      status: "added",
      projectId: PROJECT_ID,
      email: "alice@example.com",
      shareId: "share_alice",
      role: "viewer",
    });
    expect(shareCalls).toHaveLength(1);
    // A backend from before roles existed rejects a field it doesn't know.
    expect(shareCalls[0]).not.toHaveProperty("role");
    expect(shareCalls[0]).toMatchObject({
      projectId: PROJECT_ID,
      userEmail: "alice@example.com",
      confirmPayment: false,
    });
    const wrapped = shareCalls[0]!.encryptedProjectKey as string;
    expect(wrapped).not.toBe(encryptedProjectKey);
    const unwrappedForAlice = await unwrapAESKeyWithRSA(wrapped, alice.privateKey);
    expect(await rawKey(unwrappedForAlice)).toBe(await rawKey(projectKey));
    await expect(unwrapAESKeyWithRSA(wrapped, bob.privateKey)).rejects.toThrow();
  });

  test("prompts before adding beyond the included share limit in an interactive shell", async () => {
    const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    const shareCalls: Array<{ confirmPayment: boolean; encryptedProjectKey: string }> = [];
    const api = makeApi({
      getShareLimits: async () => ({
        hasPro: true,
        freeShareLimit: 1,
        purchasedSharesCount: 0,
        totalSharesCount: 1,
        unusedShares: 0,
      }),
      getUserPublicKeyByEmail: async () => ({ publicKey: alice.keys.publicKey }),
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      shareProject: async (args) => {
        shareCalls.push(args);
        if (!args.confirmPayment) {
          return {
            success: false,
            requiresConfirmation: true,
            freeLimit: 1,
            message: "Adding a share costs $1/month. Confirm to proceed.",
          };
        }
        return { success: true, shareId: "share_alice" };
      },
    });
    const { deps, confirmations } = makeDeps(api, {
      interactive: true,
      typed: "alice@example.com",
      confirmResult: true,
    });

    await memberAdd("alice@example.com", { project: PROJECT_ID }, deps);

    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toContain("$1/month");
    expect(shareCalls.map((call) => call.confirmPayment)).toEqual([false, true]);
  });

  test("requires --yes for a paid share when JSON output is requested", async () => {
    const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    const shareCalls: Array<{ confirmPayment: boolean }> = [];
    const api = makeApi({
      getShareLimits: async () => ({
        hasPro: true,
        freeShareLimit: 1,
        purchasedSharesCount: 0,
        totalSharesCount: 1,
        unusedShares: 0,
      }),
      getUserPublicKeyByEmail: async () => ({ publicKey: alice.keys.publicKey }),
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      shareProject: async (args) => {
        shareCalls.push(args);
        if (!args.confirmPayment) {
          return {
            success: false,
            requiresConfirmation: true,
            freeLimit: 1,
            message: "Adding a share costs $1/month. Confirm to proceed.",
          };
        }
        return { success: true, shareId: "share_alice" };
      },
    });
    const { deps } = makeDeps(api, { interactive: true });

    const { code, payload } = await captureJsonFailure(() =>
      memberAdd("alice@example.com", { project: PROJECT_ID, ...DESKTOP }, deps),
    );
    expect(code).toBe(1);
    expect(payload.error.message).toContain("--yes");
    expect(shareCalls).toHaveLength(1);
  });

  test("tells missing keys, a missing password and a wrong one apart", async () => {
    const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    const add = async (
      user: Awaited<ReturnType<MemberApi["getFullUser"]>>,
      overrides: Partial<MemberDeps> = {},
    ) => {
      const api = makeApi({
        getShareLimits: async () => ({
          hasPro: true,
          freeShareLimit: 1,
          purchasedSharesCount: 0,
          totalSharesCount: 0,
          unusedShares: 0,
        }),
        getUserPublicKeyByEmail: async () => ({ publicKey: alice.keys.publicKey }),
        getFullUser: async () => user,
        getProject: async () => project(encryptedProjectKey),
      });
      const { deps } = makeDeps(api, overrides);
      const { payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", DESKTOP, deps),
      );
      return payload.error.code;
    };
    const locked = (error: ProjectKeyError) => ({
      unlockProjectKey: async () => {
        throw error;
      },
    });

    expect(await add({ ...ownerFullUser(), encryptedPrivateKey: undefined })).toBe("no_keys");
    expect(
      await add(ownerFullUser(), locked(new ProjectKeyError(NO_PASSWORD_MESSAGE, "NO_PASSWORD"))),
    ).toBe("password_required");
    expect(
      await add(ownerFullUser(), locked(new ProjectKeyError("Wrong.", "DECRYPTION_FAILED"))),
    ).toBe("password_incorrect");
  });

  test("confirms a paid share with --yes and reuses the wrapped key", async () => {
    const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    const shareCalls: Array<{ confirmPayment: boolean; encryptedProjectKey: string }> = [];
    const api = makeApi({
      getShareLimits: async () => ({
        hasPro: true,
        freeShareLimit: 1,
        purchasedSharesCount: 0,
        totalSharesCount: 1,
        unusedShares: 0,
      }),
      getUserPublicKeyByEmail: async () => ({ publicKey: alice.keys.publicKey }),
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      shareProject: async (args) => {
        shareCalls.push(args);
        if (!args.confirmPayment) {
          return {
            success: false,
            requiresConfirmation: true,
            freeLimit: 1,
            message: "Adding a share costs $1/month. Confirm to proceed.",
          };
        }
        return { success: true, shareId: "share_alice" };
      },
    });
    const { deps } = makeDeps(api);

    const output = await captureJson(() =>
      memberAdd("alice@example.com", { project: PROJECT_ID, ...DESKTOP, yes: true }, deps),
    );
    expect(output).toMatchObject({ status: "added", shareId: "share_alice" });
    expect(shareCalls.map((call) => call.confirmPayment)).toEqual([false, true]);
    expect(shareCalls[1]!.encryptedProjectKey).toBe(shareCalls[0]!.encryptedProjectKey);
  });

  test("reports a missing Pro plan before wrapping any key", async () => {
    let wrapped = false;
    const api = makeApi({
      getShareLimits: async () => ({
        hasPro: false,
        freeShareLimit: 0,
        purchasedSharesCount: 0,
        totalSharesCount: 0,
        unusedShares: 0,
      }),
      getProPlan: async () => ({ hasPro: false, url: "https://example.com/upgrade" }),
    });
    const { deps } = makeDeps(api, {
      wrapProjectKeyFor: async () => {
        wrapped = true;
        return "wrapped";
      },
    });

    const { code, payload } = await captureJsonFailure(() =>
      memberAdd("alice@example.com", { project: PROJECT_ID, ...DESKTOP }, deps),
    );
    expect(code).toBe(1);
    expect(payload.error).toEqual({
      code: "plan_required",
      message: "Pro plan required to add collaborators. Upgrade at https://example.com/upgrade",
      upgradeUrl: "https://example.com/upgrade",
    });
    expect(wrapped).toBe(false);
  });

  /** An API whose server answers every share with `result`. */
  async function answering(result: ShareProjectResult): Promise<MemberApi> {
    const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    return makeApi({
      getShareLimits: async () => ({
        hasPro: true,
        freeShareLimit: 1,
        purchasedSharesCount: 0,
        totalSharesCount: 1,
        unusedShares: 0,
      }),
      getUserPublicKeyByEmail: async () => ({ publicKey: alice.keys.publicKey }),
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      shareProject: async () => result,
    });
  }

  async function addError(api: MemberApi, options: { yes?: boolean } = {}) {
    const { payload } = await captureJsonFailure(() =>
      memberAdd("alice@example.com", { ...DESKTOP, ...options }, makeDeps(api).deps),
    );
    return payload.error;
  }

  async function addText(api: MemberApi, options: { yes?: boolean } = {}): Promise<string> {
    let written = "";
    const spy = spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      written += String(chunk);
      return true;
    });
    try {
      const { deps } = makeDeps(api, { interactive: true, typed: "alice@example.com" });
      await memberAdd("alice@example.com", options, deps).catch(() => {});
    } finally {
      spy.mockRestore();
    }
    return unstyled(written).replace(/\s+/g, " ");
  }

  test("names the payment to confirm, but not once --yes was given", async () => {
    const message = "Adding a share costs $1/month. Confirm to proceed.";
    const api = await answering({ status: "requiresConfirmation", message });
    const refused = `${message} Re-run with --yes to confirm.`;
    expect(await addError(api)).toEqual({
      code: "invalid_option",
      message: refused,
      confirmation: "payment",
      confirmationMessage: message,
    });
    expect(await addError(api, { yes: true })).toEqual({ code: "failed", message: refused });
    expect(await addText(api, { yes: true })).toContain(refused);
    expect(await addText(api)).toContain("Cancelled. Nothing was added.");
  });

  test("names a plan refusal, with its link when there is one", async () => {
    const message = "Pro plan required.";
    const checkoutUrl = "https://example.test/upgrade";
    const linked = await answering({ status: "requiresProPlan", checkoutUrl, message });
    expect(await addError(linked)).toEqual({
      code: "plan_required",
      message: `${message} Upgrade at ${checkoutUrl}`,
      upgradeUrl: checkoutUrl,
    });
    expect(await addText(linked)).toContain(`${message} Upgrade at ${checkoutUrl}`);

    const plainRefusal = await answering({ status: "requiresProPlan", checkoutUrl: null, message });
    expect(await addError(plainRefusal)).toEqual({ code: "plan_required", message });
  });
});

/** `member add` with every dependency recorded in `events`, in the order of the calls. */
async function addSetup(overrides: Parameters<typeof makeDeps>[1] = {}) {
  const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
  const events: string[] = [];
  const wrappedFor: string[] = [];
  const shares: Array<Record<string, unknown>> = [];
  const record = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => {
    return (...args: A): R => {
      events.push(name);
      return fn(...args);
    };
  };
  const api = makeApi({
    getShareLimits: record("limits", async () => ({
      hasPro: true,
      freeShareLimit: 5,
      purchasedSharesCount: 0,
      totalSharesCount: 1,
      unusedShares: 4,
    })),
    listMembers: record("members", async () => [
      member({ id: "share_bob", email: "bob@example.com" }),
    ]),
    getUserPublicKeyByEmail: record("publicKey", async () => ({
      publicKey: alice.keys.publicKey,
    })),
    getFullUser: async () => ownerFullUser(),
    getProject: record("project", async () => project(encryptedProjectKey)),
    shareProject: record("share", async (args) => {
      shares.push(args);
      return { success: true as const, shareId: "share_alice" };
    }),
  });
  const made = makeDeps(api, { interactive: true, ...overrides });
  const { deps } = made;
  deps.assertDesktopAllowed = record("allowed", deps.assertDesktopAllowed);
  deps.readTicket = record("ticket", deps.readTicket);
  deps.hasSession = record("session", deps.hasSession);
  deps.requestConsent = record("consent", deps.requestConsent);
  deps.askText = record("ask", deps.askText);
  deps.unlockProjectKey = record("unlock", deps.unlockProjectKey);
  const wrap = deps.wrapProjectKeyFor;
  deps.wrapProjectKeyFor = record("wrap", (projectKey, publicKey) => {
    wrappedFor.push(publicKey);
    return wrap(projectKey, publicKey);
  });
  return { ...made, api, events, shares, wrappedFor };
}

/**
 * The words of a printed failure. A terminal styles commands instead of quoting them, and prints
 * two sentences on one line or, without the first period, on two.
 */
function words(text: string): string {
  return text.replaceAll("`", "").replace(/\.(?= |$)/g, "");
}

function runText(email: string, options: MemberAddOptions, deps: MemberDeps) {
  return captureText(() => memberAdd(email, options, deps));
}

/** Runs a command in text mode and returns both streams and the exit code, if it exited. */
async function captureText(run: () => Promise<void>) {
  let stdout = "";
  let stderr = "";
  const log = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    stdout += `${args.map(String).join(" ")}\n`;
  });
  const err = spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
    stderr += String(chunk);
    return true;
  });
  let exitCode: number | null = null;
  try {
    await run();
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    exitCode = error.code;
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
  return { stdout: unstyled(stdout), stderr: unstyled(stderr).replace(/\s+/g, " "), exitCode };
}

describe("member add needs a person", () => {
  const LOADED = ["session", "limits", "members", "project", "publicKey"];
  const REVIEW = { review: true, json: true };

  const expectedAction = async (role = "viewer") => ({
    kind: "member.add",
    projectId: PROJECT_ID,
    projectName: "App",
    email: "alice@example.com",
    role,
    organizationAccess: null as string | null,
    recipientKeyFingerprint: await fingerprintPublicKey(alice.keys.publicKey),
  });

  test("--json alone is approval_required and calls nothing", async () => {
    for (const extra of [{}, { yes: true }]) {
      const { deps, events } = await addSetup();
      const { code, payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", { json: true, ...extra }, deps),
      );
      expect(code).toBe(1);
      expect(payload.error).toEqual({
        code: "approval_required",
        message:
          "Adding a collaborator needs a person. Run this command in a terminal, or confirm it in Relic Desktop.",
      });
      expect(events).toEqual([]);
    }
  });

  test("refuses every wrong combination of flags and calls nothing", async () => {
    const wrong: Array<[MemberAddOptions, JsonErrorCode]> = [
      [{ desktop: true, json: true }, "approval_required"],
      [{ stdin: true, json: true }, "invalid_option"],
      [{ review: true, stdin: true, json: true }, "invalid_option"],
      [{ review: true, desktop: true, json: true }, "invalid_option"],
      [{ review: true, desktop: true, stdin: true, json: true }, "invalid_option"],
    ];
    for (const [options, expected] of wrong) {
      const { deps, events } = await addSetup();
      const { code, payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", options, deps),
      );
      expect(code).toBe(1);
      expect(payload.error.code).toBe(expected);
      expect(events).toEqual([]);
    }

    for (const options of [
      { review: true },
      { desktop: true },
      { stdin: true },
      { desktop: true, stdin: true },
      { review: true, stdin: true },
      { review: true, desktop: true },
      { review: true, desktop: true, stdin: true },
    ]) {
      const { deps, events } = await addSetup();
      const { stdout, stderr, exitCode } = await runText("alice@example.com", options, deps);
      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toMatch(/needs --(json|desktop)|can't be used together/);
      expect(events).toEqual([]);
    }
  });

  test("a shell without a terminal and CI are refused before the project is loaded", async () => {
    for (const overrides of [{ interactive: false }, { isCi: () => true }]) {
      const { deps, events } = await addSetup({ ...overrides, typed: "alice@example.com" });
      const { stdout, stderr, exitCode } = await runText("alice@example.com", { yes: true }, deps);
      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain(needsTerminalMessage("Adding a collaborator"));
      expect(events).toEqual(["session"]);
    }
  });

  test("the terminal shows whose key it is, asks, and only then unlocks the project key", async () => {
    const { deps, events, questions, consents, shares, wrappedFor } = await addSetup({
      typed: "  ALICE@example.com ",
    });
    const { stdout, exitCode } = await runText(" alice@example.com ", { role: "editor" }, deps);

    expect(exitCode).toBeNull();
    const { recipientKeyFingerprint } = await expectedAction();
    expect(stdout).toContain(formatFingerprint(recipientKeyFingerprint));
    expect(questions).toEqual(["Type alice@example.com to add them (anything else cancels)"]);
    expect(events).toEqual([...LOADED, "ask", "unlock", "wrap", "share"]);
    expect(consents).toEqual([]);
    expect(wrappedFor).toEqual([alice.keys.publicKey]);
    expect(shares).toHaveLength(1);
    expect(shares[0]).toMatchObject({ userEmail: "alice@example.com", role: "editor" });
  });

  test("the review lists the facts and draws no control characters", async () => {
    const fingerprint = await fingerprintPublicKey(alice.keys.publicKey);
    const review = (organizationAccess: "none" | "viewer" | "editor" | null) => {
      const { lines, to } = capturePrinter();
      renderMemberAddReview(
        {
          kind: "member.add",
          projectId: PROJECT_ID,
          projectName: "App\u001b[2K",
          email: "alice\u202e@example.com",
          role: "viewer",
          organizationAccess,
          recipientKeyFingerprint: fingerprint,
        },
        to,
      );
      return lines.map((line) => line.trimEnd());
    };
    const facts = [
      expect.stringMatching(/^Project\s+App\?\[2K$/),
      expect.stringMatching(/^Email\s+alice\?@example\.com$/),
      expect.stringMatching(/^Role\s+viewer$/),
    ];
    const rest = [
      expect.stringContaining(formatFingerprint(fingerprint)),
      expect.stringContaining("Verify this fingerprint with the recipient using relic env shares"),
      "",
    ];
    expect(review(null)).toEqual([...facts, ...rest]);
    expect(review("none")).toEqual([...facts, ...rest]);
    // A member of the organization can have more than the role that is being given.
    expect(review("editor")).toEqual([
      ...facts,
      expect.stringMatching(/^Organization access\s+editor$/),
      ...rest,
    ]);
  });

  test("the review of an organization's project says what every member has", async () => {
    for (const [organizationAccess, expected] of [
      [undefined, "none"],
      [null, "none"],
      ["none", "none"],
      ["viewer", "viewer"],
      ["editor", "editor"],
    ] as const) {
      const { deps, api } = await addSetup({ interactive: false });
      const personal = await api.getProject(PROJECT_ID);
      api.getProject = async () => ({ ...personal, organizationId: "org_1", organizationAccess });
      const output = (await captureJson(() => memberAdd("alice@example.com", REVIEW, deps))) as {
        action: Record<string, unknown>;
      };
      expect(JSON.stringify(output)).toBe(
        JSON.stringify({ action: { ...(await expectedAction()), organizationAccess: expected } }),
      );
    }
  });

  test("a wrong, empty or cancelled answer changes nothing, even with --yes", async () => {
    for (const typed of ["bob@example.com", "yes", "", "  ", null]) {
      const { deps, events } = await addSetup({ typed });
      const { stdout, exitCode } = await runText("alice@example.com", { yes: true }, deps);
      expect(exitCode).toBeNull();
      expect(stdout).toContain("Cancelled. Nothing was added.");
      expect(events).toEqual([...LOADED, "ask"]);
    }
  });

  test("--review prints exactly the action, in order, and unlocks nothing", async () => {
    for (const role of [undefined, "viewer", "Editor"]) {
      const { deps, events, consents } = await addSetup({ interactive: false });
      const output = (await captureJson(() =>
        memberAdd(" alice@example.com ", { ...REVIEW, role }, deps),
      )) as { action: Record<string, unknown> };
      const action = await expectedAction(role?.toLowerCase());
      expect(JSON.stringify(output)).toBe(JSON.stringify({ action }));
      expect(events).toEqual(LOADED);
      expect(consents).toEqual([]);
    }
  });

  test("--review reports what would stop the command", async () => {
    const code = async (options: MemberAddOptions, change: Partial<MemberApi> = {}) => {
      const { deps, events, api } = await addSetup();
      Object.assign(api, change);
      const { payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", { ...REVIEW, ...options }, deps),
      );
      expect(events).not.toContain("unlock");
      expect(events).not.toContain("share");
      return payload.error.code;
    };
    expect(await code({ role: "admin" })).toBe("invalid_option");
    expect(await code({}, { getUserPublicKeyByEmail: async () => null })).toBe("user_not_found");
    expect(
      await code({}, { getFullUser: async () => ({ ...ownerFullUser(), salt: undefined }) }),
    ).toBe("no_keys");
  });

  test("names a person who is unknown or has access already, before anyone is asked", async () => {
    const notFound = {
      code: "user_not_found",
      message: NOBODY_FOUND,
    };
    const already = {
      code: "already_member",
      message: "This person already has access to this project.",
    };
    const share = member({ id: "share_alice", email: "Alice@Example.com" });
    const ownedByAlice = {
      ...project("wrapped"),
      ownerId: "user_alice",
      ownerPublicKey: alice.keys.publicKey,
    };
    // Only members can be added to an organization's project, so there the answer names the
    // invitation and not `relic member allow`.
    const notMember = {
      code: "user_not_found",
      message:
        "No member of the organization that you can add has this email. Invite them to it first, or ask them to set a master password.",
    };
    const inOrganization = { ...project("wrapped"), organizationId: "org_1" };
    const cases: Array<[Partial<MemberApi>, typeof notFound]> = [
      [{ getUserPublicKeyByEmail: async () => null }, notFound],
      [
        { getUserPublicKeyByEmail: async () => null, getProject: async () => inOrganization },
        notMember,
      ],
      [{ listMembers: async () => [share] }, already],
      // The lookup by email is case-sensitive, so it can miss a person who is in the project.
      [{ listMembers: async () => [share], getUserPublicKeyByEmail: async () => null }, already],
      [{ getProject: async () => ownedByAlice }, already],
    ];
    for (const [change, expected] of cases) {
      for (const flags of [REVIEW, DESKTOP]) {
        const { deps, api, events, consents } = await addSetup();
        Object.assign(api, change);
        const { code, payload } = await captureJsonFailure(() =>
          memberAdd("alice@example.com", flags, deps),
        );
        expect(code).toBe(1);
        expect(payload).toEqual({ error: expected });
        expect(consents).toEqual([]);
        expect(events).not.toContain("unlock");
        expect(events).not.toContain("share");
      }
      const { deps, api, questions } = await addSetup({ typed: "alice@example.com" });
      Object.assign(api, change);
      const { stdout, stderr, exitCode } = await runText("alice@example.com", {}, deps);
      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(words(stderr)).toContain(words(expected.message));
      expect(questions).toEqual([]);
    }
  });

  test("the account that asks is refused before anyone is asked", async () => {
    const own = { code: "already_member", message: "You already have access to this project." };
    const cases: Array<[string, Partial<MemberApi>]> = [
      // By the key, whatever the email is, and by the email, whatever the key is.
      ["alias@example.com", { getUserPublicKeyByEmail: async () => owner.keys }],
      ["Owner@Example.com", {}],
      ["owner@example.com", { getUserPublicKeyByEmail: async () => null }],
    ];
    for (const [email, change] of cases) {
      for (const flags of [REVIEW, DESKTOP]) {
        const { deps, api, events, consents } = await addSetup();
        Object.assign(api, change);
        const { code, payload } = await captureJsonFailure(() => memberAdd(email, flags, deps));
        expect(code).toBe(1);
        expect(payload).toEqual({ error: own });
        expect(consents).toEqual([]);
        expect(events).not.toContain("unlock");
        expect(events).not.toContain("share");
      }
    }
  });

  test("an email typed with capitals finds the account, and the review shows the stored email", async () => {
    const lookups: string[] = [];
    const stored = async (email: string) => {
      lookups.push(email);
      return email === "alice@example.com" ? { publicKey: alice.keys.publicKey } : null;
    };
    const reviewed = await addSetup({ interactive: false });
    reviewed.api.getUserPublicKeyByEmail = stored;
    const output = await captureJson(() => memberAdd(" Alice@Example.COM ", REVIEW, reviewed.deps));
    expect(output).toEqual({ action: await expectedAction() });
    expect(lookups).toEqual(["Alice@Example.COM", "alice@example.com"]);

    const { deps, api, questions, shares } = await addSetup({ typed: "ALICE@example.com" });
    api.getUserPublicKeyByEmail = stored;
    const { exitCode } = await runText("Alice@Example.COM", {}, deps);
    expect(exitCode).toBeNull();
    expect(questions).toEqual(["Type alice@example.com to add them (anything else cancels)"]);
    expect(shares).toEqual([expect.objectContaining({ userEmail: "alice@example.com" })]);

    // An email that is stored with capitals is found as it was typed, in one lookup.
    lookups.length = 0;
    const exact = await addSetup({ interactive: false });
    exact.api.getUserPublicKeyByEmail = async (email) => {
      lookups.push(email);
      return { publicKey: alice.keys.publicKey };
    };
    const kept = (await captureJson(() => memberAdd("Alice@Example.COM", REVIEW, exact.deps))) as {
      action: { email: string };
    };
    expect(kept.action.email).toBe("Alice@Example.COM");
    expect(lookups).toEqual(["Alice@Example.COM"]);
  });

  test("a person who can't manage the project is refused before the lookup is judged", async () => {
    // The server answers null for the lookup of an account without a plan.
    const { deps, api } = await addSetup();
    api.getUserPublicKeyByEmail = async () => null;
    api.listMembers = async () => {
      throw new ConvexError({ code: "INSUFFICIENT_PERMISSION", message: "Only the owner can." });
    };
    const { payload } = await captureJsonFailure(() =>
      memberAdd("alice@example.com", REVIEW, deps),
    );
    expect(payload.error).toEqual({ code: "permission_denied", message: "Only the owner can." });
  });

  test("the server's own answer for a person who can't be found is shown unchanged", async () => {
    const { deps, api } = await addSetup();
    api.shareProject = async () => {
      throw new ConvexError({ code: "USER_NOT_FOUND", message: NOBODY_FOUND });
    };
    const { payload } = await captureJsonFailure(() =>
      memberAdd("alice@example.com", DESKTOP, deps),
    );
    expect(payload.error).toEqual({ code: "user_not_found", message: NOBODY_FOUND });
  });

  test("the server's own check of the person has the same codes", async () => {
    const cases: Array<[string, JsonErrorCode]> = [
      ["RESOURCE_ALREADY_EXISTS", "already_member"],
      ["USER_NOT_FOUND", "user_not_found"],
      ["INVALID_OPERATION", "failed"],
      ["PROJECT_SHARES_LIMIT_REACHED", "plan_required"],
    ];
    for (const [server, expected] of cases) {
      const { deps, api } = await addSetup();
      api.shareProject = async () => {
        throw new ConvexError({ code: server, message: "Refused." });
      };
      const { payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", DESKTOP, deps),
      );
      expect(payload.error.code).toBe(expected);
      expect(JSON.stringify(payload)).not.toContain(TICKET);
    }
  });

  test("--desktop asks for the reviewed action before it unlocks the key", async () => {
    const { deps, events, consents, questions, shares, wrappedFor } = await addSetup({
      interactive: false,
    });
    const options = { role: "editor" };
    const review = (await captureJson(() =>
      memberAdd("alice@example.com", { ...REVIEW, ...options }, deps),
    )) as { action: ConsentAction };
    events.length = 0;
    const output = await captureJson(() =>
      memberAdd("alice@example.com", { ...DESKTOP, ...options }, deps),
    );

    expect(consents).toHaveLength(1);
    expect(consents[0]!.ticket).toBe(TICKET);
    expect(JSON.stringify(consents[0]!.action)).toBe(JSON.stringify(review.action));
    expect(events).toEqual(["allowed", "ticket", ...LOADED, "consent", "unlock", "wrap", "share"]);
    expect(questions).toEqual([]);
    // The key that was fingerprinted is the key that the project key is wrapped for.
    expect(await fingerprintPublicKey(wrappedFor[0]!)).toBe(
      consents[0]!.action.recipientKeyFingerprint as string,
    );
    expect(shares).toHaveLength(1);
    expect(JSON.stringify(output)).toBe(
      JSON.stringify({
        status: "added",
        projectId: PROJECT_ID,
        email: "alice@example.com",
        shareId: "share_alice",
        role: "editor",
      }),
    );
  });

  test("a refusal by the app keeps its code, shares nothing and never names the ticket", async () => {
    const codes: JsonErrorCode[] = ["ticket_rejected", "review_changed", "desktop_unsupported"];
    for (const refusal of codes) {
      const { deps, events } = await addSetup({
        requestConsent: async () => {
          throw new DesktopConsentError("Refused.", refusal);
        },
      });
      const { code, payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", { ...DESKTOP, yes: true }, deps),
      );
      expect(code).toBe(1);
      expect(payload).toEqual({ error: { code: refusal, message: "Refused." } });
      expect(JSON.stringify(payload)).not.toContain(TICKET);
      expect(events).toEqual(["allowed", "ticket", ...LOADED, "consent"]);
    }
  });

  test("a failure after the consent never names the ticket", async () => {
    const { deps, api } = await addSetup();
    api.shareProject = async () => ({ success: false, message: "Refused by the server." });
    const { payload } = await captureJsonFailure(() =>
      memberAdd("alice@example.com", DESKTOP, deps),
    );
    expect(payload.error).toEqual({ code: "failed", message: "Refused by the server." });
    expect(JSON.stringify(payload)).not.toContain(TICKET);
  });

  test("--desktop is refused in CI and with machine tokens before the ticket is read", async () => {
    for (const name of ["CI", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN"]) {
      const { deps, events } = await addSetup({
        assertDesktopAllowed: () => assertDesktopAllowed({ [name]: "synthetic" }),
      });
      const { payload } = await captureJsonFailure(() =>
        memberAdd("alice@example.com", DESKTOP, deps),
      );
      expect(payload.error.code).toBe("invalid_option");
      expect(events).toEqual(["allowed"]);
    }
  });
});

describe("member remove", () => {
  test("rotates every key and secret, skips stale history, and retries transient failures", async () => {
    const { projectKey, encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    const retiredKey = await generateAESKey();
    const secrets = [
      {
        id: "secret_1",
        key: "secret_1",
        environmentId: "env_1",
        encryptedValue: await encryptSecret(projectKey, "postgres://db"),
      },
      {
        id: "secret_2",
        key: "secret_2",
        environmentId: "env_2",
        encryptedValue: await encryptSecret(projectKey, "sk_live_123"),
      },
    ];
    const history = [
      {
        id: "history_1",
        key: "history_1",
        encryptedValue: await encryptSecret(projectKey, "old value"),
      },
      {
        id: "history_stale",
        key: "history_stale",
        encryptedValue: await encryptSecret(retiredKey, "retired"),
      },
    ];
    const members = [
      member({
        id: "share_alice",
        email: "alice@example.com",
        name: "Alice",
        publicKey: alice.keys.publicKey,
      }),
      member({
        id: "share_bob",
        email: "bob@example.com",
        name: "Bob",
        publicKey: bob.keys.publicKey,
      }),
    ];
    const serviceAccounts: ServiceAccount[] = [
      {
        id: "sa_active",
        name: "ci",
        publicKey: serviceAccountKeys.publicKey,
        tokenPrefix: "rsk_test",
        createdAt: 1,
      },
      {
        id: "sa_revoked",
        name: "old",
        publicKey: bob.keys.publicKey,
        tokenPrefix: "rsk_old",
        revokedAt: 2,
        createdAt: 1,
      },
    ];
    const rotationCalls: Array<{ shareId: string } & RotationPayload> = [];
    let attempts = 0;
    const api = makeApi({
      listMembers: async () => members,
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      listServiceAccounts: async () => serviceAccounts,
      getAllSecretsForProject: async () => secrets,
      getAllSecretHistoryForProject: async () => history,
      revokeShareWithRotation: async (args) => {
        rotationCalls.push(args);
        attempts++;
        if (attempts === 1) throw new Error("temporary network failure");
      },
    });
    const { deps, sleeps } = makeDeps(api);

    const output = await captureJson(() =>
      memberRemove("BOB@example.com", { project: PROJECT_ID, json: true, yes: true }, deps),
    );

    expect(output).toEqual({
      status: "removed",
      projectId: PROJECT_ID,
      member: { id: "share_bob", email: "bob@example.com" },
      rotated: true,
    });
    expect(rotationCalls).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
    expect(attempts).toBe(2);
    const args = rotationCalls[1]!;
    expect(args.shareId).toBe("share_bob");
    expect(JSON.stringify(args)).not.toContain("postgres://db");
    expect(JSON.stringify(args)).not.toContain("sk_live_123");
    expect(JSON.stringify(args)).not.toContain("old value");

    const newProjectKey = await unwrapAESKeyWithRSA(
      args.newEncryptedProjectKey as string,
      owner.privateKey,
    );
    expect(await rawKey(newProjectKey)).not.toBe(await rawKey(projectKey));

    const rewrappedShares = args.rewrappedShares as Array<{
      shareId: string;
      newEncryptedProjectKey: string;
    }>;
    expect(rewrappedShares.map((share) => share.shareId)).toEqual(["share_alice"]);
    const aliceKey = await unwrapAESKeyWithRSA(
      rewrappedShares[0]!.newEncryptedProjectKey,
      alice.privateKey,
    );
    expect(await rawKey(aliceKey)).toBe(await rawKey(newProjectKey));

    const rewrappedServiceAccounts = args.rewrappedServiceAccounts as Array<{
      serviceAccountId: string;
      newEncryptedProjectKey: string;
    }>;
    expect(rewrappedServiceAccounts.map((account) => account.serviceAccountId)).toEqual([
      "sa_active",
    ]);
    const serviceAccountKey = await unwrapProjectKeyWithServiceToken(
      rewrappedServiceAccounts[0]!.newEncryptedProjectKey,
      serviceAccountKeys.encryptedPrivateKey,
      SA_TOKEN,
      serviceAccountKeys.salt,
    );
    expect(await rawKey(serviceAccountKey)).toBe(await rawKey(newProjectKey));

    const reEncryptedSecrets = args.reEncryptedSecrets as Array<{
      secretId: string;
      newEncryptedValue: string;
    }>;
    expect(reEncryptedSecrets.map((secret) => secret.secretId)).toEqual(["secret_1", "secret_2"]);
    expect(
      await Promise.all(
        reEncryptedSecrets.map((secret) =>
          decryptSecret(newProjectKey, secret.newEncryptedValue, { key: "ANY" }),
        ),
      ),
    ).toEqual(["postgres://db", "sk_live_123"]);
    await expect(
      decryptSecret(projectKey, reEncryptedSecrets[0]!.newEncryptedValue, { key: "ANY" }),
    ).rejects.toThrow();

    const reEncryptedHistory = args.reEncryptedHistory as Array<{
      historyId: string;
      newEncryptedValue: string;
    }>;
    expect(reEncryptedHistory.map((entry) => entry.historyId)).toEqual(["history_1"]);
    expect(
      await decryptSecret(newProjectKey, reEncryptedHistory[0]!.newEncryptedValue, { key: "ANY" }),
    ).toBe("old value");
  });

  test("refuses to rotate when a remaining collaborator has no public key", async () => {
    const { encryptedProjectKey } = await createProjectKey(owner.keys.publicKey);
    let rotated = false;
    const api = makeApi({
      listMembers: async () => [
        member({ id: "share_alice", email: "alice@example.com", publicKey: null }),
        member({
          id: "share_bob",
          email: "bob@example.com",
          publicKey: bob.keys.publicKey,
        }),
      ],
      getFullUser: async () => ownerFullUser(),
      getProject: async () => project(encryptedProjectKey),
      listServiceAccounts: async () => [],
      getAllSecretsForProject: async () => [],
      getAllSecretHistoryForProject: async () => [],
      revokeShareWithRotation: async () => {
        rotated = true;
      },
    });
    const { deps } = makeDeps(api);

    const { code, payload } = await captureJsonFailure(() =>
      memberRemove("bob@example.com", { project: PROJECT_ID, json: true, yes: true }, deps),
    );
    expect(code).toBe(1);
    expect(payload.error.message).toContain("alice@example.com");
    expect(rotated).toBe(false);
  });

  test("revokes without rotation when --no-rotate is used", async () => {
    const revoked: string[] = [];
    const api = makeApi({
      listMembers: async () => [
        member({
          id: "share_alice",
          email: "alice@example.com",
          publicKey: alice.keys.publicKey,
        }),
      ],
      revokeShare: async (shareId) => {
        revoked.push(shareId);
      },
    });
    const { deps } = makeDeps(api);

    const output = await captureJson(() =>
      memberRemove(
        "share_alice",
        { project: PROJECT_ID, json: true, yes: true, rotate: false },
        deps,
      ),
    );
    expect(output).toEqual({
      status: "removed",
      projectId: PROJECT_ID,
      member: { id: "share_alice", email: "alice@example.com" },
      rotated: false,
    });
    expect(revoked).toEqual(["share_alice"]);
  });

  test("requires confirmation in non-interactive shells", async () => {
    let removed = false;
    const api = makeApi({
      listMembers: async () => [member({ id: "share_alice", email: "alice@example.com" })],
      revokeShare: async () => {
        removed = true;
      },
    });
    const { deps } = makeDeps(api, { interactive: false });

    const { code, payload } = await captureJsonFailure(() =>
      memberRemove("alice@example.com", { project: PROJECT_ID, json: true }, deps),
    );
    expect(code).toBe(1);
    expect(payload.error.message).toContain("--yes");
    expect(removed).toBe(false);
  });
});

describe("who can find the account by email", () => {
  const json = { json: true };

  test("allow and disallow send the email in lowercase and print what the server stored", async () => {
    const sent: string[] = [];
    const { deps } = makeDeps(
      makeApi({
        allowKeyLookup: async (email) => {
          sent.push(`allow ${email}`);
          return { email, hasKeys: true };
        },
        disallowKeyLookup: async (email) => {
          sent.push(`disallow ${email}`);
          return { removed: true };
        },
      }),
      { resolveProjectId: async () => null },
    );
    expect(await captureJson(() => memberAllow(" Alice@Example.com ", json, deps))).toEqual({
      status: "allowed",
      email: "alice@example.com",
      hasKeys: true,
    });
    expect(await captureJson(() => memberDisallow("ALICE@example.com", json, deps))).toEqual({
      status: "removed",
      email: "alice@example.com",
    });
    expect(sent).toEqual(["allow alice@example.com", "disallow alice@example.com"]);

    const allowed = await captureText(() => memberAllow("alice@example.com", {}, deps));
    expect(allowed.exitCode).toBeNull();
    expect(allowed.stdout + allowed.stderr).toContain("alice@example.com can now share with you");
    expect(allowed.stdout).not.toContain("No encryption keys");
    const removed = await captureText(() => memberDisallow("alice@example.com", {}, deps));
    expect(removed.exitCode).toBeNull();
    expect(removed.stdout + removed.stderr).toContain(
      "alice@example.com can no longer find you by email",
    );
  });

  test("allow says when the account itself has no keys yet", async () => {
    const { deps } = makeDeps(
      makeApi({ allowKeyLookup: async (email) => ({ email, hasKeys: false }) }),
    );
    expect(await captureJson(() => memberAllow("alice@example.com", json, deps))).toEqual({
      status: "allowed",
      email: "alice@example.com",
      hasKeys: false,
    });
    const { stdout, stderr, exitCode } = await captureText(() =>
      memberAllow("alice@example.com", {}, deps),
    );
    expect(exitCode).toBeNull();
    expect(stdout + stderr).toContain("alice@example.com can now share with you");
    expect(words(stdout)).toContain(
      words("No encryption keys found. Run `relic password set` to create them."),
    );
  });

  test("allowed prints the list", async () => {
    const rows = [
      { email: "alice@example.com", allowedAt: Date.UTC(2026, 11, 21) },
      { email: "bad\u001b[2J@example.com", allowedAt: Date.UTC(2026, 11, 20) },
    ];
    const { deps } = makeDeps(makeApi({ listAllowedKeyLookups: async () => rows }));
    expect(await captureJson(() => memberAllowed(json, deps))).toEqual({
      allowed: [
        { email: "alice@example.com", allowedAt: "2026-12-21T00:00:00.000Z" },
        { email: "bad\u001b[2J@example.com", allowedAt: "2026-12-20T00:00:00.000Z" },
      ],
    });

    const list = capturePrinter();
    renderAllowedLookups(rows, list.to);
    expect(list.lines).toEqual([
      "EMAIL                SINCE",
      "alice@example.com    2026-12-21",
      "bad?[2J@example.com  2026-12-20",
    ]);

    const empty = capturePrinter();
    renderAllowedLookups([], empty.to);
    expect(empty.lines).toEqual([
      expect.stringMatching(/^\S Nobody is allowed to find you by email$/),
    ]);
  });

  test("each one needs a session", async () => {
    const { deps } = makeDeps(makeApi(), { hasSession: async () => false });
    for (const run of [
      () => memberAllow("alice@example.com", json, deps),
      () => memberAllowed(json, deps),
      () => memberDisallow("alice@example.com", json, deps),
    ]) {
      const { code, payload } = await captureJsonFailure(run);
      expect(code).toBe(1);
      expect(payload.error.code).toBe("not_logged_in");
    }
  });

  test("a malformed email is invalid_option and never sent", async () => {
    const { deps } = makeDeps(makeApi());
    for (const email of ["", "alice", "alice@example"]) {
      for (const run of [memberAllow, memberDisallow]) {
        const { payload } = await captureJsonFailure(() => run(email, json, deps));
        expect(payload.error).toEqual({
          code: "invalid_option",
          message: "Enter a valid email address.",
        });
      }
    }
  });

  test("an email that isn't in the list is item_not_found", async () => {
    const { deps } = makeDeps(makeApi({ disallowKeyLookup: async () => ({ removed: false }) }));
    const { code, payload } = await captureJsonFailure(() =>
      memberDisallow("Alice@example.com", json, deps),
    );
    expect(code).toBe(1);
    expect(payload.error).toEqual({
      code: "item_not_found",
      message: "alice@example.com is not in your list. Check `relic member allowed`.",
    });
  });

  test("the server's refusals keep their message and get a code", async () => {
    const cases: Array<[Record<string, string | number>, Record<string, unknown>]> = [
      [{ code: "INVALID_ARGUMENTS" }, { code: "invalid_option" }],
      [
        { code: "RATE_LIMIT_EXCEEDED", limit: 100 },
        { code: "limit_reached", limit: 100 },
      ],
      [
        { code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 7 },
        { code: "rate_limited", retryAfterSeconds: 7 },
      ],
    ];
    for (const [server, expected] of cases) {
      const { deps } = makeDeps(
        makeApi({
          allowKeyLookup: async () => {
            throw new ConvexError({ ...server, message: "Refused." });
          },
        }),
      );
      const { payload } = await captureJsonFailure(() =>
        memberAllow("alice@example.com", json, deps),
      );
      expect(payload.error).toEqual({ ...expected, message: "Refused." } as typeof payload.error);
    }
  });
});
