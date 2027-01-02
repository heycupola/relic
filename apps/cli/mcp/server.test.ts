import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ConvexError } from "convex/values";
import { parse } from "smol-toml";
import type { SecretFetchOptions } from "../commands/run";
import type { ProtectedApi } from "../lib/api";
import type { ConfigResult, RelicConfig } from "../lib/config";
import { type AgentTarget, resolveAgentTarget } from "./agent";
import {
  type ApprovalMode,
  type ApprovalPrompt,
  ApprovalGate,
  type PromptAnswer,
  type PromptInput,
  quoteForDisplay,
} from "./approval";
import {
  type AgentPolicyRequest,
  type AgentPolicyResolution,
  resolveAgentPolicyRequest,
} from "./policy";
import { RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP } from "./run-command";
import {
  createMcpServer,
  resolveApprovalMode,
  type McpServerOptions,
  type RunWithSecretsArgs,
  type RunWithSecretsDeps,
  runWithSecrets,
} from "./server";

const SECRET = "sk_live_super_secret_value";

function harness(
  options: {
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    loggedIn?: boolean;
    policy?:
      | AgentPolicyResolution
      | ((request: AgentPolicyRequest) => AgentPolicyResolution | Promise<AgentPolicyResolution>);
  } = {},
) {
  const events: string[] = [];
  const runs: Array<Parameters<RunWithSecretsDeps["runCommand"]>[0]> = [];
  const fetches: Array<{
    source: string;
    projectId: string | null;
    options: unknown;
    selection?: SecretFetchOptions;
  }> = [];
  const deps: RunWithSecretsDeps = {
    env: options.env ?? { PATH: "/usr/bin" },
    cwd: () => options.cwd ?? process.cwd(),
    requireAuth: async () => (options.loggedIn === false ? "Not logged in" : null),
    canUnlock: async () => true,
    runStore: undefined,
    resolveProjectId: async (explicit) => explicit ?? "proj_from_config",
    resolveAgentPolicy: async (request) => {
      if (typeof options.policy === "function") return await options.policy(request);
      if (options.policy) return options.policy;
      return { allowed: true, environment: request.environment ?? "development" };
    },
    fetchSecrets: async (source, projectId, fetchOptions, selection) => {
      events.push("fetch");
      fetches.push({
        source,
        projectId,
        options: fetchOptions,
        ...(selection ? { selection } : {}),
      });
      const requested = selection?.keys ? [...selection.keys] : ["API_KEY"];
      // Keys named ABSENT* don't exist in the fake project.
      return Object.fromEntries(
        requested
          .filter((key) => !key.startsWith("ABSENT"))
          .map((key) => [key, key === "API_KEY" ? SECRET : `${key}-value`]),
      );
    },
    runCommand: async (run) => {
      events.push("run");
      runs.push(run);
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdout: "ok",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
      };
    },
  };
  return { deps, events, runs, fetches };
}

function gateWith(mode: ApprovalMode, answers: PromptAnswer[], events: string[] = []) {
  const calls: PromptInput[] = [];
  const prompt: ApprovalPrompt = {
    kind: "fake",
    async ask(input) {
      events.push("prompt");
      calls.push(input);
      return answers.shift() ?? "deny";
    },
  };
  return { gate: new ApprovalGate({ mode, prompt }), calls };
}

const args = (overrides: Partial<RunWithSecretsArgs> = {}): RunWithSecretsArgs => ({
  command: ["npm", "test"],
  environment: "development",
  ...overrides,
});

function resultText(result: { content: Array<{ text: string }> }) {
  return result.content[0]!.text;
}

function isError(result: object): boolean {
  return (result as { isError?: boolean }).isError === true;
}

describe("runWithSecrets with approval off", () => {
  test("keeps the legacy flow: no prompt, no cwd override", async () => {
    const h = harness();
    const { gate, calls } = gateWith("off", []);
    const result = await runWithSecrets(args(), gate, undefined, h.deps);
    expect(isError(result)).toBe(false);
    expect(calls).toHaveLength(0);
    expect(h.events).toEqual(["fetch", "run"]);
    expect(h.runs[0]!.cwd).toBeUndefined();
    expect(h.runs[0]!.env.API_KEY).toBe(SECRET);
  });

  test("still ignores projectId for service tokens", async () => {
    const h = harness({ env: { RELIC_SERVICE_TOKEN: "relic_sa_x" } });
    const { gate } = gateWith("off", []);
    await runWithSecrets(args({ projectId: "proj_x" }), gate, undefined, h.deps);
    expect(h.fetches[0]).toMatchObject({ source: "service-token", projectId: null });
  });
});

