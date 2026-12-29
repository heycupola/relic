import { describe, expect, test } from "bun:test";
import type { ConfigResult } from "../lib/config";
import { connectionForUrl } from "../lib/connect";
import { type DatabaseLease, DbLeaseError } from "../lib/db-lease";
import { ApprovalGate, type PromptInput, sessionKey, snapshotRequest } from "./approval";
import { AgentPolicyError, parseAgentPolicy, resolveReviewedSettings } from "./policy";
import { MAX_TAIL_CHARS, redactedTail, runCommandCaptured, TAIL_LINES } from "./run-command";
import { runWithSecrets, type RunWithSecretsDeps } from "./server";

const PASSWORD = "fake-password-4821";
const ADMIN_URL = `postgres://owner:${PASSWORD}@db.example.com:5432/fono?sslmode=require`;
const LEASE_PASSWORD = "fake-lease-password-4822";
const LEASE_URL = `postgresql://relic_lease_0123456789abcdef:${LEASE_PASSWORD}@db.example.com:5432/fono?sslmode=require`;

function config(command: Record<string, unknown>): ConfigResult {
  return {
    configPath: "/fono/relic.toml",
    rootDir: "/fono",
    config: {
      project_id: "proj_1",
      agent: {
        commands: [
          {
            command: ["bun", "test"],
            environment: "development",
            keys: ["DATABASE_URL"],
            ...command,
          },
        ],
      },
    },
  } as unknown as ConfigResult;
}

describe("lease and output in the agent policy", () => {
  test("accepts a duration and the one output setting", () => {
    const { rules } = parseAgentPolicy(config({ lease: "15m", output: "redacted-tail" }).config);
    expect(rules[0]).toMatchObject({ lease: "15m", output: "redacted-tail" });
    for (const bad of [{ lease: 15 }, { lease: "15" }, { lease: "2d" }, { output: "all" }]) {
      expect(() => parseAgentPolicy(config(bad).config)).toThrow(AgentPolicyError);
    }
  });

  test("an unknown field says that an update may be needed", () => {
    expect(() => parseAgentPolicy(config({ sandbox: true }).config)).toThrow(/relic upgrade/);
  });

  test("a reviewed run takes the settings of its exact command and environment", () => {
    const file = config({ lease: "15m" });
    const request = { command: ["bun", "test"], environment: "Development", projectId: "proj_1" };
    expect(resolveReviewedSettings(file, request)).toEqual({ rule: 1, settings: { lease: "15m" } });
    expect(resolveReviewedSettings(file, { ...request, command: ["bun"] })).toBeNull();
    expect(resolveReviewedSettings(file, { ...request, environment: "production" })).toBeNull();
    expect(resolveReviewedSettings(file, { ...request, projectId: "proj_2" })).toBeNull();
    expect(resolveReviewedSettings(null, request)).toBeNull();
  });
});

describe("a run with a lease and an output setting", () => {
  function harness(options: { secrets?: Record<string, string>; dropped?: boolean } = {}) {
    const events: string[] = [];
    const prompts: PromptInput[] = [];
    const runs: Array<Parameters<RunWithSecretsDeps["runCommand"]>[0]> = [];
    const gate = new ApprovalGate({
      mode: "ask",
      prompt: {
        kind: "fake",
        async ask(input) {
          events.push("prompt");
          prompts.push(input);
          return "allow-once";
        },
      },
    });
    const deps: RunWithSecretsDeps = {
      env: { PATH: "/usr/bin" },
      cwd: () => process.cwd(),
      requireAuth: async () => null,
      hasPassword: async () => true,
      resolveProjectId: async (id) => id ?? "proj_1",
      resolveAgentPolicy: async () => {
        throw new Error("not used");
      },
      resolveReviewed: async (request) =>
        resolveReviewedSettings(config({ lease: "15m", output: "redacted-tail" }), request),
      fetchSecrets: async () => {
        events.push("fetch");
        return options.secrets ?? { DATABASE_URL: ADMIN_URL };
      },
      createLease: async (url, ttlMs): Promise<DatabaseLease> => {
        events.push("lease");
        expect([url, ttlMs]).toEqual([ADMIN_URL, 900_000]);
        return {
          role: "relic_lease_0123456789abcdef",
          password: LEASE_PASSWORD,
          expiresAt: 0,
          url: LEASE_URL,
          staleCleanupFailed: false,
          async drop() {
            events.push("drop");
            return options.dropped ?? true;
          },
        };
      },
      runCommand: async (run) => {
        events.push("run");
        runs.push(run);
        return {
          exitCode: 1,
          signal: null,
          timedOut: false,
          stdout: "",
          stderr: "1 test failed",
          stdoutTruncated: false,
          stderrTruncated: false,
        };
      },
    };
    const run = (keys = Object.keys(options.secrets ?? { DATABASE_URL: "" })) =>
      runWithSecrets(
        { command: ["bun", "test"], environment: "development", projectId: "proj_1" },
        gate,
        undefined,
        deps,
        keys,
      );
    return { run, deps, events, prompts, runs };
  }

  test("shows both settings before anything runs, and drops the role at the end", async () => {
    const h = harness();
    const result = await h.run();
    expect(h.events).toEqual(["prompt", "fetch", "lease", "run", "drop"]);
    expect(h.prompts[0]!.text).toContain("Database lease: 15m.");
    expect(h.prompts[0]!.text).toContain(`last ${TAIL_LINES} lines of its output`);
    expect(h.prompts[0]!.request).toMatchObject({ lease: "15m", output: "redacted-tail" });
    expect(h.runs[0]).toMatchObject({ discardOutput: false, tailOnFailure: true });
    expect(h.runs[0]!.env.DATABASE_URL).toBe(LEASE_URL);
    expect(JSON.stringify(h.runs[0]!.env)).not.toContain(PASSWORD);
    expect(Object.values(h.runs[0]!.secrets)).toEqual([ADMIN_URL, LEASE_URL, LEASE_PASSWORD]);
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      exitCode: 1,
      outputTail: { stdout: "", stderr: "1 test failed" },
    });
  });

  test("tells the agent when the role could not be dropped", async () => {
    const result = await harness({ dropped: false }).run();
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ leaseDropped: false });
  });

  test("refuses to guess which database to lease, and never names a value", async () => {
    for (const secrets of [{ API_KEY: PASSWORD }, { A_URL: ADMIN_URL, B_URL: ADMIN_URL }]) {
      const h = harness({ secrets: secrets as unknown as Record<string, string> });
      const text = (await h.run()).content[0]!.text;
      expect(text).toContain("exactly one PostgreSQL URL");
      expect(text).not.toContain("4821");
      expect(h.events).toEqual(["prompt", "fetch"]);
    }
  });

  test("runs nothing when the policy can't be read", async () => {
    const h = harness();
    h.deps.resolveReviewed = async () => {
      throw new AgentPolicyError("bad");
    };
    expect((await h.run()).content[0]!.text).toContain("not valid");
    expect(h.events).toEqual([]);
  });

  test("a session approval doesn't cover another lease or output", () => {
    const base = {
      command: ["bun", "test"],
      cwd: "/fono",
      projectId: "proj_1",
      environment: "development",
      folder: null,
      scope: null,
      credentialSource: "session" as const,
      allowDangerousEnvDump: false,
      timeoutSeconds: 120,
    };
    const keys = [{}, { lease: "15m" }, { lease: "1h" }, { output: "redacted-tail" as const }].map(
      (settings) => sessionKey(snapshotRequest({ ...base, ...settings })),
    );
    expect(new Set(keys).size).toBe(4);
  });
});

