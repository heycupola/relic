import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as prompts from "@clack/prompts";
import * as auth from "@repo/auth";
import {
  encryptBoundSecret,
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  exportPublicKey,
  generateAESKey,
  generateRSAKeyPair,
  generateSalt,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { Command, CommanderError } from "commander";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import {
  type AccessRequestSummary,
  type AccessReview,
  type ApprovalSource,
  type ApprovalSubmission,
  fingerprintPublicKey,
  type IncomingAccessRequest,
} from "../lib/access-request";
import * as apiModule from "../lib/api";
import { NO_KEYS_MESSAGE, NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import * as config from "../lib/config";
import * as consent from "../lib/desktop-consent";
import type { JsonErrorCode } from "../lib/json";
import * as telemetry from "../lib/telemetry";
import { capturePrinter, plain as unstyled } from "../lib/ui.capture";
import {
  type AccessHandlers,
  type AccessApproveOptions,
  type AccessOverrideOptions,
  type AccessUnprotectOptions,
  accessApprove,
  accessDeny,
  accessList,
  accessOverride,
  accessProtect,
  accessRequest,
  accessRevoke,
  accessUnprotect,
  isProPlanErrorCode,
  registerAccessCommands,
  renderAccessList,
  renderAccessReview,
  renderOverride,
  renderSentRequest,
} from "./access";

type Call = [keyof AccessHandlers, ...unknown[]];

function setup() {
  const calls: Call[] = [];
  const arity: Record<keyof AccessHandlers, number> = {
    request: 1,
    list: 1,
    approve: 2,
    deny: 1,
    revoke: 1,
    run: 3,
    protect: 1,
    unprotect: 1,
    override: 1,
  };
  const record =
    (name: keyof AccessHandlers) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args.slice(0, arity[name])]);
    };
  const handlers: AccessHandlers = {
    request: record("request"),
    list: record("list"),
    approve: record("approve"),
    deny: record("deny"),
    revoke: record("revoke"),
    run: record("run"),
    protect: record("protect"),
    unprotect: record("unprotect"),
    override: record("override"),
  };
  const program = new Command()
    .name("relic")
    .enablePositionalOptions()
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} });
  registerAccessCommands(program, handlers);
  const parse = (...argv: string[]) => program.parseAsync(argv, { from: "user" });
  return { calls, program, parse };
}