describe("runWithSecrets with approval on", () => {
  test("prompts with the exact request before fetching any secret", async () => {
    const root = mkdtempSync(join(tmpdir(), "relic-mcp-"));
    try {
      const dir = join(root, "project");
      const link = join(root, "link");
      mkdirSync(dir);
      symlinkSync(dir, link, process.platform === "win32" ? "junction" : "dir");
      const resolved = realpathSync(dir);
      const h = harness({ cwd: link });
      const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
      const result = await runWithSecrets(
        args({ command: ["node", "-e", "x\u202Ey"], folder: "db", scope: "server" }),
        gate,
        undefined,
        h.deps,
      );
      expect(isError(result)).toBe(false);
      expect(h.events).toEqual(["prompt", "fetch", "run"]);
      const text = calls[0]!.text;
      expect(text).toContain('  [2] "x\\u{202E}y"');
      expect(text).toContain(`Working directory: ${quoteForDisplay(resolved)}`);
      expect(text).toContain('Project ID: "proj_from_config"');
      expect(text).toContain('Folder: "db"');
      expect(text).toContain('Scope: "server"');
      expect(text).not.toContain(SECRET);
      expect(h.runs[0]).toMatchObject({
        command: ["node", "-e", "x\u202Ey"],
        cwd: resolved,
      });
      expect(h.fetches[0]!.options).toEqual({
        environment: "development",
        folder: "db",
        scope: "server",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("denial, timeout and failure never fetch or run", async () => {
    for (const answer of ["deny", "timeout"] as PromptAnswer[]) {
      const h = harness();
      const { gate } = gateWith("ask", [answer], h.events);
      const result = await runWithSecrets(args(), gate, undefined, h.deps);
      expect(isError(result)).toBe(true);
      expect(resultText(result)).toContain("The command was not run.");
      expect(h.events).toEqual(["prompt"]);
    }
    const h = harness();
    const unavailable = new ApprovalGate({ mode: "session", prompt: null });
    const result = await runWithSecrets(args(), unavailable, undefined, h.deps);
    expect(isError(result)).toBe(true);
    expect(h.events).toEqual([]);
  });

  test("runs the approved snapshot even if the caller's arguments change", async () => {
    const h = harness();
    const request = args({ command: ["npm", "test"] });
    const prompt: ApprovalPrompt = {
      kind: "fake",
      async ask() {
        request.command.push("--evil");
        request.environment = "production";
        return "allow-once";
      },
    };
    const gate = new ApprovalGate({ mode: "ask", prompt });
    await runWithSecrets(request, gate, undefined, h.deps);
    expect(h.runs[0]!.command).toEqual(["npm", "test"]);
    expect(h.fetches[0]!.options).toMatchObject({ environment: "development" });
  });

  test("local checks still run first and refuse without prompting", async () => {
    const dump = harness();
    const dumpGate = gateWith("ask", ["allow-once"], dump.events);
    const blocked = await runWithSecrets(
      args({ command: ["env"] }),
      dumpGate.gate,
      undefined,
      dump.deps,
    );
    expect(resultText(blocked)).toContain("Refusing env-dump command");
    expect(dump.events).toEqual([]);

    const anon = harness({ loggedIn: false });
    const anonGate = gateWith("ask", ["allow-once"], anon.events);
    const denied = await runWithSecrets(args(), anonGate.gate, undefined, anon.deps);
    expect(resultText(denied)).toBe("Not logged in");
    expect(anon.events).toEqual([]);
  });

  test("shows an operator env-dump override in the approval prompt", async () => {
    const h = harness({
      env: { PATH: "/usr/bin", [RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP]: "true" },
    });
    const { gate, calls } = gateWith("ask", ["deny"], h.events);
    await runWithSecrets(args({ command: ["env"] }), gate, undefined, h.deps);
    expect(calls[0]!.request?.allowDangerousEnvDump).toBe(true);
    expect(calls[0]!.text).toContain("Env-dump check: TURNED OFF by the operator");
  });

  test("ignores a model-supplied allowDangerousEnvDump argument", async () => {
    const h = harness();
    const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
    const result = await runWithSecrets(
      {
        ...args({ command: ["node", "-e", "console.log(process.env)"] }),
        allowDangerousEnvDump: true,
      } as RunWithSecretsArgs,
      gate,
      undefined,
      h.deps,
    );
    expect(isError(result)).toBe(true);
    expect(resultText(result)).toContain("Refusing env-dump command");
    expect(calls).toHaveLength(0);
    expect(h.events).toEqual([]);
  });

  test("refuses a service-token request with an ignored projectId as ambiguous", async () => {
    const h = harness({ env: { RELIC_SERVICE_TOKEN: "relic_sa_x" } });
    const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
    const result = await runWithSecrets(args({ projectId: "proj_x" }), gate, undefined, h.deps);
    expect(isError(result)).toBe(true);
    expect(resultText(result)).toContain("ambiguous");
    expect(calls).toHaveLength(0);
    expect(h.events).toEqual([]);
  });

  test("refuses when the working directory cannot be resolved", async () => {
    const h = harness({ cwd: join(tmpdir(), "relic-missing-dir-does-not-exist") });
    const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
    const result = await runWithSecrets(args(), gate, undefined, h.deps);
    expect(isError(result)).toBe(true);
    expect(calls).toHaveLength(0);
  });

  test("a cancelled MCP request is never approved", async () => {
    const h = harness();
    const { gate } = gateWith("ask", ["allow-once"], h.events);
    const controller = new AbortController();
    controller.abort();
    const result = await runWithSecrets(args(), gate, controller.signal, h.deps);
    expect(isError(result)).toBe(true);
    expect(h.events).toEqual([]);
  });

  test("session mode reuses only the exact same action", async () => {
    const h = harness();
    const { gate, calls } = gateWith("session", ["allow-session", "deny"], h.events);
    await runWithSecrets(args(), gate, undefined, h.deps);
    await runWithSecrets(args(), gate, undefined, h.deps);
    const changed = await runWithSecrets(args({ folder: "other" }), gate, undefined, h.deps);
    expect(calls).toHaveLength(2);
    expect(isError(changed)).toBe(true);
    expect(h.runs).toHaveLength(2);
  });
  test("passes names-only key names to the approval prompt", async () => {
    const h = harness();
    h.deps.listKeyNames = async () => ["API_KEY", "DATABASE_URL"];
    const { gate, calls } = gateWith("ask", ["deny"], h.events);
    await runWithSecrets(args(), gate, undefined, h.deps);
    expect(calls[0]!.request?.keyNames).toEqual(["API_KEY", "DATABASE_URL"]);
    expect(calls[0]!.text).toContain('Key names: "API_KEY", "DATABASE_URL"');
  });

  test("still prompts when the key-name lookup fails", async () => {
    const h = harness();
    h.deps.listKeyNames = async () => {
      throw new Error("offline");
    };
    const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
    const result = await runWithSecrets(args(), gate, undefined, h.deps);
    expect(isError(result)).toBe(false);
    expect(calls[0]!.request?.keyNames).toBeNull();
    expect(calls[0]!.text).toContain("Key names: (not listed)");
  });
});

describe("resolveApprovalMode", () => {
  const target = { projectId: "p1", environment: "development" };

  test("asks by default and keeps an explicit choice", () => {
    expect(resolveApprovalMode({})).toBe("ask");
    expect(resolveApprovalMode({ approval: "session" })).toBe("session");
    expect(resolveApprovalMode({ approval: "off" })).toBe("off");
  });

  test("review mode always asks", () => {
    expect(resolveApprovalMode({}, { ...target, mode: "review" })).toBe("ask");
  });

  test("the default refuses a run when no prompt is available", async () => {
    const h = harness();
    const gate = new ApprovalGate({ mode: resolveApprovalMode({}), prompt: null });
    const result = await runWithSecrets(args(), gate, undefined, h.deps);
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain("mcp#require-local-approval");
    expect(h.events).toEqual([]);
  });
});

describe("createMcpServer", () => {
  async function listRunTool(mode: ApprovalMode) {
    const server = createMcpServer(new ApprovalGate({ mode, prompt: null }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const { tools } = await client.listTools();
    await client.close();
    return tools.find((t) => t.name === "run-with-secrets")!;
  }

  test("the agent-facing schema has no approval or env-dump controls", async () => {
    const tool = await listRunTool("session");
    expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual([
      "command",
      "environment",
      "folder",
      "projectId",
      "scope",
      "timeoutSeconds",
    ]);
    expect(tool.description).toContain("needs approval from the local operator");
    expect(tool.description).toContain(RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP);
  });

  test("approval-off keeps the original description", async () => {
    const tool = await listRunTool("off");
    expect(tool.description).not.toContain("approval");
  });
});

describe("restricted agent modes", () => {
  const target = { projectId: "linked", environment: "development", folder: "api" };

  async function connect(mode: AgentTarget["mode"], answers: PromptAnswer[] = []) {
    const h = harness({ env: { PATH: "/bin", PARENT_TOKEN: "unrelated" } });
    const { gate, calls } = gateWith(mode === "review" ? "ask" : "off", answers, h.events);
    const server = createMcpServer(
      gate,
      { ...target, mode },
      {
        runDeps: {
          ...h.deps,
          listNames: async (selection) => {
            expect(selection).toEqual({ ...target, mode });
            h.events.push("names");
            return ["API_KEY", "UNRELATED_KEY"];
          },
        },
      },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return { ...h, client, calls };
  }

  test("pins one project at startup and rejects ambiguous configuration", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "relic-agent-"));
    try {
      const config = join(cwd, "relic.toml");
      const resolve = (options: Parameters<typeof resolveAgentTarget>[0], env = {}) =>
        resolveAgentTarget(options, env, cwd);
      expect(await resolve({ approval: "ask" })).toBeUndefined();
      expect(await resolve({ mode: "check" })).toEqual({ mode: "check", projectId: null });
      await expect(resolve({ mode: "review" })).rejects.toThrow("relic init");
      await Bun.write(config, "");
      await expect(resolve({ mode: "check" })).rejects.toThrow("relic init");
      await Bun.write(config, 'project_id = "linked"');
      const bound = await resolve({ mode: "check" });
      expect(await resolve({ mode: "review", environment: "dev", folder: "api" })).toEqual({
        mode: "review",
        environment: "dev",
        folder: "api",
        projectId: "linked",
      });
      await Bun.write(config, 'project_id = "new"');
      expect(bound).toEqual({
        mode: "check",
        projectId: "linked",
        environment: "development",
        folder: undefined,
      });
      await expect(resolve({ mode: "review", approval: "off" })).rejects.toThrow("--approval");
      await expect(resolve({ folder: "api" })).rejects.toThrow("--mode");
      await expect(resolve({ mode: "check", environment: " " })).rejects.toThrow("environment");
      await expect(resolve({ mode: "check" }, { RELIC_PROJECT_ID: "linked" })).rejects.toThrow(
        "does not match",
      );
      for (const name of ["RELIC_SERVICE_TOKEN", "RELIC_API_KEY"]) {
        await expect(resolve({ mode: "review" }, { [name]: "set" })).rejects.toThrow("local login");
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("check offers one tool and returns only requested missing names", async () => {
    const { client, events } = await connect("check");
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(["check-keys"]);
      expect(tools[0]!.annotations?.readOnlyHint).toBe(true);
      const result = await client.callTool({
        name: "check-keys",
        arguments: { keys: ["API_KEY", "REGION"] },
      });
      expect(result.content).toEqual([
        {
          type: "text",
          text: JSON.stringify({ ok: false, checked: 2, missing: ["REGION"] }, null, 2),
        },
      ]);
      expect(events).toEqual(["names"]);
    } finally {
      await client.close();
    }
  });

  test("check starts without a linked project and answers with the next step", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "relic-unlinked-"));
    const { RELIC_SERVICE_TOKEN: _, RELIC_API_KEY: __, ...env } = process.env;
    const client = new Client({ name: "test", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(import.meta.dir, "../index.ts"), "mcp", "--mode", "check"],
      cwd,
      env: { ...(env as Record<string, string>), HOME: cwd },
      stderr: "ignore",
    });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(["check-keys"]);
      const result = await client.callTool({
        name: "check-keys",
        arguments: { keys: ["API_KEY"] },
      });
      expect(result.isError).toBe(true);
      const [{ text }] = result.content as [{ text: string }];
      expect(text).toMatch(/relic scan --agents.*relic init/s);
      expect(text).not.toContain("missing");
    } finally {
      await client.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.each([
    [
      new ConvexError({ code: "ENVIRONMENT_NOT_FOUND", message: "Environment not found" }),
      /no environment "development".*`relic`.*`--environment <name>`.*restart/s,
    ],
    [
      new ConvexError({ code: "FOLDER_NOT_FOUND", message: "Folder not found" }),
      /"development" has no folder "api".*`relic`.*`--folder <name>`.*restart/s,
    ],
    [
      new Error("internal detail"),
      /Could not check keys in the environment "development".*`relic whoami`.*`relic projects`/s,
    ],
  ])("check names what is missing and the next step: %s", async (error, expected) => {
    const server = createMcpServer(
      gateWith("off", []).gate,
      { mode: "check", projectId: "linked", environment: "development", folder: "api" },
      {
        runDeps: {
          requireAuth: async () => null,
          listNames: async () => {
            throw error;
          },
        },
      },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const result = await client.callTool({
        name: "check-keys",
        arguments: { keys: ["API_KEY"] },
      });
      expect(result.isError).toBe(true);
      const [{ text }] = result.content as [{ text: string }];
      expect(text).toMatch(expected);
      expect(text).not.toContain("internal detail");
    } finally {
      await client.close();
    }
  });

  test("review refuses extra controls, invalid selections, and omissions before access", async () => {
    const { client, events } = await connect("review");
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "check-keys",
        "end-pass",
        "get-pass",
        "request-pass",
        "run-with-secrets",
      ]);
      const call = (args: Record<string, unknown>) =>
        client.callTool({
          name: "run-with-secrets",
          arguments: { command: ["npm", "test"], ...args },
        });
      expect(isError(await call({}))).toBe(true);
      for (const keys of [
        [],
        ["*"],
        ["A", "a"],
        ["PATH"],
        ["A=B"],
        Array.from({ length: 33 }, (_, i) => `KEY_${i}`),
      ]) {
        expect(isError(await call({ keys }))).toBe(true);
      }
      for (const extra of [
        { environment: "prod" },
        { folder: "other" },
        { projectId: "elsewhere" },
        { allowDangerousEnvDump: true },
        { approval: "off" },
      ]) {
        expect(isError(await call({ keys: ["API_KEY"], ...extra }))).toBe(true);
      }
      expect(events).toEqual([]);
    } finally {
      await client.close();
    }
  });

  test("only approved keys reach the reviewed process and only status reaches the model", async () => {
    const { client, events, calls, runs, fetches } = await connect("review", [
      "allow-once",
      "deny",
    ]);
    try {
      const run = () =>
        client.callTool({
          name: "run-with-secrets",
          arguments: { keys: ["API_KEY"], command: ["npm", "test"] },
        });
      const result = await run();
      expect(result.content).toEqual([
        { type: "text", text: JSON.stringify({ exitCode: 0 }, null, 2) },
      ]);
      expect(calls[0]!.text).toContain('Only these keys: "API_KEY"');
      expect(calls[0]!.text).toContain("exit status only");
      expect(calls[0]!.text).not.toContain(SECRET);
      expect(fetches[0]!.selection?.keys).toEqual(new Set(["API_KEY"]));
      expect(fetches[0]!.projectId).toBe("linked");
      expect(fetches[0]!.options).toMatchObject({ environment: "development", folder: "api" });
      expect(runs[0]!.env).toEqual({ PATH: "/bin", API_KEY: SECRET });
      expect(runs[0]!.discardOutput).toBe(true);
      expect(isError(await run())).toBe(true);
      expect(events).toEqual(["prompt", "fetch", "run", "prompt"]);
    } finally {
      await client.close();
    }
  });

  test("review blocks env dumps even when RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP is set", async () => {
    const h = harness({
      env: { PATH: "/bin", [RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP]: "true" },
    });
    const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
    const result = await runWithSecrets(
      args({ command: ["node", "-e", "console.log(process.env)"] }),
      gate,
      undefined,
      h.deps,
      ["API_KEY"],
    );
    expect(isError(result)).toBe(true);
    expect(resultText(result)).toBe("Environment dumps are not available in review mode.");
    expect(calls).toHaveLength(0);
    expect(h.events).toEqual([]);
  });

  test("review fails closed on missing keys, unavailable approval, or backend errors", async () => {
    const h = harness();
    const { gate } = gateWith("ask", ["allow-once", "allow-once"], h.events);
    const run = (keys: string[]) => runWithSecrets(args(), gate, undefined, h.deps, keys);
    expect(isError(await run(["ABSENT"]))).toBe(true);
    h.deps.fetchSecrets = async () => {
      throw new Error(SECRET);
    };
    const result = await run(["API_KEY"]);
    expect(isError(result)).toBe(true);
    expect(resultText(result)).not.toContain(SECRET);
    const off = new ApprovalGate({ mode: "off" });
    expect(isError(await runWithSecrets(args(), off, undefined, h.deps, ["API_KEY"]))).toBe(true);
    expect(h.runs).toHaveLength(0);
  });
});

const POLICY_CONFIG: ConfigResult = {
  config: parse(`
project_id = "proj_policy"

[profiles.api]
environment = "development"

[profiles.api.keys]
DATABASE_URL = "database/URL"

[[agent.commands]]
command = ["bun", "test"]
environment = "development"
keys = ["TOKEN", "database/URL"]

[[agent.commands]]
command = ["bun", "dev"]
profile = "api"
`) as unknown as RelicConfig,
  configPath: "/repo/relic.toml",
  rootDir: "/repo",
};

function toolText(result: unknown): string {
  const content = (result as { content?: Array<{ text?: string }> }).content ?? [];
  return content.map((block) => block.text ?? "").join("");
}

function toolError(result: unknown): boolean {
  return (result as { isError?: boolean }).isError === true;
}

describe("runWithSecrets with agent policy", () => {
  test("fetches and injects only the keys selected by the matching policy entry", async () => {
    const h = harness({
      policy: (request) => resolveAgentPolicyRequest(POLICY_CONFIG, request),
    });
    const { gate } = gateWith("off", []);
    const result = await runWithSecrets(
      args({ command: ["bun", "test"], environment: "development" }),
      gate,
      undefined,
      h.deps,
    );
    expect(isError(result)).toBe(false);
    expect(h.fetches).toHaveLength(2);
    expect(h.fetches[0]!.projectId).toBe("proj_policy");
    expect(h.fetches[0]!.options).toEqual({ environment: "development", folder: undefined });
    expect([...h.fetches[0]!.selection!.keys!]).toEqual(["TOKEN"]);
    expect(h.fetches[0]!.selection!.allowEmpty).toBe(true);
    expect(h.fetches[1]!.options).toEqual({ environment: "development", folder: "database" });
    expect([...h.fetches[1]!.selection!.keys!]).toEqual(["URL"]);
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]!.env.TOKEN).toBe("TOKEN-value");
    expect(h.runs[0]!.env.URL).toBe("URL-value");
    expect(h.runs[0]!.env.API_KEY).toBeUndefined();
  });

  test("the approval prompt names only the keys that the policy entry gives", async () => {
    const h = harness({
      policy: (request) => resolveAgentPolicyRequest(POLICY_CONFIG, request),
    });
    h.deps.listKeyNames = async () => ["API_KEY", "TOKEN"];
    const { gate, calls } = gateWith("ask", ["deny", "deny"], h.events);
    for (const command of [
      ["bun", "test"],
      ["bun", "dev"],
    ]) {
      await runWithSecrets(args({ command, environment: "development" }), gate, undefined, h.deps);
    }
    expect(calls.map((call) => call.request?.keyNames)).toEqual([
      ["TOKEN", "database/URL"],
      ["database/URL"],
    ]);
  });

  test("a profile policy entry delivers only the profile's aliased outputs", async () => {
    const h = harness({
      policy: (request) => resolveAgentPolicyRequest(POLICY_CONFIG, request),
    });
    const { gate } = gateWith("off", []);
    const result = await runWithSecrets(
      args({ command: ["bun", "dev"], environment: "development" }),
      gate,
      undefined,
      h.deps,
    );
    expect(isError(result)).toBe(false);
    expect(h.fetches).toHaveLength(1);
    expect(h.fetches[0]!.options).toEqual({ environment: "development", folder: "database" });
    expect([...h.fetches[0]!.selection!.keys!]).toEqual(["URL"]);
    expect(h.runs[0]!.env.DATABASE_URL).toBe("URL-value");
    expect(h.runs[0]!.env.URL).toBeUndefined();
  });

  test("refuses a command outside the policy before prompting or fetching", async () => {
    const h = harness({
      policy: (request) => resolveAgentPolicyRequest(POLICY_CONFIG, request),
    });
    const { gate, calls } = gateWith("ask", ["allow-once"], h.events);
    const result = await runWithSecrets(
      args({ command: ["bun", "test", "--watch"], environment: "development" }),
      gate,
      undefined,
      h.deps,
    );
    expect(isError(result)).toBe(true);
    expect(resultText(result)).toContain("not allowed by the agent policy");
    expect(calls).toHaveLength(0);
    expect(h.events).toEqual([]);
  });

  test("env-dump blocking still runs before the policy check", async () => {
    const h = harness({ policy: { allowed: false, message: "policy refusal" } });
    const { gate } = gateWith("off", []);
    const result = await runWithSecrets(args({ command: ["env"] }), gate, undefined, h.deps);
    expect(isError(result)).toBe(true);
    expect(resultText(result)).toContain("Refusing env-dump command");
  });
});

describe("createMcpServer listing tools", () => {
  async function connect(options: McpServerOptions = {}) {
    const server = createMcpServer(
      new ApprovalGate({ mode: "off", prompt: null }),
      undefined,
      options,
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return {
      client,
      close: async () => {
        await client.close();
      },
    };
  }

  test("keeps existing tools and exposes the new listing tools", async () => {
    const { client, close } = await connect();
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          "whoami",
          "list-projects",
          "list-environments",
          "list-secrets",
          "list-profiles",
          "get-current-project",
          "run-with-secrets",
        ]),
      );
    } finally {
      await close();
    }
  });

  test("list-profiles returns names only from relic.toml", async () => {
    const configResult: ConfigResult = {
      config: parse(`
project_id = "proj_123"
[profiles.api]
environment = "development"
[profiles.api.keys]
DATABASE_URL = "database/URL"
`) as unknown as RelicConfig,
      configPath: "/repo/relic.toml",
      rootDir: "/repo",
    };
    const { client, close } = await connect({ loadConfig: async () => configResult });
    try {
      const result = await client.callTool({ name: "list-profiles", arguments: {} });
      expect(toolError(result)).toBe(false);
      expect(JSON.parse(toolText(result))).toEqual({
        count: 1,
        profiles: [
          {
            name: "api",
            environment: "development",
            keys: [{ name: "DATABASE_URL", source: "database/URL" }],
          },
        ],
      });
    } finally {
      await close();
    }
  });

  test("list-environments returns environment names only", async () => {
    const api = {
      getProjectEnvironments: async (projectId: string) => [
        { id: "env_1", name: "development", projectId },
        { id: "env_2", name: "production", projectId },
      ],
    } as unknown as ProtectedApi;
    const { client, close } = await connect({
      api: () => api,
      requireAuth: async () => null,
    });
    try {
      const result = await client.callTool({
        name: "list-environments",
        arguments: { projectId: "proj_123" },
      });
      expect(toolError(result)).toBe(false);
      const payload = JSON.parse(toolText(result));
      expect(payload).toEqual({
        projectId: "proj_123",
        count: 2,
        environments: ["development", "production"],
      });
      expect(toolText(result)).not.toContain("env_1");
    } finally {
      await close();
    }
  });

  test("run-with-secrets enforces the policy through the MCP handler", async () => {
    const h = harness({
      policy: (request) => resolveAgentPolicyRequest(POLICY_CONFIG, request),
    });
    const { client, close } = await connect({ runDeps: h.deps });
    try {
      const allowed = await client.callTool({
        name: "run-with-secrets",
        arguments: { command: ["bun", "test"], environment: "development" },
      });
      expect(toolError(allowed)).toBe(false);
      expect(h.runs).toHaveLength(1);
      expect(h.runs[0]!.env.TOKEN).toBe("TOKEN-value");
      expect(h.runs[0]!.env.URL).toBe("URL-value");
      expect(h.runs[0]!.env.API_KEY).toBeUndefined();

      const denied = await client.callTool({
        name: "run-with-secrets",
        arguments: { command: ["bun", "test", "--watch"], environment: "development" },
      });
      expect(toolError(denied)).toBe(true);
      expect(toolText(denied)).toContain("not allowed by the agent policy");
      expect(h.runs).toHaveLength(1);
      expect(h.fetches).toHaveLength(2);
    } finally {
      await close();
    }
  });
});