describe("the redacted tail", () => {
  const secrets = {
    DATABASE_URL: ADMIN_URL,
    CERT: "-----BEGIN-----\nfake-line-of-a-key\n-----END-----",
  };

  test("removes a value, the password in its URL, and common encodings", () => {
    const text = [
      ADMIN_URL,
      `password ${PASSWORD} rejected`,
      Buffer.from(PASSWORD).toString("base64"),
      encodeURIComponent(ADMIN_URL),
      "key fake-line-of-a-key",
      `\u001b[31mfake-pass\u001b[0mword-4821`,
    ].join("\n");
    const tail = redactedTail({ text, truncated: false }, secrets);
    expect(tail).not.toContain("4821");
    expect(tail).not.toContain(Buffer.from(PASSWORD).toString("base64"));
    expect(tail).not.toContain("fake-line-of-a-key");
    expect(tail).toContain("password [REDACTED:DATABASE_URL] rejected");
  });

  test("keeps the last whole lines only", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
    const tail = redactedTail({ text: lines, truncated: false }, secrets).split("\n");
    expect(tail).toHaveLength(TAIL_LINES);
    expect(tail.at(-1)).toBe("line 99");
    const long = `${"x".repeat(MAX_TAIL_CHARS)}\nshort`;
    expect(redactedTail({ text: long, truncated: false }, secrets)).toBe("short");
    // The end of a value at a cut start is dropped with its line.
    expect(redactedTail({ text: "word-4821\nnext", truncated: true }, secrets)).toBe("next");
  });

  test("returns the end of a failed command and nothing of a successful one", async () => {
    const run = (script: string) =>
      runCommandCaptured({
        command: ["sh", "-c", script],
        env: { PATH: process.env.PATH!, DATABASE_URL: ADMIN_URL },
        secrets,
        timeoutMs: 10_000,
        tailOnFailure: true,
      });
    const noise = 'i=0; while [ $i -lt 3000 ]; do echo "$i $DATABASE_URL"; i=$((i+1)); done;';
    const failed = await run(`${noise} echo "could not connect to $DATABASE_URL" >&2; exit 1`);
    expect(failed.stdout.split("\n").at(-1)).toBe("2999 [REDACTED:DATABASE_URL]");
    expect(failed.stdout.split("\n").length).toBeLessThanOrEqual(TAIL_LINES);
    expect(failed.stderr).toBe("could not connect to [REDACTED:DATABASE_URL]");
    expect(failed.stdout).not.toContain("4821");
    expect(await run('echo "$DATABASE_URL"')).toMatchObject({
      exitCode: 0,
      stdout: "",
      stderr: "",
    });
  });
});

test("a project URL keeps only options a lease can keep", () => {
  expect(connectionForUrl(ADMIN_URL)).toMatchObject({ host: "db.example.com", username: "owner" });
  for (const url of [`${ADMIN_URL}&schema=public`, `${ADMIN_URL}?x`, "postgres://db/fono"]) {
    const error = (() => {
      try {
        connectionForUrl(url);
        return "";
      } catch (err) {
        return (err as Error).message;
      }
    })();
    expect(error).not.toBe("");
    expect(error).not.toContain("4821");
  }
  expect(new DbLeaseError("x")).toBeInstanceOf(Error);
});
