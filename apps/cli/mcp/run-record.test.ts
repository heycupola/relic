import { describe, expect, test } from "bun:test";
import { renderAgentLog, toAgentLogJson } from "../commands/agent";
import type { AgentRun, AgentRunList } from "@repo/tui/utils/agentRuns";
import { ApprovalGate, type PromptAnswer } from "./approval";
import { resolveAgentPolicyRequest } from "./policy";
import { type AgentRunOutcome, AgentRunRecord, type AgentRunRequest } from "./run-record";
import { runWithSecrets, type RunWithSecretsArgs, type RunWithSecretsDeps } from "./server";

const FAKE = "fake-value-4821";
const ARGUMENT = "--token=fake-argument-4822";

function harness(overrides: Partial<RunWithSecretsDeps> = {}) {
  const requests: AgentRunRequest[] = [];
  const outcomes: AgentRunOutcome[] = [];
  const events: string[] = [];
  const deps: RunWithSecretsDeps = {
    env: { PATH: "/usr/bin" },
    cwd: () => process.cwd(),
    requireAuth: async () => null,
    hasPassword: async () => true,
    resolveProjectId: async (explicit) => explicit ?? "proj_1",
    resolveAgentPolicy: async (request) => ({
      allowed: true,
      environment: request.environment ?? "development",
    }),
    fetchSecrets: async (_source, _project, _options, selection) => {
      events.push("fetch");
      return Object.fromEntries([...(selection?.keys ?? ["API_KEY"])].map((key) => [key, FAKE]));
    },
    runCommand: async () => {
      events.push("run");
      return {
        exitCode: 3,
        signal: null,
        timedOut: false,
        stdout: FAKE,
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
      };
    },
    runStore: {
      async request(input) {
        events.push("record");
        requests.push(input);
        return "run_1";
      },
      async outcome(runId, outcome) {
        expect(runId).toBe("run_1");
        outcomes.push(outcome);
      },
    },
    ...overrides,
  };
  return { deps, requests, outcomes, events };
}

function gate(mode: "ask" | "off" | "session", ...answers: PromptAnswer[]) {
  return new ApprovalGate({
    mode,
    prompt: { kind: "fake", ask: async () => answers.shift() ?? "deny" },
  });
}

const args = (overrides: Partial<RunWithSecretsArgs> = {}): RunWithSecretsArgs => ({
  command: ["npm", "test", ARGUMENT],
  environment: "development",
  ...overrides,
});

