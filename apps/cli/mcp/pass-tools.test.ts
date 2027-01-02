import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { DatabaseLease } from "../lib/db-lease";
import { endPasses } from "../lib/agent-pass";
import { readReceipts, ReceiptStore } from "../lib/agent-receipt/store";
import type { AgentTarget } from "./agent";
import { ApprovalGate, type ApprovalMode, type PromptInput } from "./approval";
import { JobPasses } from "./job-pass";
import { loadAgentPolicy, resolveAgentPolicyFile, resolveReviewedFile } from "./policy";
import { runCommandCaptured } from "./run-command";
import { type AgentDeps, createMcpServer } from "./server";

const VALUE = "marked-value-7713";
const ARGUMENT = "marked-argument-7714";
const DB_URL = `postgresql://owner:${VALUE}@db.example.com:5432/fono?sslmode=require`;
const ECHO = ["sh", "-c", `echo ${ARGUMENT} > /dev/null; test -n "$DATABASE_URL"`];
const SLEEP = ["sh", "-c", "sleep 30"];

const toml = (commands: object[]) =>
  [
    'project_id = "proj_1"',
    ...commands.map((entry) =>
      [
        "[[agent.commands]]",
        ...Object.entries(entry).map(([key, value]) => `${key} = ${JSON.stringify(value)}`),
      ].join("\n"),
    ),
  ].join("\n\n");

const ENTRIES = [
  { command: ECHO, environment: "development", keys: ["DATABASE_URL", "REDIS_URL"] },
  { command: SLEEP, environment: "development", keys: ["DATABASE_URL"], lease: "1h" },
];

function memoryKeychain() {
  let stored: string | null = null;
  return {
    get: async () => stored,
    set: async (value: string) => void (stored = value),
  };
}

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function connect(
  options: {
    mode?: ApprovalMode;
    answer?: "allow-once" | "deny";
    target?: AgentTarget;
    env?: Record<string, string>;
  } = {},
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "relic-pass-tools-")));
  const directory = join(root, "state");
  const receiptDir = join(root, "receipts");
  const config = join(root, "relic.toml");
  writeFileSync(config, toml(ENTRIES));
  const prompts: PromptInput[] = [];
  const recorded: unknown[] = [];
  const fetched: string[][] = [];
  const leases: { ttlMs: number; dropped: boolean }[] = [];
  const gate = new ApprovalGate({
    mode: options.mode ?? "ask",
    prompt: {
      kind: "fake",
      async ask(input) {
        prompts.push(input);
        return options.answer ?? "allow-once";
      },
    },
  });
  const passes = new JobPasses({
    receipts: new ReceiptStore(receiptDir, memoryKeychain()),
    directory,
    tickMs: 25,
  });
  const runDeps: Partial<AgentDeps> = {
    env: { PATH: process.env.PATH, ...options.env },
    cwd: () => root,
    requireAuth: async () => null,
    canUnlock: async () => true,
    resolveProjectId: async (id) => id ?? "proj_1",
    resolveAgentPolicy: (request) => resolveAgentPolicyFile(request, root),
    resolveReviewed: (request) => resolveReviewedFile(request, root),
    loadPolicy: () => loadAgentPolicy(root),
    fetchSecrets: async (_source, _project, _options, selection) => {
      const keys = [...(selection?.keys ?? [])];
      fetched.push(keys);
      return Object.fromEntries(keys.map((key) => [key, key === "DATABASE_URL" ? DB_URL : VALUE]));
    },
    createLease: async (url, ttlMs): Promise<DatabaseLease> => {
      const lease = { ttlMs, dropped: false };
      leases.push(lease);
      return {
        role: "relic_lease_0123456789abcdef",
        password: VALUE,
        expiresAt: 0,
        url,
        staleCleanupFailed: false,
        drop: async () => (lease.dropped = true),
      };
    },
    runCommand: runCommandCaptured,
    runStore: {
      request: async (input) => String(recorded.push(input)),
      outcome: async (id, outcome) => void recorded.push({ id, ...outcome }),
    },
  };
  const server = createMcpServer(gate, options.target, { runDeps, passes });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  cleanups.push(async () => {
    await passes.close("closed", 1_000);
    await client.close();
    rmSync(root, { recursive: true, force: true });
  });
  const replies: string[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const text = result.content[0]!.text;
    replies.push(text);
    return { text, isError: result.isError === true, json: () => JSON.parse(text) };
  };
  const run = (command: string[], more: object = { environment: "development" }) =>
    call("run-with-secrets", { command, ...more });
  const askForPass = (more: object = {}) =>
    call("request-pass", { commands: [{ command: ECHO }], minutes: 10, runs: 2, ...more });
  return {
    client,
    config,
    directory,
    receiptDir,
    prompts,
    recorded,
    fetched,
    leases,
    passes,
    replies,
    call,
    run,
    askForPass,
  };
}

