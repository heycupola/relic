import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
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
  createMcpServer,
  type RunWithSecretsArgs,
  type RunWithSecretsDeps,
  runWithSecrets,
} from "./server";

const SECRET = "sk_live_super_secret_value";

function harness(options: { env?: NodeJS.ProcessEnv; cwd?: string; loggedIn?: boolean } = {}) {
  const events: string[] = [];
  const runs: Array<Parameters<RunWithSecretsDeps["runCommand"]>[0]> = [];
  const fetches: Array<{
    source: string;
    projectId: string | null;
    options: unknown;
    keys?: ReadonlySet<string>;
  }> = [];
  const deps: RunWithSecretsDeps = {
    env: options.env ?? { PATH: "/usr/bin" },
    cwd: () => options.cwd ?? process.cwd(),
    requireAuth: async () => (options.loggedIn === false ? "Not logged in" : null),
    hasPassword: async () => true,
    resolveProjectId: async (explicit) => explicit ?? "proj_from_config",
    fetchSecrets: async (source, projectId, fetchOptions, keys) => {
      events.push("fetch");
      fetches.push({ source, projectId, options: fetchOptions, keys });
      return { API_KEY: SECRET };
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

  test("shows an env-dump override to the operator", async () => {
    const h = harness();
    const { gate, calls } = gateWith("ask", ["deny"], h.events);
    await runWithSecrets(
      args({ command: ["env"], allowDangerousEnvDump: true }),
      gate,
      undefined,
      h.deps,
    );
    expect(calls[0]!.text).toContain("Env-dump check: TURNED OFF by the agent");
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

  test("the agent-facing schema has no approval controls", async () => {
    const tool = await listRunTool("session");
    expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual([
      "allowDangerousEnvDump",
      "command",
      "environment",
      "folder",
      "projectId",
      "scope",
      "timeoutSeconds",
    ]);
    expect(tool.description).toContain("needs approval from the local operator");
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
        ...h.deps,
        listNames: async (selection) => {
          expect(selection).toEqual({ ...target, mode });
          h.events.push("names");
          return ["API_KEY", "UNRELATED_KEY"];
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

  test("review refuses extra controls, invalid selections, and omissions before access", async () => {
    const { client, events } = await connect("review");
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual(["check-keys", "run-with-secrets"]);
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
      expect(fetches[0]!.keys).toEqual(new Set(["API_KEY"]));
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