describe("the record of an agent run", () => {
  test("has the request, the approval and the result, without the command or a value", async () => {
    const h = harness();
    await runWithSecrets(args({ folder: "api" }), gate("ask", "allow-once"), undefined, h.deps, [
      "DATABASE_URL",
    ]);
    expect(h.requests).toEqual([
      {
        projectId: "proj_1",
        environment: "development",
        folder: "api",
        rule: undefined,
        keys: ["DATABASE_URL"],
      },
    ]);
    expect(h.outcomes).toEqual([
      { type: "approved", approval: "asked" },
      {
        type: "finished",
        exitCode: 3,
        signal: undefined,
        timedOut: undefined,
        durationMs: expect.any(Number),
      },
    ]);
    expect(h.events).toEqual(["record", "fetch", "run"]);
    const recorded = JSON.stringify([h.requests, h.outcomes]);
    expect(recorded).not.toContain(FAKE);
    expect(recorded).not.toContain("4822");
    expect(recorded).not.toContain("npm");
  });

  test("names the policy entry and its keys", async () => {
    const config = {
      configPath: "/fono/relic.toml",
      rootDir: "/fono",
      config: {
        project_id: "proj_2",
        profiles: { api: { environment: "preview", secrets: { URL: "DATABASE_URL" } } },
        agent: {
          commands: [
            { command: ["bun", "dev"], environment: "development", keys: ["A"] },
            { command: ["npm", "test", ARGUMENT], environment: "preview", keys: ["db/B", "C"] },
          ],
        },
      },
    } as never;
    const h = harness({
      resolveAgentPolicy: async (request) => resolveAgentPolicyRequest(config, request),
    });
    await runWithSecrets(args({ environment: "preview" }), gate("off"), undefined, h.deps);
    expect(h.requests).toEqual([
      {
        projectId: "proj_2",
        environment: "preview",
        folder: undefined,
        rule: 2,
        keys: ["B", "C"],
      },
    ]);
    expect(h.outcomes[0]).toEqual({ type: "approved", approval: "off" });

    // A command outside the policy is recorded as refused, and the answer does not repeat it.
    const refused = await runWithSecrets(
      args({ command: ["psql", ARGUMENT] }),
      gate("ask", "allow-once"),
      undefined,
      h.deps,
    );
    expect(refused.content[0]!.text).toContain("not allowed by the agent policy");
    expect(refused.content[0]!.text).not.toContain("4822");
    expect(h.outcomes.at(-1)).toEqual({ type: "denied", reason: "policy" });
  });

  test("says why there was no approval, and when a session approval was used again", async () => {
    for (const [answer, reason] of [
      ["deny", "declined"],
      ["timeout", "timeout"],
    ] as const) {
      const h = harness();
      await runWithSecrets(args(), gate("ask", answer), undefined, h.deps);
      expect(h.requests[0]).toMatchObject({ allKeys: true });
      expect(h.outcomes).toEqual([{ type: "denied", reason }]);
      expect(h.events).toEqual(["record"]);
    }
    const h = harness();
    const session = gate("session", "allow-session");
    await runWithSecrets(args(), session, undefined, h.deps);
    await runWithSecrets(args(), session, undefined, h.deps);
    expect(h.outcomes.filter((o) => o.type === "approved")).toEqual([
      { type: "approved", approval: "asked" },
      { type: "approved", approval: "session" },
    ]);
  });

  test("closes the record when the command cannot start", async () => {
    const h = harness({
      runCommand: async () => {
        throw new Error("not found");
      },
    });
    await runWithSecrets(args(), gate("off"), undefined, h.deps);
    expect(h.outcomes).toEqual([
      { type: "approved", approval: "off" },
      { type: "finished", started: false },
    ]);
  });

  test("runs without a record for a service token, and when the server does not take it", async () => {
    const token = harness({ env: { RELIC_SERVICE_TOKEN: "relic_sa_x" } });
    await runWithSecrets(args(), gate("off"), undefined, token.deps);
    expect(token.requests).toEqual([]);

    let warnings = 0;
    const store = {
      request: async () => {
        throw new Error(FAKE);
      },
      outcome: async () => {},
    };
    const record = new AgentRunRecord(
      store,
      { projectId: "p", environment: "e" },
      () => warnings++,
    );
    record.add({ type: "approved", approval: "off" });
    await record.flush();
    expect(warnings).toBe(1);
  });

  test("does not hold back the answer when the server is slow", async () => {
    const record = new AgentRunRecord(
      { request: () => new Promise<string>(() => {}), outcome: async () => {} },
      { projectId: "p", environment: "e" },
    );
    const start = performance.now();
    await record.flush(20);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

test("relic agent log shows key names, the policy entry and the result", () => {
  const now = Date.UTC(2026, 11, 29, 12);
  const run = (overrides: Partial<AgentRun>): AgentRun => ({
    id: "run_1" as AgentRun["id"],
    status: "finished",
    requestedAt: now - 3_600_000,
    decidedAt: null,
    finishedAt: null,
    environment: "development",
    folder: null,
    keys: ["DATABASE_URL", "REDIS_URL"],
    allKeys: false,
    rule: 2,
    profile: null,
    approval: "asked",
    denialReason: null,
    started: true,
    exitCode: 1,
    signal: null,
    timedOut: false,
    durationMs: 1200,
    userId: "user_1",
    userEmail: "can@example.com",
    ...overrides,
  });
  const list: AgentRunList = {
    projectName: "fono",
    hasMore: false,
    runs: [
      run({}),
      run({ status: "denied", denialReason: "declined", allKeys: true, keys: [], rule: null }),
      run({ status: "requested", requestedAt: now - 60_000, folder: "api" }),
      run({ status: "approved" }),
    ],
  };
  const lines = renderAgentLog(list, now).map(Bun.stripANSI);
  expect(lines[0]).toMatch(/^WHEN +RESULT +ENVIRONMENT +RULE +BY +KEYS$/);
  expect(lines[1]).toMatch(/exit 1 +development +2 +can@example\.com +DATABASE_URL, REDIS_URL$/);
  expect(lines[2]).toMatch(/declined +development +- +can@example\.com +all keys$/);
  expect(lines[3]).toMatch(/waiting +development\/api/);
  expect(lines[4]).toMatch(/unknown/);
  expect(toAgentLogJson("proj_1", list, now)).toMatchObject({
    projectId: "proj_1",
    projectName: "fono",
    runs: [{ result: "exit 1", rule: 2, exitCode: 1 }, { result: "declined" }, {}, {}],
  });
});
