import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import { type ConfigResult, findConfig, type RelicConfig } from "../lib/config";
import {
  AgentPolicyError,
  parseAgentPolicy,
  resolveAgentPolicyFile,
  resolveAgentPolicyRequest,
  resolveReviewedFile,
} from "./policy";

const POLICY_TOML = `
project_id = "proj_123"

[profiles.api]
environment = "development"

[profiles.api.keys]
DATABASE_URL = "database/URL"

[profiles.worker.keys]
POSTGRES_URL = "database/URL"

[[agent.commands]]
command = ["bun", "test"]
environment = "development"
keys = ["DATABASE_URL", "database/URL"]

[[agent.commands]]
command = ["bun", "dev"]
profile = "api"
`;

function config(content: string): ConfigResult {
  return {
    config: parse(content) as unknown as RelicConfig,
    configPath: "/repo/relic.toml",
    rootDir: "/repo",
  };
}

function withAgent(agent: unknown, profiles?: unknown): RelicConfig {
  return {
    project_id: "proj_123",
    agent,
    ...(profiles === undefined ? {} : { profiles }),
  };
}

function errorOf(fn: () => unknown): Error {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected an error");
}

describe("parseAgentPolicy", () => {
  test("parses the documented policy in declaration order", () => {
    const policy = parseAgentPolicy(config(POLICY_TOML).config);
    expect(policy).toEqual({
      projectId: "proj_123",
      rules: [
        {
          command: ["bun", "test"],
          environment: "development",
          selection: {
            kind: "keys",
            bindings: [
              { key: "DATABASE_URL", as: "DATABASE_URL" },
              { key: "URL", folder: "database", as: "URL" },
            ],
          },
        },
        {
          command: ["bun", "dev"],
          environment: "development",
          selection: {
            kind: "profile",
            profile: {
              name: "api",
              environment: "development",
              bindings: [{ key: "URL", folder: "database", as: "DATABASE_URL" }],
            },
          },
        },
      ],
    });
  });

  test("returns no rules when the section is absent", () => {
    expect(parseAgentPolicy({ project_id: "p" })).toEqual({ projectId: "p", rules: [] });
  });

  test("allows a profile without a pin when the command entry sets the environment", () => {
    const policy = parseAgentPolicy(
      withAgent(
        { commands: [{ command: ["bun", "dev"], environment: "staging", profile: "worker" }] },
        { worker: { keys: { POSTGRES_URL: "database/URL" } } },
      ),
    );
    expect(policy.rules[0]?.environment).toBe("staging");
    expect(policy.rules[0]?.selection).toMatchObject({
      kind: "profile",
      profile: { name: "worker", environment: "staging" },
    });
  });

  test.each([
    ["agent is not a table", ["x"], undefined, "[agent] must be a table"],
    ["unknown agent field", { commands: [], extra: true }, undefined, '"extra"'],
    ["commands is not an array", { commands: {} }, undefined, "commands must be an array"],
    ["rule is not a table", { commands: ["x"] }, undefined, "must be a table"],
    [
      "unknown rule field",
      { commands: [{ command: ["x"], environment: "dev", keys: ["A"], folder: "db" }] },
      undefined,
      '"folder"',
    ],
    [
      "missing command",
      { commands: [{ environment: "dev", keys: ["A"] }] },
      undefined,
      "command is required",
    ],
    [
      "empty command",
      { commands: [{ command: [], environment: "dev", keys: ["A"] }] },
      undefined,
      "non-empty array",
    ],
    [
      "non-string argument",
      { commands: [{ command: ["npm", 1], environment: "dev", keys: ["A"] }] },
      undefined,
      "must be a string",
    ],
    [
      "empty program",
      { commands: [{ command: ["", "test"], environment: "dev", keys: ["A"] }] },
      undefined,
      "must not be empty",
    ],
    [
      "missing keys and profile",
      { commands: [{ command: ["npm", "test"], environment: "dev" }] },
      undefined,
      "must set keys or profile",
    ],
    [
      "both keys and profile",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: ["A"], profile: "api" }] },
      { api: { keys: { A: "A" } } },
      "either keys or profile",
    ],
    [
      "keys without environment",
      { commands: [{ command: ["npm", "test"], keys: ["A"] }] },
      undefined,
      "must set environment",
    ],
    [
      "invalid environment",
      { commands: [{ command: ["npm", "test"], environment: " ", keys: ["A"] }] },
      undefined,
      "environment",
    ],
    [
      "keys not array",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: "A" }] },
      undefined,
      "non-empty array",
    ],
    [
      "empty keys",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: [] }] },
      undefined,
      "non-empty array",
    ],
    [
      "wildcard key",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: ["db/*"] }] },
      undefined,
      "folder/KEY",
    ],
    [
      "reserved key",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: ["RELIC_PASSWORD"] }] },
      undefined,
      "reserved",
    ],
    [
      "duplicate key differing by case",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: ["Token", "token"] }] },
      undefined,
      "more than once",
    ],
    [
      "same folder with two spellings",
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: ["DB/A", "db/B"] }] },
      undefined,
      "same folder",
    ],
    [
      "invalid profile name",
      { commands: [{ command: ["npm", "test"], profile: "bad name" }] },
      undefined,
      "valid profile name",
    ],
    [
      "undefined profile",
      { commands: [{ command: ["npm", "test"], environment: "dev", profile: "missing" }] },
      undefined,
      "not defined",
    ],
    [
      "profile without environment pin or command environment",
      { commands: [{ command: ["npm", "test"], profile: "worker" }] },
      { worker: { keys: { A: "A" } } },
      "does not pin one",
    ],
    [
      "profile pin conflict",
      { commands: [{ command: ["npm", "test"], environment: "production", profile: "api" }] },
      { api: { environment: "development", keys: { A: "A" } } },
      "pinned",
    ],
    [
      "duplicate command",
      {
        commands: [
          { command: ["npm", "test"], environment: "dev", keys: ["A"] },
          { command: ["npm", "test"], environment: "dev", keys: ["B"] },
        ],
      },
      undefined,
      "duplicates",
    ],
  ])("rejects %s", (_label, agent, profiles, message) => {
    const err = errorOf(() => parseAgentPolicy(withAgent(agent, profiles)));
    expect(err).toBeInstanceOf(AgentPolicyError);
    expect(err.message).toContain(message);
  });

  test("requires project_id when commands are declared", () => {
    const err = errorOf(() =>
      parseAgentPolicy({
        project_id: "",
        agent: { commands: [{ command: ["npm", "test"], environment: "dev", keys: ["A"] }] },
      }),
    );
    expect(err.message).toContain("project_id");
  });

  test("never echoes invalid key or profile values", () => {
    const secret = "supersecret-value";
    for (const agent of [
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: [`${secret} `] }] },
      { commands: [{ command: ["npm", "test"], environment: "dev", keys: [`${secret}/*`] }] },
      { commands: [{ command: ["npm", "test"], profile: `${secret} x` }] },
      { commands: [{ command: ["npm", "test"], environment: `${secret}\n`, keys: ["A"] }] },
    ]) {
      expect(errorOf(() => parseAgentPolicy(withAgent(agent))).message).not.toContain(secret);
    }
  });
});

