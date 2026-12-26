import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import { Command, CommanderError } from "commander";
import type { AccessRequestSummary, IncomingAccessRequest } from "../lib/access-request";
import * as apiModule from "../lib/api";
import { capturePrinter } from "../lib/ui.capture";
import {
  type AccessHandlers,
  accessProtect,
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
    [["access", "request", "--keys", "A"], "commander.missingMandatoryOptionValue"],
    [["access", "protect"], "commander.missingMandatoryOptionValue"],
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
    const options = { environment: "st. mary", project: "proj_1" };
    await accessProtect(options);
    expect(written).toContain('"St. Mary" is now protected');
    await accessUnprotect(options);
    expect(written).toContain('"St. Mary" is no longer protected');
  });
});