describe("job pass tools", () => {
  test("one approval covers the runs of the pass, and the next run asks again", async () => {
    const t = await connect();
    expect(
      (await t.askForPass({ commands: [{ command: ECHO, keys: ["DATABASE_URL"] }] })).json(),
    ).toMatchObject({
      active: true,
      runsLeft: 2,
      endsOnSleep: true,
      commands: [{ command: ECHO, environment: "development", keys: ["DATABASE_URL"] }],
    });
    expect((await t.run(ECHO)).json()).toMatchObject({ exitCode: 0, pass: { runsLeft: 1 } });
    expect((await t.run(ECHO)).json()).toMatchObject({ exitCode: 0, pass: { runsLeft: 0 } });
    expect(t.prompts).toHaveLength(1);
    expect((await t.call("get-pass")).json()).toEqual({ active: false, endedBy: "runs" });
    expect(t.fetched).toEqual([["DATABASE_URL"], ["DATABASE_URL"]]);

    await t.run(ECHO);
    expect(t.prompts).toHaveLength(2);
    expect(t.prompts[1]!.request?.command).toEqual(ECHO);
    expect(t.fetched[2]).toEqual(["DATABASE_URL", "REDIS_URL"]);
    expect(
      t.recorded.filter((entry) => (entry as { type?: string }).type === "approved"),
    ).toMatchObject([{ approval: "pass" }, { approval: "pass" }, { approval: "asked" }]);
    expect(t.recorded[0]).toMatchObject({ rule: 1, keys: ["DATABASE_URL"] });
  });

  test("a changed relic.toml widens nothing", async () => {
    const t = await connect();
    await t.askForPass();
    writeFileSync(
      t.config,
      toml([{ ...ENTRIES[0], keys: ["DATABASE_URL", "REDIS_URL", "ADMIN_KEY"] }]),
    );
    await t.run(ECHO);
    expect(t.prompts).toHaveLength(2);
    expect(t.prompts[1]!.text).toContain("ADMIN_KEY");

    writeFileSync(t.config, "project_id = ");
    expect((await t.run(ECHO)).isError).toBe(true);
    writeFileSync(t.config, 'project_id = "proj_1"');
    await t.run(ECHO);
    expect(t.prompts).toHaveLength(3);

    writeFileSync(t.config, toml(ENTRIES));
    await t.run(ECHO);
    expect(t.prompts).toHaveLength(3);
  });

  test("an agent can't change or extend its pass, and has no tool that approves one", async () => {
    const t = await connect();
    const { tools } = await t.client.listTools();
    expect(tools.map(({ name }) => name).filter((name) => name.includes("pass"))).toEqual([
      "request-pass",
      "get-pass",
      "end-pass",
    ]);
    await t.askForPass();
    const again = await t.askForPass({ minutes: 480, runs: 200 });
    expect(again.isError).toBe(true);
    expect(t.prompts).toHaveLength(1);
    expect((await t.askForPass({ approved: true })).isError).toBe(true);
    expect((await t.call("get-pass")).json().runsLeft).toBe(2);
  });

  test("without an approval there is no pass", async () => {
    const t = await connect({ answer: "deny" });
    const result = await t.askForPass();
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain("The operator denied this request. There is no job pass.");
    expect((await t.call("get-pass")).json()).toEqual({ active: false });
    expect(readdirSync(join(t.directory, "..")).includes("state")).toBe(false);
  });

  test("refuses a wider pass before anybody is asked", async () => {
    const t = await connect();
    for (const wider of [
      { commands: [{ command: [...ECHO, "x"] }] },
      { commands: [{ command: ECHO, keys: ["ADMIN_KEY"] }] },
      { minutes: 481 },
      { runs: 201 },
    ]) {
      const result = await t.askForPass(wider);
      expect(result.isError).toBe(true);
    }
    expect(t.prompts).toHaveLength(0);
  });

  test("ending the pass stops its command and drops the lease", async () => {
    for (const end of ["tool", "command"] as const) {
      const t = await connect();
      const pass = (await t.askForPass({ commands: [{ command: SLEEP }] })).json();
      const running = t.run(SLEEP);
      while (t.leases.length === 0) await Bun.sleep(10);
      // The role can't outlive the pass, although the policy allows it an hour.
      expect(t.leases[0]!.ttlMs).toBeLessThanOrEqual(10 * 60_000);
      await Bun.sleep(100);
      if (end === "tool") expect((await t.call("end-pass")).json()).toEqual({ ended: true });
      else expect(await endPasses([pass.id], t.directory)).toEqual([{ id: pass.id, ended: true }]);
      expect(t.leases[0]!.dropped).toBe(true);
      expect((await running).json()).toMatchObject({
        signal: "SIGTERM",
        passEnded: end === "tool" ? "agent" : "ended",
      });
      await t.run(ECHO);
      expect(t.prompts).toHaveLength(2);
    }
  });

  test("a reviewed server gives a pass for its environment and hides the output", async () => {
    const target: AgentTarget = { mode: "review", projectId: "proj_1", environment: "development" };
    const t = await connect({ target });
    await t.askForPass();
    expect(t.prompts[0]!.text).toContain("exit status only");
    const first = await t.run(ECHO, { keys: ["DATABASE_URL"] });
    expect(first.json()).toEqual({ exitCode: 0, pass: { id: expect.any(String), runsLeft: 1 } });
    expect(t.fetched).toEqual([["DATABASE_URL"]]);
    await t.run(ECHO, { keys: ["ADMIN_KEY"] });
    expect(t.prompts).toHaveLength(2);

    const staging = await connect({ target: { ...target, environment: "staging" } });
    expect((await staging.askForPass()).text).toContain("another environment");
    expect(staging.prompts).toHaveLength(0);
  });

  test("is not offered without approval or in check mode, and needs a local login", async () => {
    const off = await connect({ mode: "off" });
    const check = await connect({
      target: { mode: "check", projectId: "proj_1", environment: "development" },
    });
    for (const { client } of [off, check]) {
      const names = (await client.listTools()).tools.map(({ name }) => name);
      expect(names.some((name) => name.includes("pass"))).toBe(false);
    }
    const token = await connect({ env: { RELIC_SERVICE_TOKEN: "relic_sa_x" } });
    expect((await token.askForPass()).text).toContain("local login");
  });

  test("no record, file or error holds a value or an argument", async () => {
    const t = await connect();
    await t.askForPass({ commands: [{ command: [ARGUMENT] }] });
    await t.askForPass({ commands: [{ command: ECHO, keys: [VALUE] }] });
    const pass = (await t.askForPass({ commands: [{ command: ECHO }, { command: SLEEP }] })).text;
    await t.run(ECHO);
    await t.passes.flush();
    const read = (directory: string) =>
      readdirSync(directory).map((name) => readFileSync(join(directory, name), "utf8"));
    const status = read(t.directory);
    expect(status).toHaveLength(1);
    await t.call("end-pass");
    const receipts = read(t.receiptDir);
    expect(receipts).toHaveLength(2);
    expect(receipts.join()).toContain("DATABASE_URL");
    const files = [...status, ...receipts];
    // The agent gets back the command that it asked for. Nothing else does.
    const written = [
      ...files,
      JSON.stringify(t.recorded),
      ...t.replies.filter((text) => text !== pass),
    ];
    for (const text of written) {
      expect(text).not.toContain(VALUE);
      expect(text).not.toContain(ARGUMENT);
    }
    expect(pass).not.toContain(VALUE);
  });

  test("the pass ends with the server, and its command with it", async () => {
    for (const how of ["SIGTERM", "stdin"] as const) {
      const root = mkdtempSync(join(tmpdir(), "relic-pass-process-"));
      cleanups.push(() => rmSync(root, { recursive: true, force: true }));
      const script = join(root, "server.ts");
      const from = (name: string) => JSON.stringify(join(import.meta.dir, name));
      writeFileSync(
        script,
        `import { JobPasses, resolvePassTerms } from ${from("job-pass.ts")};
         import { ReceiptStore } from ${from("../lib/agent-receipt/store.ts")};
         import { endPassWithProcess } from ${from("pass-tools.ts")};
         import { parseAgentPolicy } from ${from("policy.ts")};
         import { runCommandCaptured } from ${from("run-command.ts")};
         const command = ["sh", "-c", "echo $$ > ${join(root, "child")}; sleep 30"];
         const entry = { command, environment: "development", keys: ["A"] };
         const policy = parseAgentPolicy({ project_id: "p", agent: { commands: [entry] } } as never);
         const where = { projectId: "p", cwd: "/", reviewed: false };
         const passes = new JobPasses({
           directory: ${JSON.stringify(join(root, "state"))},
           receipts: new ReceiptStore(${JSON.stringify(join(root, "receipts"))}, {
             get: async () => { throw new Error("No keychain"); },
             set: async () => {},
           }),
         });
         process.stdin.resume();
         endPassWithProcess(passes);
         await passes.start(resolvePassTerms({ commands: [{ command }], minutes: 1, runs: 1 }, policy, where));
         const claim = (await passes.claim({ ...where, command, environment: "development" }, policy))!;
         await runCommandCaptured({ command, env: { PATH: process.env.PATH! }, secrets: {}, timeoutMs: 60_000, signal: claim.signal });
         claim.done();
         await new Promise(() => {});`,
      );
      const server = Bun.spawn([process.execPath, script], { stdin: "pipe", stderr: "inherit" });
      const started = () =>
        readdirSync(root).includes("child") && readFileSync(join(root, "child"), "utf8").trim();
      while (!started()) await Bun.sleep(20);
      const pid = Number(started());
      if (how === "SIGTERM") server.kill("SIGTERM");
      else server.stdin.end();
      expect(await server.exited).toBe(how === "SIGTERM" ? 143 : 0);
      expect(() => process.kill(pid, 0)).toThrow();
      expect(readdirSync(join(root, "state"))).toEqual([]);
      const receipts = await readReceipts(join(root, "receipts"));
      expect(receipts.map(({ receipt }) => receipt?.end?.endedBy)).toEqual([undefined, "closed"]);
    }
  });
});
