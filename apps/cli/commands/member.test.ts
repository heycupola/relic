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
import type { ServiceAccount } from "../lib/api";
import { NO_PASSWORD_MESSAGE } from "../lib/cli";
import { ProjectKeyError } from "../lib/crypto";
import type { JsonErrorDetails } from "../lib/json";
import { capturePrinter, plain as unstyled } from "../lib/ui.capture";
import {
  buildMemberListJson,
  type MemberApi,
  type MemberDeps,
  type MemberHandlers,
  type MemberRecord,
  memberAdd,
  memberList,
  memberRemove,
  memberRole,
  prepareRotation,
  registerMemberCommands,
  renderMemberList,
  resolveMember,
  type ShareProjectResult,
} from "./member";

const PASSWORD = "Synthetic owner password 123!";
const SA_TOKEN = "relic_sa_test_token";
const PROJECT_ID = "project_1";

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
    listMembers: unexpected("listMembers"),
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
    ...overrides,
  };
}

function makeDeps(
  api: MemberApi,
  overrides: Partial<MemberDeps> & { interactive?: boolean; confirmResult?: boolean } = {},
) {
  const exits: number[] = [];
  const sleeps: number[] = [];
  const confirmations: string[] = [];
  const { interactive = false, confirmResult = false, ...rest } = overrides;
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
    isInteractive: () => interactive,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    exit: async (code) => {
      exits.push(code);
      throw new ExitError(code);
    },
    ...rest,
  };
  return { deps, exits, sleeps, confirmations };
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
  test("registers list, add, role and remove", () => {
    const { program } = setupCli();
    const member = program.commands.find((cmd) => cmd.name() === "member");
    expect(member?.commands.map((cmd) => cmd.name())).toEqual(["list", "add", "role", "remove"]);
  });

  test("parses list, add and remove options", async () => {
    const { calls, parse } = setupCli();
    await parse("member", "list", "--json", "-p", "proj_1");
    await parse("member", "add", "alice@example.com", "--yes", "--json");
    await parse("member", "remove", "share_1", "--yes", "--no-rotate", "--json", "-p", "proj_1");
    await parse("member", "remove", "alice@example.com");
    expect(plain(calls)).toEqual([
      ["list", { project: "proj_1", json: true }],
      ["add", "alice@example.com", { yes: true, json: true }],
      ["remove", "share_1", { yes: true, rotate: false, json: true, project: "proj_1" }],
      ["remove", "alice@example.com", { rotate: true }],
    ]);
  });

  test("requires an email or member identifier", async () => {
    const { parse } = setupCli();
    for (const argv of [
      ["member", "add"],
      ["member", "remove"],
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
      memberAdd(" alice@example.com ", { project: PROJECT_ID, json: true }, deps),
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
      memberAdd("alice@example.com", { project: PROJECT_ID, json: true }, deps),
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
        memberAdd("alice@example.com", { json: true }, deps),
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
      memberAdd("alice@example.com", { project: PROJECT_ID, json: true, yes: true }, deps),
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
      memberAdd("alice@example.com", { project: PROJECT_ID, json: true }, deps),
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
      memberAdd("alice@example.com", { json: true, ...options }, makeDeps(api).deps),
    );
    return payload.error;
  }

  async function addText(api: MemberApi): Promise<string> {
    let written = "";
    const spy = spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      written += String(chunk);
      return true;
    });
    try {
      await memberAdd("alice@example.com", {}, makeDeps(api).deps).catch(() => {});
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
    expect(await addText(api)).toContain(refused);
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
