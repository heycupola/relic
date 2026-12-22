import { describe, expect, test } from "bun:test";
import { Command, CommanderError } from "commander";
import { type AccessHandlers, isProPlanErrorCode, registerAccessCommands } from "./access";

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