describe("resolveAgentPolicyRequest", () => {
  const configResult = config(POLICY_TOML);

  test("allows an exact command and returns its pinned project, environment and selection", () => {
    expect(
      resolveAgentPolicyRequest(configResult, {
        command: ["bun", "test"],
        environment: "development",
        projectId: "proj_123",
      }),
    ).toEqual({
      allowed: true,
      environment: "development",
      projectId: "proj_123",
      selection: {
        kind: "keys",
        bindings: [
          { key: "DATABASE_URL", as: "DATABASE_URL" },
          { key: "URL", folder: "database", as: "URL" },
        ],
      },
      rule: 1,
    });
  });

  test("matches environments case-insensitively and uses the policy spelling", () => {
    const result = resolveAgentPolicyRequest(configResult, {
      command: ["bun", "test"],
      environment: "DEVELOPMENT",
    });
    expect(result).toMatchObject({ allowed: true, environment: "development" });
  });

  test("refuses extra arguments, a different environment, a different project and folder/scope", () => {
    const cases: Array<[Parameters<typeof resolveAgentPolicyRequest>[1], string]> = [
      [{ command: ["bun", "test", "--watch"], environment: "development" }, "not allowed"],
      [{ command: ["bun", "test"], environment: "production" }, "Environment"],
      [
        { command: ["bun", "test"], environment: "development", projectId: "proj_other" },
        "Project ID",
      ],
      [
        { command: ["bun", "test"], environment: "development", folder: "database" },
        "folder and scope",
      ],
      [
        { command: ["bun", "test"], environment: "development", scope: "server" },
        "folder and scope",
      ],
    ];
    for (const [request, message] of cases) {
      const result = resolveAgentPolicyRequest(configResult, request);
      expect(result.allowed).toBe(false);
      if (!result.allowed) expect(result.message).toContain(message);
    }
  });

  test("leaves requests unrestricted when no config or no agent commands exist", () => {
    const request = { command: ["bun", "test"], environment: "development" };
    const unrestricted = { allowed: true as const, environment: "development" };
    expect(resolveAgentPolicyRequest(null, request)).toEqual(unrestricted);
    expect(resolveAgentPolicyRequest(config('project_id = "p"'), request)).toEqual(unrestricted);
  });

  test("returns invalid policy errors as refusals instead of throwing", () => {
    const invalid = resolveAgentPolicyRequest(
      config(`
project_id = "p"
[[agent.commands]]
command = ["npm", "test"]
environment = "development"
keys = []
`),
      { command: ["npm", "test"], environment: "development" },
    );
    expect(invalid.allowed).toBe(false);
    if (!invalid.allowed) expect(invalid.message).toContain("non-empty array");
  });
});

describe("the policy of the nearest relic.toml", () => {
  const request = { command: ["bun", "start"], environment: "development" };
  let dir: string;
  const write = (content: string) => writeFile(join(dir, "relic.toml"), content);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "relic-policy-"));
    await mkdir(join(dir, "apps/web"), { recursive: true });
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  test("refuses every run when the file is broken, and never repeats it", async () => {
    for (const broken of [`${POLICY_TOML}\nfake-4821 = [`, 'project_id = "fake-4821']) {
      await write(broken);
      for (const cwd of [dir, join(dir, "apps/web")]) {
        const result = await resolveAgentPolicyFile(request, cwd);
        expect(result.allowed).toBe(false);
        expect(JSON.stringify(result)).toContain("not valid TOML");
        expect(JSON.stringify(result)).not.toContain("4821");
        await expect(resolveReviewedFile(request, cwd)).rejects.toThrow("not valid TOML");
      }
    }
    // Other commands still see no file, as before.
    expect(await findConfig(dir)).toBeNull();
  });

  test("works as before with a valid file", async () => {
    await write(POLICY_TOML);
    expect((await resolveAgentPolicyFile(request, dir)).allowed).toBe(false);
    const allowed = { ...request, command: ["bun", "test"] };
    expect((await resolveAgentPolicyFile(allowed, join(dir, "apps/web"))).allowed).toBe(true);
    expect(await resolveReviewedFile(request, dir)).toBeNull();
    await write('project_id = "p"');
    expect((await resolveAgentPolicyFile(request, dir)).allowed).toBe(true);
  });
});