function plain(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

describe("registerAccessCommands", () => {
  test("registers the access subcommands", () => {
    const { program } = setup();
    const access = program.commands.find((cmd) => cmd.name() === "access");
    expect(access?.commands.map((cmd) => cmd.name())).toEqual([
      "request",
      "protect",
      "unprotect",
      "override",
      "list",
      "approve",
      "deny",
      "revoke",
      "run",
    ]);
  });

  test("parses the request form onboarding uses", async () => {
    const { calls, parse } = setup();
    await parse(
      "access",
      "request",
      "-e",
      "development",
      "--folder",
      "api",
      "-p",
      "proj_1",
      "--keys",
      "DATABASE_URL,STRIPE_SECRET_KEY",
    );
    expect(plain(calls)).toEqual([
      [
        "request",
        {
          environment: "development",
          folder: "api",
          project: "proj_1",
          keys: "DATABASE_URL,STRIPE_SECRET_KEY",
        },
      ],
    ]);
  });

  test("accepts duration, reason and JSON output", async () => {
    const { calls, parse } = setup();
    await parse(
      "access",
      "request",
      "-e",
      "dev",
      "-k",
      "A",
      "-d",
      "30m",
      "--reason",
      "why",
      "--json",
    );
    expect(plain(calls[0]![1])).toMatchObject({ duration: "30m", reason: "why", json: true });
  });

  test("accepts an all-keys protected environment request", async () => {
    const { calls, parse } = setup();
    await parse("access", "request", "-e", "production", "--all", "-d", "1h");
    expect(plain(calls)).toEqual([
      ["request", { environment: "production", all: true, duration: "1h" }],
    ]);
  });

  test("parses protect, unprotect and break-glass override", async () => {
    const { calls, parse } = setup();
    await parse("access", "protect", "-e", "production", "-p", "proj_1");
    await parse("access", "unprotect", "-e", "production");
    await parse(
      "access",
      "override",
      "-e",
      "production",
      "-f",
      "api",
      "--all",
      "-d",
      "30m",
      "--reason",
      "INC-123 hotfix",
      "--json",
    );
    expect(plain(calls)).toEqual([
      ["protect", { environment: "production", project: "proj_1" }],
      ["unprotect", { environment: "production" }],
      [
        "override",
        {
          environment: "production",
          folder: "api",
          all: true,
          duration: "30m",
          reason: "INC-123 hotfix",
          json: true,
        },
      ],
    ]);
  });

  test.each([
    [["access", "protect", "--folder-id", "f"], "commander.unknownOption"],
    [["access", "unprotect", "--folder-id", "f"], "commander.unknownOption"],
    [["access", "override", "-e", "production", "--all"], "commander.missingMandatoryOptionValue"],
    [["access", "approve"], "commander.missingArgument"],
    [["access", "run", "req_1"], "commander.missingArgument"],
  ])("rejects %p", async (argv, code) => {
    const { calls, parse } = setup();
    const error = await parse(...argv).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(CommanderError);
    expect((error as CommanderError).code).toBe(code);
    expect(calls).toHaveLength(0);
  });

  test("takes an environment and a folder by ID", async () => {
    const { calls, parse } = setup();
    await parse("access", "request", "--environment-id=env_1", "--folder-id=folder_1", "--all");
    await parse("access", "protect", "--environment-id=env_1");
    await parse("access", "unprotect", "--environment-id=env_1");
    const more = ["--all", "--reason", "why"];
    await parse("access", "override", "--environment-id=env_1", "--folder-id=folder_1", ...more);
    const ids = { environmentId: "env_1", folderId: "folder_1" };
    expect(plain(calls)).toEqual([
      ["request", { ...ids, all: true }],
      ["protect", { environmentId: "env_1" }],
      ["unprotect", { environmentId: "env_1" }],
      ["override", { ...ids, all: true, reason: "why" }],
    ]);
  });

  test("passes the command and its options through untouched", async () => {
    const { calls, parse } = setup();
    await parse("access", "run", "req_1", "--", "node", "-e", "console.log(1)", "--inherit-env");
    expect(plain(calls)).toEqual([
      ["run", "req_1", ["node", "-e", "console.log(1)", "--inherit-env"], {}],
    ]);
  });

  test("parses relic options before -- and never runs them as the command", async () => {
    const { calls, parse } = setup();
    await parse(
      "access",
      "run",
      "req_1",
      "--inherit-env",
      "--",
      "npm",
      "run",
      "dev",
      "--port",
      "3",
    );
    await parse("access", "run", "--inherit-env", "req_1", "--", "env");
    expect(plain(calls)).toEqual([
      ["run", "req_1", ["npm", "run", "dev", "--port", "3"], { inheritEnv: true }],
      ["run", "req_1", ["env"], { inheritEnv: true }],
    ]);
  });

  test("requires -- before command options so they can't be mistaken for relic's", async () => {
    const { calls, parse } = setup();
    const error = await parse("access", "run", "req_1", "node", "--version").catch((err) => err);
    expect((error as CommanderError).code).toBe("commander.unknownOption");
    expect(calls).toHaveLength(0);
  });

  test("routes list, approve, deny and revoke", async () => {
    const { calls, parse } = setup();
    await parse("access", "list", "--all", "-p", "proj_1");
    await parse("access", "approve", "req_1", "--duration", "2h");
    await parse("access", "deny", "req_2");
    await parse("access", "revoke", "req_3");
    expect(plain(calls)).toEqual([
      ["list", { all: true, project: "proj_1" }],
      ["approve", "req_1", { duration: "2h" }],
      ["deny", "req_2"],
      ["revoke", "req_3"],
    ]);
  });

  test("passes --json to protect, unprotect, deny and revoke", async () => {
    const { calls, program, parse } = setup();
    const decisions: unknown[] = [];
    const access = program.commands.find((cmd) => cmd.name() === "access")!;
    for (const name of ["deny", "revoke"]) {
      access.commands
        .find((cmd) => cmd.name() === name)!
        .hook("preAction", (_, command) => {
          decisions.push([name, command.opts()]);
        });
    }
    await parse("access", "protect", "-e", "dev", "--json");
    await parse("access", "unprotect", "-e", "dev", "--json");
    await parse("access", "deny", "req_1", "--json");
    await parse("access", "revoke", "req_1", "--json");
    expect(plain(calls.slice(0, 2))).toEqual([
      ["protect", { environment: "dev", json: true }],
      ["unprotect", { environment: "dev", json: true }],
    ]);
    expect(plain(decisions)).toEqual([
      ["deny", { json: true }],
      ["revoke", { json: true }],
    ]);
  });

  test("recognizes Pro plan error codes for upgrade prompts", () => {
    expect(isProPlanErrorCode("PRO_PLAN_REQUIRED")).toBe(true);
    expect(isProPlanErrorCode("PROTECTED_ENVIRONMENT_PRO_REQUIRED")).toBe(true);
    expect(isProPlanErrorCode("PROTECTED_ENVIRONMENT_ACCESS_REQUIRED")).toBe(false);
    expect(isProPlanErrorCode(undefined)).toBe(false);
  });
});

describe("access output", () => {
  const HOUR_MS = 60 * 60 * 1000;
  const FILED = new Date(0).toLocaleString();
  const own: AccessRequestSummary = {
    id: "req_1",
    projectId: "proj_1",
    environment: "development",
    folder: "api",
    keys: ["DATABASE_URL", "STRIPE_KEY"],
    reason: null,
    status: "approved",
    endReason: null,
    requestedDurationMs: HOUR_MS,
    recipientKeyFingerprint: "ab12cd34ef56ab78cd90",
    createdAt: 0,
    pendingUntil: 0,
    expiresAt: HOUR_MS,
  } as AccessRequestSummary;
  const incoming: IncomingAccessRequest = {
    ...own,
    status: "pending",
    reason: "bad\u001b[2Jtext",
    projectName: "Shop",
    requester: { id: "user_1", email: "alice@example.com", emailVerified: false, name: "Alice" },
  };

  test("lists each request in a block, and marks an unverified email", () => {
    const { lines, to } = capturePrinter();
    renderAccessList([incoming], [own], to, 0);
    expect(lines).toEqual([
      "Requests to your projects",
      "",
      "ID         req_1",
      "Status     pending",
      "From       alice@example.com (email not verified)",
      "Key        AB12 CD34 EF56 AB78",
      "Project    Shop",
      "Asked for  development/api (as typed by the requester)",
      "Keys       DATABASE_URL, STRIPE_KEY",
      "Reason     bad?[2Jtext",
      `Filed      ${FILED}`,
      "",
      "Your requests",
      "",
      "ID       req_1",
      "Status   approved, 1h left",
      "Project  proj_1",
      "Source   development/api",
      "Keys     DATABASE_URL, STRIPE_KEY",
      `Filed    ${FILED}`,
    ]);
  });

  test("names the type of a protected read and why a request ended", () => {
    const { lines, to } = capturePrinter();
    renderAccessList(
      [],
      [
        {
          ...own,
          status: "invalidated",
          endReason: "key_rotated",
          kind: "protected_read",
          via: "break_glass",
          allKeys: true,
        },
      ],
      to,
      0,
    );
    expect(lines).toContain("Status   invalidated (key rotated)");
    expect(lines).toContain("Type     break-glass override");
    expect(lines).toContain("Keys     all keys");
  });

  test("a sent request ends with the two commands to run", () => {
    const { lines, to } = capturePrinter();
    renderSentRequest(own, to);
    expect(lines).toEqual([
      "",
      "ID        req_1",
      "Source    development/api",
      "Keys      DATABASE_URL, STRIPE_KEY",
      "Duration  1h once approved",
      "Your key  AB12 CD34 EF56 AB78 CD90",
      "",
      "Send the ID and your key fingerprint to the project owner. They approve with relic access approve req_1.",
      "Once approved, run your command with relic access run req_1 -- <command>.",
    ]);
  });

  test("an override shows its reason and says who was told", () => {
    const { lines, to } = capturePrinter();
    renderOverride({ ...own, reason: "INC-123 hotfix" }, to);
    expect(lines).toEqual([
      "",
      "ID       req_1",
      "Source   development/api",
      "Keys     DATABASE_URL, STRIPE_KEY",
      `Expires  ${new Date(HOUR_MS).toLocaleString()}`,
      "Reason   INC-123 hotfix",
      "",
      "Every project owner was notified and the override was written to the audit log.",
    ]);
  });

  test("a review shows the real source, the full fingerprint and what was typed", () => {
    const { lines, to } = capturePrinter();
    renderAccessReview(
      {
        review: {
          request: incoming,
          source: { environmentName: "production", folderName: null },
        },
        recipientKeyFingerprint: own.recipientKeyFingerprint,
        durationMs: HOUR_MS,
      } as Parameters<typeof renderAccessReview>[0],
      to,
    );
    expect(lines.slice(0, 6)).toEqual([
      "Request   req_1",
      "From      Alice <alice@example.com>",
      "Key       AB12 CD34 EF56 AB78 CD90",
      "Project   Shop",
      'Source    production (requested as "development/api")',
      "Keys      DATABASE_URL, STRIPE_KEY",
    ]);
    expect(lines[6]).toStartWith("Duration  1h (until ");
    expect(lines.slice(7)).toEqual([
      "Reason    bad?[2Jtext",
      "",
      "Check the key fingerprint with the requester over a channel you trust before approving.",
      "They receive these values only, never the project key, until the grant expires.",
      "",
    ]);
  });
});

describe("relic access protect", () => {
  const spies: Array<{ mockRestore: () => void }> = [];
  let written: string;

  beforeEach(() => {
    written = "";
    spies.push(
      spyOn(auth, "validateSession").mockResolvedValue({
        isValid: true,
        isExpired: false,
      } as Awaited<ReturnType<typeof auth.validateSession>>),
      spyOn(apiModule, "getApi").mockReturnValue({
        getProjectEnvironments: async () => [{ id: "env_1", name: "St. Mary" }],
        setEnvironmentProtection: async () => {},
      } as unknown as apiModule.ProtectedApi),
      spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
        written += String(chunk);
        return true;
      }),
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  test("quotes the name of the environment", async () => {
    await accessProtect({ environment: "st. mary", project: "proj_1" });
    expect(written).toContain('"St. Mary" is now protected');
  });
});

describe("--json", () => {
  const spies: Array<{ mockRestore: () => void }> = [];
  const MODE_VARIABLES = ["RELIC_API_KEY", "RELIC_SERVICE_TOKEN", "RELIC_PROJECT_ID"] as const;
  let savedEnv: Array<string | undefined>;
  let stdout: string[];
  let stderr: string;
  let exits: number[];
  let session: boolean;
  let sent: unknown[];
  let respond: (args: unknown) => unknown;
  let protect: (id: string, isProtected: boolean) => unknown;

  const row = {
    id: "req_1",
    projectId: "proj_1",
    environment: "production",
    folder: null,
    keys: ["A", "B"],
    reason: "INC-123",
    status: "invalidated",
    endReason: "key_rotated",
    requestedDurationMs: 3_600_000,
    recipientKeyFingerprint: "ab12",
    createdAt: 1_700_000_000_000,
    pendingUntil: 1_700_000_100_000,
    expiresAt: null,
    fetchCount: 0,
    lastFetchedAt: null,
  } as AccessRequestSummary;
  const rowJson = {
    id: "req_1",
    status: "invalidated",
    projectId: "proj_1",
    environment: "production",
    folder: null,
    keys: ["A", "B"],
    kind: "secrets",
    allKeys: false,
    approvedBy: null,
    via: null,
    reason: "INC-123",
    endReason: "key_rotated",
    createdAt: 1_700_000_000_000,
    requestedDurationMs: 3_600_000,
    pendingUntil: 1_700_000_100_000,
    expiresAt: null,
    recipientKeyFingerprint: "ab12",
    environmentId: null,
    folderId: null,
  };

  beforeEach(() => {
    savedEnv = MODE_VARIABLES.map((name) => process.env[name]);
    for (const name of MODE_VARIABLES) delete process.env[name];
    stdout = [];
    stderr = "";
    exits = [];
    session = true;
    sent = [];
    respond = () => row;
    protect = (_id, isProtected) => ({ success: true, isProtected });
    const call = async (_reference: unknown, args: unknown) => {
      sent.push(args);
      return respond(args);
    };
    spies.push(
      spyOn(auth, "validateSession").mockImplementation(
        async () =>
          ({ isValid: session, isExpired: false }) as Awaited<
            ReturnType<typeof auth.validateSession>
          >,
      ),
      spyOn(config, "findConfig").mockResolvedValue(null),
      spyOn(consent, "assertDesktopAllowed").mockReturnValue(undefined),
      spyOn(consent, "readTicket").mockResolvedValue("0".repeat(64)),
      spyOn(consent, "requestDesktopConsent").mockResolvedValue(undefined),
      spyOn(apiModule, "getApi").mockReturnValue({
        withClient: (run: (client: unknown) => unknown) => run({ query: call, mutation: call }),
        getProject: async () => ({ id: "proj_1", name: "Shop", canManage: true }),
        getProjectEnvironments: async () => [
          { id: "env_1", name: "Production", slug: "production", isProtected: true },
          { id: "env_2", name: "env_1", slug: "env_1", isProtected: true },
        ],
        getEnvironmentData: async (id: string) => ({
          secrets: [],
          folders: id === "env_1" ? [{ id: "folder_1", name: "API" }] : [],
        }),
        setEnvironmentProtection: async (id: string, isProtected: boolean) =>
          protect(id, isProtected),
      } as unknown as apiModule.ProtectedApi),
      spyOn(telemetry, "exitWithTelemetry").mockImplementation(async (code) => {
        exits.push(code);
        return undefined as never;
      }),
      spyOn(console, "log").mockImplementation((text: unknown) => {
        stdout.push(String(text));
      }),
      spyOn(console, "error").mockImplementation((text: unknown) => {
        stderr += `${String(text)}\n`;
      }),
      spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
        stderr += String(chunk);
        return true;
      }),
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    MODE_VARIABLES.forEach((name, index) => {
      const value = savedEnv[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  });

  function document() {
    expect(stdout).toHaveLength(1);
    return JSON.parse(stdout.splice(0)[0]!);
  }

  /** The envelope, and the text beside it on stderr without its symbol. */
  function failure() {
    const { error } = document();
    expect(exits.splice(0)).toEqual([1]);
    const text = unstyled(stderr).trim().replace(/^\S+ /, "");
    stderr = "";
    return { ...error, text };
  }

  function reject(code: string, message: string, more: Record<string, string | boolean> = {}) {
    respond = () => {
      throw new ConvexError({ code, message, ...more });
    };
  }

  const protectOptions = { environment: "production", project: "proj_1", json: true };
  const requestOptions = { ...protectOptions, keys: "B,A" };
  const overrideOptions = {
    ...requestOptions,
    reason: "INC-123",
    desktop: true,
    stdin: true,
  };

  test("protect prints the stored name and what the server returned", async () => {
    await accessProtect(protectOptions);
    expect(document()).toEqual({
      projectId: "proj_1",
      environment: "Production",
      isProtected: true,
    });
    protect = () => ({ success: true, isProtected: false });
    await accessProtect(protectOptions);
    expect(document()).toMatchObject({ isProtected: false });
    expect(stderr).toBe("");
    expect(exits).toEqual([]);
  });

  test("deny and revoke print the status of the server", async () => {
    respond = () => ({ status: "denied" });
    await accessDeny("req_1", { json: true });
    expect(document()).toEqual({ id: "req_1", status: "denied" });
    for (const status of ["denied", "revoked", "cancelled"]) {
      respond = () => ({ status });
      await accessRevoke("req_1", { json: true });
      expect(document()).toEqual({ id: "req_1", status });
    }
    expect(stderr).toBe("");
    expect(exits).toEqual([]);
  });

  test("the new flags print a failure on stdout only", async () => {
    await accessProtect({ ...protectOptions, environment: "nope" });
    expect(failure()).toEqual({
      code: "environment_not_found",
      message: 'Environment "nope" not found. Available: Production, env_1',
      text: "",
    });
    await accessUnprotect({ environment: "production", review: true, json: true });
    expect(failure()).toMatchObject({ code: "no_config", text: "" });
    protect = () => {
      throw new ConvexError({
        code: "PROTECTED_ENVIRONMENT_PRO_REQUIRED",
        message: "Needs Pro.",
      });
    };
    await accessProtect(protectOptions);
    expect(failure()).toEqual({
      code: "plan_required",
      message: `Needs Pro. Upgrade at ${apiModule.UPGRADE_URL}`,
      upgradeUrl: apiModule.UPGRADE_URL,
      text: "",
    });
    reject("REQUEST_NOT_FOUND", "Access request not found");
    await accessDeny("req_1", { json: true });
    expect(failure()).toEqual({
      code: "request_not_found",
      message: "Access request not found",
      text: "",
    });
    session = false;
    await accessRevoke("req_1", { json: true });
    expect(failure()).toEqual({
      code: "not_logged_in",
      message: NOT_LOGGED_IN_MESSAGE,
      text: "",
    });
  });

  test("request, override and list carry the reasons and the creation time", async () => {
    await accessRequest(requestOptions);
    expect(document()).toEqual(rowJson);
    await accessOverride(overrideOptions);
    expect(document()).toEqual(rowJson);

    respond = (args) =>
      "projectId" in (args as object)
        ? []
        : [row, { ...row, id: "req_2", reason: null, endReason: null }];
    await accessList({ project: "proj_1", json: true });
    expect(document()).toEqual({
      incoming: [],
      outgoing: [rowJson, { ...rowJson, id: "req_2", reason: null, endReason: null }],
    });
    expect(stderr).toBe("");
  });

  test("the rows of both lists carry the IDs of the server, and null from an older one", async () => {
    const incoming = { ...row, projectName: "Shop", requester: { id: "user_1" } };
    const ids = { environmentId: "env_1", folderId: "folder_1" };
    const list = async (more: object) => {
      respond = (args) => [{ ...("projectId" in (args as object) ? incoming : row), ...more }];
      await accessList({ project: "proj_1", json: true });
      return document();
    };
    expect(await list(ids)).toEqual({
      incoming: [{ ...incoming, ...ids }],
      outgoing: [{ ...rowJson, ...ids }],
    });
    expect(await list({})).toEqual({
      incoming: [{ ...incoming, environmentId: null, folderId: null }],
      outgoing: [rowJson],
    });
  });

  test("list refuses a project that is unknown, but not one that the person asked for", async () => {
    let open: unknown[] = [];
    let all: unknown[] = [{ ...row, projectId: "proj_2" }];
    respond = (args) => {
      if ("projectId" in (args as object)) {
        throw new ConvexError({ code: "PROJECT_NOT_FOUND", message: "Project not found" });
      }
      return (args as { includeClosed: boolean }).includeClosed ? all : open;
    };
    for (const flags of [{}, { all: true }]) {
      await accessList({ project: "Shop", json: true, ...flags });
      expect(failure()).toEqual({
        code: "project_not_found",
        message: "Project not found",
        text: "Project not found",
      });
    }
    all = [row];
    await accessList({ project: "proj_1", json: true });
    expect(document()).toEqual({ incoming: [], outgoing: [] });
    all = [];
    open = [row];
    await accessList({ project: "proj_1", json: true });
    expect(document()).toEqual({ incoming: [], outgoing: [rowJson] });
    expect(exits).toEqual([]);
  });

  test("an identical request names the one that waits", async () => {
    const message = "An identical request is already pending (req_7)";
    reject("RESOURCE_ALREADY_EXISTS", message, { requestId: "req_7" });
    await accessRequest(requestOptions);
    expect(failure()).toEqual({
      code: "request_exists",
      message,
      requestId: "req_7",
      text: message,
    });
    // An older server puts the ID into the sentence alone.
    reject("RESOURCE_ALREADY_EXISTS", message);
    await accessRequest(requestOptions);
    expect(failure()).toEqual({ code: "failed", message, text: message });
  });

  test("an account without keys is no_keys, with the command that creates them", async () => {
    // The server's sentence names the terminal UI, which the standalone binary does not have.
    reject("INVALID_RESOURCE_STATE", "Set up your encryption keys. Run `relic` first.", {
      noKeys: true,
    });
    for (const run of [
      () => accessRequest(requestOptions),
      () => accessOverride(overrideOptions),
    ]) {
      await run();
      expect(failure()).toMatchObject({ code: "no_keys", message: NO_KEYS_MESSAGE });
    }
    expect(NO_KEYS_MESSAGE).toContain("relic password set");
  });

  test("deny and revoke tell a missing request from a closed one", async () => {
    for (const run of [accessDeny, accessRevoke]) {
      reject("REQUEST_NOT_FOUND", "Access request not found");
      await run("req_1", { json: true });
      expect(failure().code).toBe("request_not_found");
      const message = "This request is already denied";
      reject("INVALID_OPERATION", message, { requestClosed: true });
      await run("req_1", { json: true });
      expect(failure()).toEqual({ code: "request_closed", message, text: "" });
      reject("INVALID_OPERATION", "Another refusal");
      await run("req_1", { json: true });
      expect(failure().code).toBe("failed");
    }
  });

  test("an ID is matched as an ID and never as a name", async () => {
    const written: string[] = [];
    protect = (id, isProtected) => {
      written.push(id);
      return { success: true, isProtected };
    };
    const base = { project: "proj_1", json: true };
    await accessProtect({ ...base, environmentId: "env_1" });
    expect(document()).toMatchObject({ environment: "Production" });
    expect(written).toEqual(["env_1"]);
    await accessProtect({ ...base, environmentId: "Production" });
    expect(failure().code).toBe("environment_not_found");

    const selection = { ...base, keys: "A" };
    await accessRequest({ ...selection, environmentId: "env_1", folderId: "folder_1" });
    document();
    await accessRequest({ ...selection, environment: "PRODUCTION", folderId: "folder_1" });
    document();
    await accessRequest({ ...selection, environmentId: "env_1", folder: "api" });
    document();
    expect(sent).toEqual(
      ["API", "API", "api"].map((folder) => ({
        projectId: "proj_1",
        environment: "Production",
        folder,
        keys: ["A"],
        allKeys: false,
        durationMs: undefined,
        reason: undefined,
      })),
    );
    await accessRequest({ ...selection, environmentId: "env_2", folderId: "folder_1" });
    expect(failure()).toMatchObject({
      code: "folder_not_found",
      message: 'Folder "folder_1" not found in environment "env_1".',
    });
    expect(sent).toHaveLength(3);
  });

  test("a name and an ID for the same thing, or neither, is invalid_option", async () => {
    const base = { project: "proj_1", json: true };
    const both = { environment: "production", environmentId: "env_1" };
    const folders = { environment: "production", folder: "api", folderId: "folder_1" };
    const environmentText = "Use either --environment or --environment-id, not both.";
    const folderText = "Use either --folder or --folder-id, not both.";
    const missingText = "Provide --environment <name> or --environment-id <id>.";
    const review = { ...base, review: true };
    const more = { keys: "A", reason: "why" };
    const runs: Array<[() => Promise<void>, string]> = [
      [() => accessProtect({ ...base, ...both }), environmentText],
      [() => accessProtect(base), missingText],
      [() => accessUnprotect({ ...review, ...both }), environmentText],
      [() => accessUnprotect(review), missingText],
      [() => accessRequest({ ...base, ...more, ...both }), environmentText],
      [() => accessRequest({ ...base, ...more, ...folders }), folderText],
      [() => accessRequest({ ...base, ...more }), missingText],
      [() => accessOverride({ ...review, ...more, ...both }), environmentText],
      [() => accessOverride({ ...review, ...more, ...folders }), folderText],
      [() => accessOverride({ ...review, ...more }), missingText],
    ];
    for (const [run, message] of runs) {
      await run();
      expect(failure()).toMatchObject({ code: "invalid_option", message });
    }
    expect(sent).toEqual([]);
  });

  const commands: Array<[string, (project?: string) => Promise<void>]> = [
    ["request", (project) => accessRequest({ ...requestOptions, project })],
    ["override", (project) => accessOverride({ ...overrideOptions, project })],
    ["list", (project) => accessList({ project, json: true })],
  ];

  test.each(commands)("%s prints the envelope and keeps the text", async (_name, run) => {
    reject("PROJECT_INACCESSIBLE", "The project is archived");
    await run("proj_1");
    const message = "The project is archived";
    expect(failure()).toEqual({ code: "project_inaccessible", message, text: message });

    reject("PRO_PLAN_REQUIRED", "Needs Pro.");
    await run("proj_1");
    expect(failure()).toEqual({
      code: "plan_required",
      message: `Needs Pro. Upgrade at ${apiModule.UPGRADE_URL}`,
      upgradeUrl: apiModule.UPGRADE_URL,
      text: "Needs Pro.",
    });

    sent = [];
    session = false;
    await run("proj_1");
    expect(failure()).toEqual({
      code: "not_logged_in",
      message: NOT_LOGGED_IN_MESSAGE,
      text: unstyled(NOT_LOGGED_IN_MESSAGE),
    });
    session = true;
    for (const name of ["RELIC_API_KEY", "RELIC_SERVICE_TOKEN"]) {
      process.env[name] = "synthetic";
      await run("proj_1");
      delete process.env[name];
      const failed = failure();
      expect(failed.code).toBe("invalid_option");
      expect(failed.text).toStartWith("Access requests use your own Relic login.");
    }
    expect(sent).toEqual([]);
  });

  test("the terminal keeps the text of a plan refusal and names the upgrade page", async () => {
    protect = () => {
      throw new ConvexError({ code: "PROTECTED_ENVIRONMENT_PRO_REQUIRED", message: "Needs Pro." });
    };
    const isTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    // In a terminal the upgrade prompt waits for Enter.
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    try {
      await accessProtect({ ...protectOptions, json: false });
    } finally {
      if (isTTY) Object.defineProperty(process.stdin, "isTTY", isTTY);
      else Reflect.deleteProperty(process.stdin, "isTTY");
    }
    const text = unstyled(stderr).replace(/\s+/g, " ");
    expect(text).toContain(`Needs Pro. Upgrade at ${apiModule.UPGRADE_URL}`);
    expect(stdout).toEqual([]);
  });

  test("too many requests carry the seconds to wait", async () => {
    respond = () => {
      throw new ConvexError({
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      });
    };
    await accessDeny("req_1", { json: true });
    expect(document()).toEqual({
      error: {
        code: "rate_limited",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      },
    });
    expect(exits).toEqual([1]);
    expect(stderr).toBe("");
  });

  test("request and override check their options before any request", async () => {
    const bad = [
      { keys: "A", all: true },
      { keys: undefined },
      { keys: "" },
      { duration: "99h" },
      { environment: "" },
      { folder: "" },
      { reason: "x".repeat(5000) },
    ];
    for (const flags of bad) {
      for (const run of [
        () => accessRequest({ ...requestOptions, ...flags }),
        () => accessOverride({ ...overrideOptions, ...flags }),
      ]) {
        await run();
        const { code, message, text } = failure();
        expect(code).toBe("invalid_option");
        expect(text).toBe(message);
      }
    }
    await accessRequest({ ...requestOptions, project: undefined });
    expect(failure().code).toBe("no_config");
    await accessOverride({ ...overrideOptions, project: undefined });
    expect(failure().code).toBe("no_config");
    expect(sent).toEqual([]);
  });

  test("a code of the backend reaches the envelope, and its text cannot drive the terminal", async () => {
    reject("ENVIRONMENT_NOT_FOUND", "No \u001b[2Jenvironment");
    await accessRequest(requestOptions);
    expect(failure()).toEqual({
      code: "environment_not_found",
      message: "No ?[2Jenvironment",
      text: "No ?[2Jenvironment",
    });
  });
});

describe("access approve for Relic Desktop", () => {
  const HOUR_MS = 60 * 60 * 1000;
  const NOW = Date.UTC(2027, 0, 2, 3, 4, 5);
  const TICKET = "fedcba9876543210".repeat(4);
  const VALUE = "synthetic-value-not-real";
  const PASSWORD = "synthetic-password";
  const REVIEW = { review: true, json: true };
  const DESKTOP = { desktop: true, stdin: true, json: true };
  const VARIABLES = [
    "RELIC_API_KEY",
    "RELIC_SERVICE_TOKEN",
    "CI",
    "GITHUB_ACTIONS",
    "GITLAB_CI",
    "CIRCLECI",
    "JENKINS_URL",
    "BUILDKITE",
  ];

  const spies: Array<{ mockRestore: () => void }> = [];
  let account: { id: string; publicKey: string; encryptedPrivateKey: string; salt: string };
  let requesterPublicKey: string;
  let fingerprint: string;
  let encryptedProjectKey: string;
  let encryptedValue: string;

  let savedEnv: Array<string | undefined>;
  let stdout: string[];
  let stderr: string;
  let exits: number[];
  let steps: string[];
  let asked: Array<[consent.ConsentAction, string]>;
  let refusal: Error | null;
  let review: AccessReview;
  let sourceOverrides: Partial<ApprovalSource>;
  let submission: ApprovalSubmission | null;
  let protectedApproval: unknown;
  let answers: Record<string, (args: never) => unknown>;

  beforeAll(async () => {
    const [owner, requester, projectKey] = await Promise.all([
      generateRSAKeyPair(),
      generateRSAKeyPair(),
      generateAESKey(),
    ]);
    const salt = generateSalt();
    account = {
      id: "user_owner",
      publicKey: await exportPublicKey(owner.publicKey),
      encryptedPrivateKey: await encryptPrivateKeyWithPassword(owner.privateKey, PASSWORD, salt),
      salt,
    };
    requesterPublicKey = await exportPublicKey(requester.publicKey);
    fingerprint = await fingerprintPublicKey(requesterPublicKey);
    encryptedProjectKey = await wrapAESKeyWithRSA(projectKey, owner.publicKey);
    encryptedValue = await encryptBoundSecret(projectKey, VALUE, {
      key: "A_KEY",
      environmentId: "env_1",
      folderId: "folder_1",
    });
  });

  beforeEach(() => {
    savedEnv = VARIABLES.map((name) => process.env[name]);
    for (const name of VARIABLES) delete process.env[name];
    stdout = [];
    stderr = "";
    exits = [];
    steps = [];
    asked = [];
    refusal = null;
    sourceOverrides = {};
    submission = null;
    protectedApproval = null;
    review = {
      request: {
        id: "req_1",
        projectId: "proj_1",
        projectName: "Shop",
        environment: "Dev",
        folder: "API",
        keys: ["A_KEY"],
        reason: "INC-123",
        status: "pending",
        endReason: null,
        requestedDurationMs: HOUR_MS,
        recipientKeyFingerprint: fingerprint,
        createdAt: 0,
        pendingUntil: 1,
        expiresAt: null,
        fetchCount: 0,
        lastFetchedAt: null,
        requester: { id: "user_1", email: "r@example.invalid", emailVerified: true, name: "R" },
      },
      requesterPublicKey,
      requesterKeyMatches: true,
      projectKeyVersion: 1,
      ownerCanApprove: true,
      source: {
        ready: true,
        problem: null,
        missingKeys: [],
        environmentId: "env_1",
        environmentName: "development",
        folderId: "folder_1",
        folderName: "api",
      },
    };

    answers = {
      getForReview: () => review,
      getApprovalSource: (): ApprovalSource => ({
        requestId: "req_1",
        projectId: "proj_1",
        requesterId: "user_1",
        recipientKeyFingerprint: fingerprint,
        environmentId: "env_1",
        environmentName: "development",
        folderId: "folder_1",
        folderName: "api",
        projectKeyVersion: 1,
        sourceFingerprint: "f".repeat(64),
        encryptedProjectKey,
        secrets: [{ key: "A_KEY", encryptedValue }],
        ...sourceOverrides,
      }),
      approve: (args: ApprovalSubmission) => {
        submission = args;
        return { expiresAt: args.expiresAt };
      },
      approveProtectedRead: (args: { expiresAt: number }) => {
        protectedApproval = args;
        return { expiresAt: args.expiresAt };
      },
    };
    const call = async (reference: FunctionReference<"query" | "mutation">, args: unknown) => {
      const name = getFunctionName(reference).split(":")[1]!;
      steps.push(name);
      return answers[name]!(args as never);
    };
    spies.push(
      spyOn(Date, "now").mockReturnValue(NOW),
      spyOn(auth, "validateSession").mockImplementation(async () => {
        steps.push("session");
        return { isValid: true, isExpired: false } as Awaited<
          ReturnType<typeof auth.validateSession>
        >;
      }),
      spyOn(auth, "unlockPrivateKey").mockImplementation(async ({ encryptedPrivateKey, salt }) => {
        steps.push("unlock");
        return decryptPrivateKeyWithPassword(encryptedPrivateKey, PASSWORD, salt);
      }),
      spyOn(apiModule, "getApi").mockReturnValue({
        withClient: (run: (client: unknown) => unknown) => run({ query: call, mutation: call }),
        getFullUser: async () => account,
      } as unknown as apiModule.ProtectedApi),
      spyOn(consent, "readTicket").mockImplementation(async () => {
        steps.push("ticket");
        return TICKET;
      }),
      spyOn(consent, "requestDesktopConsent").mockImplementation(async (action, ticket) => {
        steps.push("consent");
        asked.push([action, ticket]);
        if (refusal) throw refusal;
      }),
      spyOn(telemetry, "exitWithTelemetry").mockImplementation(async (code) => {
        exits.push(code);
        return undefined as never;
      }),
      spyOn(console, "log").mockImplementation((text: unknown) => {
        stdout.push(String(text));
      }),
      spyOn(console, "error").mockImplementation((text: unknown) => {
        stderr += String(text);
      }),
      spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
        stderr += String(chunk);
        return true;
      }),
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    VARIABLES.forEach((name, index) => {
      const value = savedEnv[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  });

  /** Runs the command and returns its one document. Nothing else may be printed. */
  async function run(options: AccessApproveOptions) {
    steps = [];
    await accessApprove("req_1", options);
    expect(stderr).toBe("");
    expect(stdout).toHaveLength(1);
    const text = stdout.splice(0)[0]!;
    for (const secret of [VALUE, TICKET, PASSWORD, encryptedValue, encryptedProjectKey]) {
      expect(text).not.toContain(secret);
    }
    return JSON.parse(text);
  }

  async function failure(options: AccessApproveOptions) {
    const document = await run(options);
    expect(exits.splice(0)).toEqual([1]);
    expect(Object.keys(document)).toEqual(["error"]);
    return document.error;
  }

  function useProtectedRead() {
    Object.assign(review.request, { kind: "protected_read", keys: [], allKeys: true });
  }

  test("--review prints the action, asks nothing and changes nothing", async () => {
    expect(await run(REVIEW)).toEqual({
      action: {
        kind: "access.approve",
        requestId: "req_1",
        requestKind: "secrets",
        projectId: "proj_1",
        projectName: "Shop",
        requesterId: "user_1",
        requesterEmail: "r@example.invalid",
        requesterName: "R",
        recipientKeyFingerprint: fingerprint,
        environmentId: "env_1",
        environment: "development",
        folderId: "folder_1",
        folder: "api",
        requestedEnvironment: "Dev",
        requestedFolder: "API",
        keys: ["A_KEY"],
        allKeys: false,
        durationMs: HOUR_MS,
        reason: "INC-123",
        projectKeyVersion: 1,
        approverId: "user_owner",
      },
    });
    expect(steps).toEqual(["session", "getForReview"]);
    expect(exits).toEqual([]);
  });

  test("--desktop asks once about what --review printed, then approves", async () => {
    const { action } = await run(REVIEW);
    expect(await run(DESKTOP)).toEqual({
      id: "req_1",
      status: "approved",
      projectId: "proj_1",
      environment: "development",
      folder: "api",
      keys: ["A_KEY"],
      allKeys: false,
      expiresAt: "2027-01-02T04:04:05.000Z",
    });
    expect(asked).toEqual([[action, TICKET]]);
    expect(JSON.stringify(asked[0]![0])).toBe(JSON.stringify(action));
    expect(steps).toEqual([
      "ticket",
      "session",
      "getForReview",
      "consent",
      "getApprovalSource",
      "unlock",
      "approve",
    ]);
    expect(submission).toMatchObject({ requestId: "req_1", expiresAt: NOW + HOUR_MS });
    expect(exits).toEqual([]);
  });

  test("the success document has its keys in the agreed order", async () => {
    expect(Object.keys(await run(DESKTOP))).toEqual([
      "id",
      "status",
      "projectId",
      "environment",
      "folder",
      "keys",
      "allKeys",
      "expiresAt",
    ]);
  });

  test("a protected read is approved without unlocking a key", async () => {
    useProtectedRead();
    const { action } = await run(REVIEW);
    expect(action).toMatchObject({ requestKind: "protected_read", keys: [], allKeys: true });
    expect(await run(DESKTOP)).toMatchObject({ status: "approved", keys: [], allKeys: true });
    expect(asked).toEqual([[action, TICKET]]);
    expect(steps).toEqual(["ticket", "session", "getForReview", "consent", "approveProtectedRead"]);
    expect(protectedApproval).toEqual({
      requestId: "req_1",
      expiresAt: NOW + HOUR_MS,
      environmentId: "env_1",
      folderId: "folder_1",
    });
  });

  test("--duration changes what is reviewed, asked and approved", async () => {
    const duration = "30m";
    const { action } = await run({ ...REVIEW, duration });
    expect(action.durationMs).toBe(HOUR_MS / 2);
    expect(await run({ ...DESKTOP, duration })).toMatchObject({
      expiresAt: "2027-01-02T03:34:05.000Z",
    });
    expect(asked[0]![0]).toEqual(action);
    expect(submission!.expiresAt).toBe(NOW + HOUR_MS / 2);
  });

  test("an invalid --duration is refused before any request", async () => {
    for (const options of [REVIEW, DESKTOP]) {
      expect((await failure({ ...options, duration: "99h" })).code).toBe("invalid_option");
      expect(steps).not.toContain("getForReview");
    }
  });

  test.each<JsonErrorCode>([
    "desktop_unavailable",
    "desktop_unsupported",
    "approval_busy",
    "approval_failed",
    "ticket_rejected",
    "review_changed",
  ])("the refusal %s passes through and approves nothing", async (code) => {
    refusal = new consent.DesktopConsentError("The text of the refusal.", code);
    expect(await failure(DESKTOP)).toEqual({ code, message: "The text of the refusal." });
    expect(steps).toEqual(["ticket", "session", "getForReview", "consent"]);
    useProtectedRead();
    expect((await failure(DESKTOP)).code).toBe(code);
    expect(steps).toEqual(["ticket", "session", "getForReview", "consent"]);
  });

  test("a source that changed after consent is review_changed", async () => {
    sourceOverrides = { environmentName: "production" };
    expect(await failure(DESKTOP)).toEqual({
      code: "review_changed",
      message: "The request changed between review and approval. Run `relic access approve` again.",
    });
    expect(steps).not.toContain("unlock");
    expect(steps).not.toContain("approve");
  });

  test("a change that the server finds at the approval is review_changed too", async () => {
    const refuse = (message: string) => () => {
      throw new ConvexError({ code: "INVALID_RESOURCE_STATE", message, reviewChanged: true });
    };
    answers.approve = refuse("The selected secrets changed during review. Run approve again.");
    expect(await failure(DESKTOP)).toEqual({
      code: "review_changed",
      message: "The selected secrets changed during review. Run approve again.",
    });

    useProtectedRead();
    answers.approveProtectedRead = refuse("The requested location changed during review.");
    expect((await failure(DESKTOP)).code).toBe("review_changed");

    // The same server code without the marker is another refusal, and stays `failed`.
    answers.approveProtectedRead = () => {
      throw new ConvexError({ code: "INVALID_RESOURCE_STATE", message: "No longer protected." });
    };
    expect(await failure(DESKTOP)).toEqual({ code: "failed", message: "No longer protected." });
  });

  test("a request that was decided during the review is request_closed", async () => {
    answers.approve = () => {
      throw new ConvexError({
        code: "INVALID_OPERATION",
        message: "This request is already denied",
        requestClosed: true,
      });
    };
    expect(await failure(DESKTOP)).toEqual({
      code: "request_closed",
      message: "This request is already denied",
    });
  });

  test("a login that changed after consent approves nothing", async () => {
    const reviewer = account;
    spies.push(
      spyOn(consent, "requestDesktopConsent").mockImplementation(async (action) => {
        expect(action).toMatchObject({ approverId: "user_owner" });
        account = { ...reviewer, id: "user_other" };
      }),
    );
    try {
      for (const prepare of [() => {}, useProtectedRead]) {
        account = reviewer;
        prepare();
        expect((await failure(DESKTOP)).code).toBe("review_changed");
        expect(steps).toEqual(["ticket", "session", "getForReview"]);
      }
    } finally {
      account = reviewer;
    }
  });

  test("a request that can't be approved is refused before consent", async () => {
    review.request.status = "denied";
    for (const options of [REVIEW, DESKTOP]) {
      expect(await failure(options)).toEqual({
        code: "request_closed",
        message: "This request is denied; only pending requests can be approved",
      });
    }
    answers.getForReview = () => {
      throw new ConvexError({ code: "REQUEST_NOT_FOUND", message: "Access request not found" });
    };
    expect((await failure(REVIEW)).code).toBe("request_not_found");
    expect(asked).toEqual([]);
  });

  test.each<[AccessApproveOptions, JsonErrorCode]>([
    [{ review: true, desktop: true, stdin: true, json: true }, "invalid_option"],
    [{ review: true, stdin: true, json: true }, "invalid_option"],
    [{ json: true }, "invalid_option"],
    [{ desktop: true, json: true }, "approval_required"],
  ])("refuses the flags %p", async (options, code) => {
    expect((await failure(options)).code).toBe(code);
    expect(steps).toEqual([]);
  });

  test.each<[AccessApproveOptions, string]>([
    [{ review: true }, "--review needs --json."],
    [{ desktop: true }, "--desktop needs --json."],
    [{ desktop: true, stdin: true }, "--desktop needs --json."],
    [{ stdin: true }, "--stdin needs --desktop."],
  ])("refuses the flags %p as text, because --json is missing", async (options, message) => {
    await accessApprove("req_1", options);
    expect(unstyled(stderr)).toContain(message);
    expect(stdout).toEqual([]);
    expect(exits).toEqual([1]);
    expect(steps).toEqual([]);
  });

  test.each(["CI", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN"])(
    "--desktop is refused with %s before the ticket is read",
    async (name) => {
      process.env[name] = "synthetic";
      expect((await failure(DESKTOP)).code).toBe("invalid_option");
      expect(steps).toEqual([]);
    },
  );

  test("without the new flags a pipe is refused with the text it always had", async () => {
    const isTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    try {
      await accessApprove("req_1", {});
    } finally {
      if (isTTY) Object.defineProperty(process.stdin, "isTTY", isTTY);
      else Reflect.deleteProperty(process.stdin, "isTTY");
    }
    expect(unstyled(stderr).replace(/\s+/g, " ")).toContain(
      "Approving access needs a person at an interactive terminal. Run this command yourself.",
    );
    expect(stdout).toEqual([]);
    expect(exits).toEqual([1]);
    expect(steps).toEqual(["session"]);
  });

  test("the parser takes the arguments the way the app passes them", async () => {
    const { calls, parse } = setup();
    await parse("access", "approve", "--duration=30m", "--review", "--json", "--", "-req");
    await parse("access", "approve", "--desktop", "--stdin", "--json", "--", "req_1");
    expect(plain(calls)).toEqual([
      ["approve", "-req", { duration: "30m", review: true, json: true }],
      ["approve", "req_1", { desktop: true, stdin: true, json: true }],
    ]);
  });
});

describe("access unprotect and access override need a person", () => {
  const MINUTE_MS = 60 * 1000;
  const TICKET = "fedcba9876543210".repeat(4);
  const REVIEW = { review: true, json: true };
  const DESKTOP = { desktop: true, stdin: true, json: true };
  const VARIABLES = [
    "RELIC_API_KEY",
    "RELIC_SERVICE_TOKEN",
    "RELIC_PROJECT_ID",
    "CI",
    "GITHUB_ACTIONS",
    "GITLAB_CI",
    "CIRCLECI",
    "JENKINS_URL",
    "BUILDKITE",
  ];
  const STREAMS = [process.stdin, process.stdout];
  const LOADED = ["session", "getProject", "getProjectEnvironments"];

  const row = {
    id: "req_1",
    projectId: "proj_1",
    environment: "Production",
    folder: "api",
    keys: ["A", "B"],
    kind: "protected_read",
    allKeys: false,
    approvedBy: "user_1",
    via: "break_glass",
    reason: "INC-123 hotfix",
    status: "approved",
    endReason: null,
    requestedDurationMs: 30 * MINUTE_MS,
    recipientKeyFingerprint: "ab12",
    createdAt: 1_700_000_000_000,
    pendingUntil: 1_700_000_000_000,
    expiresAt: 1_700_001_800_000,
    fetchCount: 0,
    lastFetchedAt: null,
  } as AccessRequestSummary;

  const spies: Array<{ mockRestore: () => void }> = [];
  let savedEnv: Array<string | undefined>;
  let savedTTY: Array<PropertyDescriptor | undefined>;
  let stdout: string[];
  let stderr: string;
  let exits: number[];
  let steps: string[];
  let asked: Array<[consent.ConsentAction, string]>;
  let questions: string[];
  let answer: string | symbol | undefined;
  let refusal: Error | null;
  let written: unknown[];
  let project: Partial<apiModule.Project>;
  let environment: Partial<apiModule.Environment>;
  let folders: Array<Pick<apiModule.Folder, "id" | "name" | "slug">>;

  function setTerminal(stdin: boolean, output: boolean) {
    [stdin, output].forEach((value, index) => {
      Object.defineProperty(STREAMS[index]!, "isTTY", { value, configurable: true });
    });
  }

  beforeEach(() => {
    savedEnv = VARIABLES.map((name) => process.env[name]);
    for (const name of VARIABLES) delete process.env[name];
    savedTTY = STREAMS.map((stream) => Object.getOwnPropertyDescriptor(stream, "isTTY"));
    setTerminal(true, true);
    stdout = [];
    stderr = "";
    exits = [];
    steps = [];
    asked = [];
    questions = [];
    answer = undefined;
    refusal = null;
    written = [];
    project = { id: "proj_1", name: "Shop", canManage: true };
    environment = { id: "env_1", name: "Production", slug: "production", isProtected: true };
    folders = [{ id: "folder_1", name: "API", slug: "api" }];
    spies.push(
      spyOn(auth, "validateSession").mockImplementation(async () => {
        steps.push("session");
        return { isValid: true, isExpired: false } as Awaited<
          ReturnType<typeof auth.validateSession>
        >;
      }),
      spyOn(config, "findConfig").mockResolvedValue(null),
      spyOn(apiModule, "getApi").mockReturnValue({
        withClient: (run: (client: unknown) => unknown) =>
          run({
            mutation: async (reference: FunctionReference<"mutation">, args: unknown) => {
              steps.push(getFunctionName(reference).split(":")[1]!);
              written.push(args);
              return row;
            },
          }),
        getProject: async () => {
          steps.push("getProject");
          return project;
        },
        getProjectEnvironments: async () => {
          steps.push("getProjectEnvironments");
          return [environment];
        },
        getEnvironmentData: async () => ({ secrets: [], folders }),
        setEnvironmentProtection: async (id: string, isProtected: boolean) => {
          steps.push("setEnvironmentProtection");
          written.push([id, isProtected]);
          return { success: true, isProtected };
        },
      } as unknown as apiModule.ProtectedApi),
      spyOn(consent, "readTicket").mockImplementation(async () => {
        steps.push("ticket");
        return TICKET;
      }),
      spyOn(consent, "requestDesktopConsent").mockImplementation(async (action, ticket) => {
        steps.push("consent");
        asked.push([action, ticket]);
        if (refusal) throw refusal;
      }),
      spyOn(prompts, "text").mockImplementation(async ({ message }) => {
        steps.push("question");
        questions.push(message);
        return answer as string;
      }),
      spyOn(telemetry, "exitWithTelemetry").mockImplementation(async (code) => {
        exits.push(code);
        return undefined as never;
      }),
      spyOn(console, "log").mockImplementation((text: unknown) => {
        stdout.push(unstyled(String(text)));
      }),
      spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
        stderr += String(chunk);
        return true;
      }),
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    STREAMS.forEach((stream, index) => {
      const descriptor = savedTTY[index];
      if (descriptor) Object.defineProperty(stream, "isTTY", descriptor);
      else Reflect.deleteProperty(stream, "isTTY");
    });
    VARIABLES.forEach((name, index) => {
      const value = savedEnv[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  });

  type Flags = consent.DesktopFlags;
  const unprotect = (flags: Flags, more: Partial<AccessUnprotectOptions> = {}) =>
    accessUnprotect({ environment: "production", project: "proj_1", ...flags, ...more });
  const override = (flags: Flags, more: Partial<AccessOverrideOptions> = {}) =>
    accessOverride({
      environment: " production ",
      project: "proj_1",
      folder: " api ",
      keys: "B,A",
      reason: "  INC-123 hotfix ",
      ...flags,
      ...more,
    });

  const unprotectAction = {
    kind: "access.unprotect",
    projectId: "proj_1",
    projectName: "Shop",
    environmentId: "env_1",
    environment: "Production",
  };
  const overrideAction = {
    kind: "access.override",
    projectId: "proj_1",
    projectName: "Shop",
    environmentId: "env_1",
    environment: "Production",
    folderId: "folder_1",
    folder: "API",
    keys: ["A", "B"],
    allKeys: false,
    durationMs: 30 * MINUTE_MS,
    reason: "INC-123 hotfix",
  };

  const commands = [
    {
      name: "unprotect",
      run: unprotect as (flags: Flags) => Promise<void>,
      what: "Removing protection",
      action: unprotectAction as consent.ConsentAction,
      mutation: "setEnvironmentProtection",
      sent: ["env_1", false] as unknown,
      document: { projectId: "proj_1", environment: "Production", isProtected: false } as object,
      question: "Type Production to remove its protection (anything else cancels)",
      review: [
        "Project      Shop",
        "Environment  Production",
        "",
        "Every member of the project can then read this environment without a grant.",
        "",
      ],
      done: '"Production" is no longer protected',
    },
    {
      name: "override",
      run: override as (flags: Flags) => Promise<void>,
      what: "A break-glass override",
      action: overrideAction as consent.ConsentAction,
      mutation: "createOverride",
      sent: {
        projectId: "proj_1",
        environment: "Production",
        folder: "API",
        keys: ["A", "B"],
        allKeys: false,
        durationMs: 30 * MINUTE_MS,
        reason: "INC-123 hotfix",
        environmentId: "env_1",
        folderId: "folder_1",
      } as unknown,
      document: {
        id: "req_1",
        status: "approved",
        projectId: "proj_1",
        environment: "Production",
        folder: "api",
        keys: ["A", "B"],
        kind: "protected_read",
        allKeys: false,
        approvedBy: "user_1",
        via: "break_glass",
        reason: "INC-123 hotfix",
        endReason: null,
        createdAt: 1_700_000_000_000,
        requestedDurationMs: 30 * MINUTE_MS,
        pendingUntil: 1_700_000_000_000,
        expiresAt: 1_700_001_800_000,
        recipientKeyFingerprint: "ab12",
        environmentId: null,
        folderId: null,
      } as object,
      question: "Type Production to record the override (anything else cancels)",
      review: [
        "Project      Shop",
        "Environment  Production",
        "Folder       API",
        "Keys         A, B",
        "Duration     30m",
        "Reason       INC-123 hotfix",
        "",
        "Every project owner is notified and the override is written to the audit log.",
        "",
      ],
      done: "Break-glass override recorded",
    },
  ];

  /** The one document of a `--json` run. */
  function document(): string {
    expect(stdout).toHaveLength(1);
    const text = stdout.splice(0)[0]!;
    expect(text + stderr).not.toContain(TICKET);
    return text;
  }

  function failure() {
    const parsed = JSON.parse(document());
    expect(Object.keys(parsed)).toEqual(["error"]);
    expect(exits.splice(0)).toEqual([1]);
    return parsed.error;
  }

  const text = () => unstyled(stderr).replace(/\s+/g, " ");

  describe.each(commands)("$name", (command) => {
    const { run, action } = command;

    test("--review prints the exact action and changes nothing", async () => {
      await run(REVIEW);
      expect(document()).toBe(JSON.stringify({ action }, null, 2));
      expect(steps).toEqual(LOADED);
      expect(written).toEqual([]);
      expect(exits).toEqual([]);
      expect(stderr).toBe("");
    });

    test("--desktop asks once about what --review printed, then does it", async () => {
      await run(REVIEW);
      const reviewed = JSON.parse(document()).action;
      steps = [];
      await run(DESKTOP);
      expect(document()).toBe(JSON.stringify(command.document, null, 2));
      expect(asked).toHaveLength(1);
      expect(asked[0]![1]).toBe(TICKET);
      expect(JSON.stringify(asked[0]![0])).toBe(JSON.stringify(reviewed));
      expect(steps).toEqual(["ticket", ...LOADED, "consent", command.mutation]);
      expect(written).toEqual([command.sent]);
      expect(exits).toEqual([]);
      expect(stderr).toBe("");
    });

    test.each<JsonErrorCode>([
      "desktop_unavailable",
      "desktop_unsupported",
      "approval_busy",
      "approval_failed",
      "ticket_rejected",
      "review_changed",
    ])("the refusal %s passes through and nothing is written", async (code) => {
      refusal = new consent.DesktopConsentError("The text of the refusal.", code);
      await run(DESKTOP);
      expect(failure()).toEqual({ code, message: "The text of the refusal." });
      expect(steps).toEqual(["ticket", ...LOADED, "consent"]);
      expect(written).toEqual([]);
      expect(questions).toEqual([]);
    });

    test("--json alone needs a person", async () => {
      await run({ json: true });
      expect(failure()).toEqual({
        code: "approval_required",
        message: `${command.what} needs a person. Run this command in a terminal, or confirm it in Relic Desktop.`,
      });
      expect(steps).toEqual([]);
    });

    test.each<[Flags, JsonErrorCode]>([
      [{ desktop: true, json: true }, "approval_required"],
      [{ review: true, desktop: true, json: true }, "invalid_option"],
      [{ review: true, desktop: true, stdin: true, json: true }, "invalid_option"],
      [{ review: true, stdin: true, json: true }, "invalid_option"],
      [{ stdin: true, json: true }, "invalid_option"],
    ])("refuses the flags %p", async (flags, code) => {
      await run(flags);
      expect(failure().code).toBe(code);
      expect(steps).toEqual([]);
    });

    test.each<[Flags, string]>([
      [{ review: true }, "--review needs --json."],
      [{ desktop: true }, "--desktop needs --json."],
      [{ desktop: true, stdin: true }, "--desktop needs --json."],
      [{ stdin: true }, "--stdin needs --desktop."],
      [{ review: true, desktop: true }, "--review and --desktop can't be used together."],
    ])("refuses the flags %p as text, because --json is missing", async (flags, message) => {
      await run(flags);
      expect(text()).toContain(message);
      expect(stdout).toEqual([]);
      expect(exits).toEqual([1]);
      expect(steps).toEqual([]);
    });

    test.each(["CI", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN"])(
      "--desktop is refused with %s before the ticket is read",
      async (name) => {
        process.env[name] = "synthetic";
        await run(DESKTOP);
        expect(failure().code).toBe("invalid_option");
        expect(steps).toEqual([]);
      },
    );

    test.each(["stdin", "stdout", "CI"])("needs a terminal: %s", async (missing) => {
      if (missing === "CI") process.env.CI = "true";
      else setTerminal(missing !== "stdin", missing !== "stdout");
      await run({});
      expect(text()).toContain(consent.needsTerminalMessage(command.what));
      expect(stdout).toEqual([]);
      expect(exits).toEqual([1]);
      expect(steps).toEqual([]);
    });

    test("the terminal shows the review, asks, and takes the name in any case", async () => {
      answer = "  PRODUCTION ";
      await run({});
      expect(stdout.slice(0, command.review.length)).toEqual(command.review);
      expect(questions).toEqual([command.question]);
      expect(steps).toEqual([...LOADED, "question", command.mutation]);
      expect(written).toEqual([command.sent]);
      expect(text()).toContain(command.done);
      expect(asked).toEqual([]);
      expect(exits).toEqual([]);
    });

    test.each([["no"], ["y"], [""], ["Productio"], [undefined], [Symbol("cancel")]])(
      "the answer %p cancels",
      async (typed) => {
        answer = typed;
        await run({});
        // A terminal that draws the dots puts the second sentence on a line of its own, and the
        // first one loses its period there.
        expect(stdout.join(" ").replace(/\s+/g, " ")).toMatch(
          /Cancelled\.? Nothing was changed\.$/,
        );
        expect(steps).toEqual([...LOADED, "question"]);
        expect(written).toEqual([]);
        expect(exits).toEqual([]);
      },
    );

    test("an unknown environment is refused before consent", async () => {
      environment.name = "Staging";
      environment.slug = "staging";
      for (const flags of [REVIEW, DESKTOP]) {
        await run(flags);
        expect(failure().code).toBe("environment_not_found");
      }
      expect(asked).toEqual([]);
      expect(written).toEqual([]);
    });
  });

  test("an environment that is already unprotected is reviewed and written as before", async () => {
    environment.isProtected = false;
    await unprotect(REVIEW);
    expect(JSON.parse(document())).toEqual({ action: unprotectAction });
    await unprotect(DESKTOP);
    expect(JSON.parse(document())).toMatchObject({ isProtected: false });
    expect(written).toEqual([["env_1", false]]);
  });

  test("a member who can't change protection is refused before consent", async () => {
    project.canManage = false;
    for (const flags of [REVIEW, DESKTOP]) {
      await unprotect(flags);
      expect(failure()).toEqual({
        code: "permission_denied",
        message: "Only the project owner can change environment protection",
      });
    }
    project.organizationId = "org_1";
    await unprotect(REVIEW);
    expect(failure().message).toBe(
      "Only the project owner or an organization admin can change environment protection",
    );
    expect(asked).toEqual([]);
    expect(written).toEqual([]);
  });

  test("an override of an unprotected environment is refused before consent", async () => {
    environment.isProtected = false;
    for (const flags of [REVIEW, DESKTOP]) {
      await override(flags);
      expect(failure()).toEqual({
        code: "failed",
        message: "This environment is not protected",
      });
    }
    expect(asked).toEqual([]);
    expect(written).toEqual([]);
  });

  test("an override of every key without a folder says so", async () => {
    const more = { keys: undefined, all: true, folder: undefined, duration: "1h30m" };
    await override(REVIEW, more);
    expect(document()).toBe(
      JSON.stringify(
        {
          action: {
            ...overrideAction,
            folderId: null,
            folder: null,
            keys: [],
            allKeys: true,
            durationMs: 90 * MINUTE_MS,
          },
        },
        null,
        2,
      ),
    );
    answer = "production";
    await override({}, more);
    expect(stdout.slice(0, 5)).toEqual([
      "Project      Shop",
      "Environment  Production",
      "Keys         all keys",
      "Duration     1h 30m",
      "Reason       INC-123 hotfix",
    ]);
    expect(written).toEqual([
      {
        projectId: "proj_1",
        environment: "Production",
        keys: [],
        allKeys: true,
        durationMs: 90 * MINUTE_MS,
        reason: "INC-123 hotfix",
        environmentId: "env_1",
      },
    ]);
  });

  test("an override still takes the slug of an environment, and shows its name", async () => {
    environment.name = "St. Mary";
    environment.slug = "st-mary";
    await override(DESKTOP, { environment: "ST-MARY" });
    document();
    expect(asked[0]![0]).toMatchObject({ environment: "St. Mary" });
    expect(written).toEqual([expect.objectContaining({ environment: "St. Mary" })]);
  });

  test("an ID is reviewed under the stored names, and unprotects that environment", async () => {
    const byId = { environment: undefined, environmentId: "env_1" };
    await unprotect(REVIEW, byId);
    expect(JSON.parse(document())).toEqual({ action: unprotectAction });
    await unprotect(DESKTOP, byId);
    document();
    answer = "production";
    await unprotect({}, byId);
    expect(stdout.splice(0).slice(0, 2)).toEqual(["Project      Shop", "Environment  Production"]);
    expect(asked[0]![0]).toEqual(unprotectAction);
    expect(written).toEqual([
      ["env_1", false],
      ["env_1", false],
    ]);
    await unprotect(DESKTOP, { ...byId, environmentId: "production" });
    expect(failure().code).toBe("environment_not_found");
    expect(asked).toHaveLength(1);
  });

  test("an override by ID is reviewed under the stored names and bound to the IDs", async () => {
    const byId = {
      environment: undefined,
      environmentId: "env_1",
      folder: undefined,
      folderId: "folder_1",
    };
    await override(REVIEW, byId);
    expect(JSON.parse(document())).toEqual({ action: overrideAction });
    await override(DESKTOP, byId);
    document();
    expect(asked[0]![0]).toEqual(overrideAction);
    expect(written).toEqual([
      expect.objectContaining({
        environment: "Production",
        folder: "API",
        environmentId: "env_1",
        folderId: "folder_1",
      }),
    ]);
    for (const flags of [REVIEW, DESKTOP]) {
      await override(flags, { ...byId, folderId: "API" });
      expect(failure()).toEqual({
        code: "folder_not_found",
        message: 'Folder "API" not found in environment "Production". Available: API',
      });
    }
    // The server would refuse this name, so nobody is asked about it.
    folders[0]!.name = "x".repeat(65);
    await override(DESKTOP, byId);
    expect(failure().code).toBe("invalid_option");
    expect(asked).toHaveLength(1);
    expect(written).toHaveLength(1);
  });

  test("an override by name is bound to the folder that was reviewed", async () => {
    folders = [
      { id: "folder_1", name: "API", slug: "api" },
      { id: "folder_2", name: "Team Keys", slug: "team-keys" },
    ];
    // By its slug, as the server takes it, and under the stored name.
    const action = { ...overrideAction, folderId: "folder_2", folder: "Team Keys" };
    await override(REVIEW, { folder: " TEAM-KEYS " });
    expect(JSON.parse(document())).toEqual({ action });
    await override(DESKTOP, { folder: "team keys" });
    document();
    expect(asked[0]![0]).toEqual(action);
    expect(written).toEqual([
      expect.objectContaining({
        environment: "Production",
        folder: "Team Keys",
        environmentId: "env_1",
        folderId: "folder_2",
      }),
    ]);
  });

  test("a folder that is unknown or matches twice is refused before consent", async () => {
    folders.push({ id: "folder_2", name: "api", slug: "api" });
    for (const folder of ["nope", "api", "folder_1"]) {
      for (const flags of [REVIEW, DESKTOP]) {
        await override(flags, { folder });
        expect(failure()).toEqual({
          code: "folder_not_found",
          message: `Folder "${folder}" not found in environment "Production". Available: API, api`,
        });
      }
    }
    expect(asked).toEqual([]);
    expect(written).toEqual([]);
  });

  test("a wrong option of an override never reaches a person", async () => {
    const wrong: Array<Partial<AccessOverrideOptions>> = [
      { all: true },
      { keys: undefined },
      { duration: "5h" },
      { folder: " " },
      { reason: "  " },
      { reason: "a\u001b[2Jb" },
    ];
    for (const more of wrong) {
      for (const flags of [REVIEW, DESKTOP]) {
        await override(flags, more);
        expect(failure().code).toBe("invalid_option");
      }
      await override({}, more);
      expect(exits.splice(0)).toEqual([1]);
    }
    expect(steps).not.toContain("getProject");
    expect(asked).toEqual([]);
    expect(questions).toEqual([]);
    expect(written).toEqual([]);
  });

  test("names can't drive the terminal", async () => {
    project.name = "Shop\u001b[2J";
    environment.name = "Production\u001b[2J";
    await unprotect({}, { environment: environment.name });
    expect(stdout.slice(0, 2)).toEqual(["Project      Shop?[2J", "Environment  Production?[2J"]);
    expect(questions[0]).toStartWith("Type Production?[2J to remove");
  });

  test("only unprotect and override take the new flags, not protect", async () => {
    const { calls, parse } = setup();
    await parse("access", "unprotect", "-e", "dev", "--review", "--json");
    await parse("access", "unprotect", "-e", "dev", "--desktop", "--stdin", "--json");
    const line = ["access", "override", "-e", "dev", "--all", "--reason", "why"];
    await parse(...line, "--review", "--json");
    await parse(...line, "--desktop", "--stdin", "--json");
    const base = { environment: "dev", all: true, reason: "why" };
    expect(plain(calls)).toEqual([
      ["unprotect", { environment: "dev", review: true, json: true }],
      ["unprotect", { environment: "dev", desktop: true, stdin: true, json: true }],
      ["override", { ...base, review: true, json: true }],
      ["override", { ...base, desktop: true, stdin: true, json: true }],
    ]);
    for (const flag of ["--review", "--desktop", "--stdin"]) {
      const error = await parse("access", "protect", "-e", "dev", flag).catch((err) => err);
      expect((error as CommanderError).code).toBe("commander.unknownOption");
    }
  });
});

describe("through the real parser", () => {
  test.each([
    "access protect --json -e dev --project p",
    "access deny --json x",
    "access approve --duration=30m --review --json -- x",
    "access unprotect --review --json -e dev --project p",
  ])(
    "relic %s needs a login",
    async (line) => {
      const home = await mkdtemp(join(tmpdir(), "relic-access-cmd-"));
      try {
        const run = (args: string[]) =>
          Bun.spawnSync(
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
        // The first command in a new home prints the first-run screen on stderr.
        run(["version"]);
        const child = run(line.split(" "));
        expect(child.exitCode).toBe(1);
        expect(JSON.parse(child.stdout.toString())).toEqual({
          error: { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE },
        });
        expect(child.stderr.toString()).toBe("");
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
