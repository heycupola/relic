import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectKey, createServiceAccountKeys, encryptSecret } from "@repo/crypto";
import type { ValuesDeps } from "../lib/guard/values";
import type { FetchLike } from "../lib/scan/github";
import { GitHubScanError } from "../lib/scan/github";
import { buildZip } from "../lib/scan/test-zip";
import { createPrinter } from "../lib/ui";
import { capturePrinter } from "../lib/ui.capture";
import {
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_FINDINGS,
  type GithubScanReport,
  type LogsScanReport,
  renderGithubReport,
  renderLogsReport,
  resolveScanEnvironments,
  runScanGithub,
  runScanLogs,
  ScanUsageError,
} from "./scan";

const CLI_ENTRY = join(import.meta.dir, "../index.ts");
const STRIPE_KEY = "[REDACTED:stripe-secret-token]";
const DB_PASSWORD = "[REDACTED:password]";

function render(report: LogsScanReport | GithubScanReport): string[] {
  const { lines, to } = capturePrinter();
  if (report.mode === "logs") renderLogsReport(report, to);
  else renderGithubReport(report, to);
  return lines;
}

function serviceTokenDeps(
  secrets: Record<string, string>,
  seenEnvironments?: string[],
): ValuesDeps {
  return {
    env: { RELIC_SERVICE_TOKEN: "rsk_test" },
    validateSession: mock(() => Promise.resolve({ isValid: false })),
    getPassword: mock(() => Promise.resolve(null)),
    getApi: mock(() => Promise.reject(new Error("unused"))),
    getProjectKey: mock(() => Promise.reject(new Error("unused"))),
    decryptSecrets: mock(() => Promise.reject(new Error("unused"))),
    exportWithServiceToken: mock((environment: string) => {
      seenEnvironments?.push(environment);
      return Promise.resolve(secrets);
    }),
    exportWithApiKey: mock(() => Promise.resolve({})),
  };
}

const offlineDeps: ValuesDeps = {
  ...serviceTokenDeps({}),
  env: {},
  validateSession: mock(() => Promise.reject(new Error("fetch failed"))),
};

const SECRETS = { STRIPE_KEY, DB_PASSWORD };

describe("resolveScanEnvironments", () => {
  test("prefers explicit environments, then RELIC_ENVIRONMENT", () => {
    expect(resolveScanEnvironments(["staging"], { RELIC_ENVIRONMENT: "production" })).toEqual([
      "staging",
    ]);
    expect(resolveScanEnvironments(undefined, { RELIC_ENVIRONMENT: "production" })).toEqual([
      "production",
    ]);
    expect(resolveScanEnvironments([], {})).toEqual([]);
  });
});

describe("runScanLogs", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "relic-scan-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("reports key names and line numbers, then a rotate-now hint", async () => {
    const logPath = join(dir, "ci.log");
    await writeFile(
      logPath,
      ["build started", `stripe=${STRIPE_KEY}`, "ok", `db=${DB_PASSWORD}`, ""].join("\n"),
    );

    const { report, exitCode } = await runScanLogs(
      logPath,
      { environment: ["production"] },
      { cwd: dir, env: {}, valuesDeps: serviceTokenDeps(SECRETS) },
    );

    expect(exitCode).toBe(EXIT_FINDINGS);
    expect(report).toMatchObject({
      mode: "logs",
      source: logPath,
      scanned: { lines: 4 },
      values: { status: "loaded", environments: ["production"], patterns: 2 },
    });
    expect(report.findings).toEqual([
      { line: 2, secrets: [{ key: "STRIPE_KEY", environment: "production" }] },
      { line: 4, secrets: [{ key: "DB_PASSWORD", environment: "production" }] },
    ]);
    expect(report.rotateNow.map((item) => item.key)).toEqual(["STRIPE_KEY", "DB_PASSWORD"]);

    const lines = render(report);
    const text = lines.join("\n");
    expect(lines[0]).toMatch(/^LOG +FOUND$/);
    expect(lines.slice(1, 4)).toEqual([
      `${logPath}:2  STRIPE_KEY (production)`,
      `${logPath}:4  DB_PASSWORD (production)`,
      "",
    ]);
    expect(lines[4]).toEndWith(` 2 findings in "${logPath}" (4 lines)`);
    expect(lines[5]).toBe("  Matched 2 secret values from: production");
    expect(text).toContain(`${logPath}:2`);
    expect(text).toContain(`${logPath}:4`);
    expect(text).toContain("STRIPE_KEY");
    expect(text).toContain("DB_PASSWORD");
    expect(text).toContain("Rotate now:");
    expect(text).toContain("relic rotation");
    expect(text).toContain("relic rotation status -e production");

    const serialized = JSON.stringify(report);
    for (const value of [STRIPE_KEY, DB_PASSWORD]) {
      expect(serialized).not.toContain(value);
      expect(text).not.toContain(value);
    }
  });

  test("reports clean logs with exit code 0", async () => {
    const logPath = join(dir, "ci.log");
    await writeFile(logPath, "all good\n");

    const { report, exitCode } = await runScanLogs(
      logPath,
      { environment: ["production"] },
      { cwd: dir, env: {}, valuesDeps: serviceTokenDeps(SECRETS) },
    );

    expect(exitCode).toBe(EXIT_CLEAN);
    expect(report.findings).toEqual([]);
    expect(report.rotateNow).toEqual([]);
    expect(render(report)[0]).toEndWith(` No leaks found in "${logPath}" (1 line)`);
  });

  test("scans stdin", async () => {
    const { report, exitCode } = await runScanLogs(
      "-",
      { environment: ["production"] },
      {
        cwd: dir,
        env: {},
        valuesDeps: serviceTokenDeps(SECRETS),
        readStdin: async () => `piped ${STRIPE_KEY}\n`,
      },
    );

    expect(exitCode).toBe(EXIT_FINDINGS);
    expect(report.source).toBe("stdin");
    expect(report.findings).toEqual([
      { line: 1, secrets: [{ key: "STRIPE_KEY", environment: "production" }] },
    ]);
  });

  test("uses RELIC_ENVIRONMENT when -e is omitted and lets -e override it", async () => {
    const logPath = join(dir, "ci.log");
    await writeFile(logPath, `${STRIPE_KEY}\n`);

    const seen: string[] = [];
    const { report } = await runScanLogs(
      logPath,
      {},
      {
        cwd: dir,
        env: { RELIC_ENVIRONMENT: "staging" },
        valuesDeps: serviceTokenDeps(SECRETS, seen),
      },
    );
    expect(report.values).toMatchObject({ status: "loaded", environments: ["staging"] });
    expect(seen).toEqual(["staging"]);

    const override: string[] = [];
    const { report: overrideReport } = await runScanLogs(
      logPath,
      { environment: ["production"] },
      {
        cwd: dir,
        env: { RELIC_ENVIRONMENT: "staging" },
        valuesDeps: serviceTokenDeps(SECRETS, override),
      },
    );
    expect(overrideReport.values).toMatchObject({ environments: ["production"] });
    expect(override).toEqual(["production"]);
  });

  test("fails with exit code 2 when secret values cannot be loaded", async () => {
    const logPath = join(dir, "ci.log");
    await writeFile(logPath, `${STRIPE_KEY}\n`);

    const { report, exitCode } = await runScanLogs(
      logPath,
      { project: "project_123" },
      { cwd: dir, env: {}, valuesDeps: offlineDeps },
    );

    expect(exitCode).toBe(EXIT_ERROR);
    expect(report.values.status).toBe("skipped");
    expect(report.findings).toEqual([]);
    const text = render(report).join("\n");
    expect(text).toContain("Could not load secret values");
    expect(text).toContain("fetch failed");
  });

  test("validates options and missing files", async () => {
    expect(
      runScanLogs(join(dir, "missing.log"), {}, { cwd: dir, env: {}, valuesDeps: offlineDeps }),
    ).rejects.toThrow("Could not read");
    expect(
      runScanLogs("-", { minLength: "zero" }, { cwd: dir, env: {}, valuesDeps: offlineDeps }),
    ).rejects.toBeInstanceOf(ScanUsageError);
  });
});

function mockFetch(routes: Record<string, () => Response | Promise<Response>>): FetchLike {
  return async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes[url];
    if (!route) return new Response("not found", { status: 404 });
    return route();
  };
}

const PATCH = ["@@ -1,2 +1,3 @@", " context", `+const stripe = "${STRIPE_KEY}";`].join("\n");

async function githubRoutes() {
  const zip = await buildZip([
    { name: "build/1_Test.txt", content: `tests\nleaked ${DB_PASSWORD}\n`, deflate: true },
  ]);
  return {
    "https://api.github.test/repos/acme/app/commits?per_page=1&page=1": () =>
      new Response(JSON.stringify([{ sha: "abc123" }]), { status: 200 }),
    "https://api.github.test/repos/acme/app/commits/abc123": () =>
      new Response(
        JSON.stringify({
          files: [{ filename: "src/config.ts", status: "modified", patch: PATCH }],
        }),
        { status: 200 },
      ),
    "https://api.github.test/repos/acme/app/actions/runs?per_page=1&page=1": () =>
      new Response(
        JSON.stringify({ workflow_runs: [{ id: 9, name: "CI", status: "completed" }] }),
        { status: 200 },
      ),
    "https://api.github.test/repos/acme/app/actions/runs/9/logs": () =>
      new Response(zip, { status: 200, headers: { "content-type": "application/zip" } }),
  };
}

describe("runScanGithub", () => {
  test("scans commits and Actions logs and prints rotate-now hints", async () => {
    const routes = await githubRoutes();
    const { report, exitCode } = await runScanGithub(
      { repo: "acme/app", environment: ["production"], commits: "1", runs: "1" },
      {
        cwd: process.cwd(),
        env: { GITHUB_TOKEN: "test-token" },
        valuesDeps: serviceTokenDeps(SECRETS),
        github: { fetch: mockFetch(routes), apiBaseUrl: "https://api.github.test" },
      },
    );

    expect(exitCode).toBe(EXIT_FINDINGS);
    expect(report).toMatchObject({
      mode: "github",
      repo: "acme/app",
      scanned: { commits: 1, runs: 1, logEntries: 1, skippedFiles: 0, skippedRuns: 0 },
      values: { status: "loaded" },
    });
    expect(report.findings).toEqual([
      {
        type: "commit",
        sha: "abc123",
        file: "src/config.ts",
        line: 2,
        secrets: [{ key: "STRIPE_KEY", environment: "production" }],
      },
      {
        type: "log",
        runId: 9,
        runName: "CI",
        entry: "build/1_Test.txt",
        line: 2,
        secrets: [{ key: "DB_PASSWORD", environment: "production" }],
      },
    ]);
    expect(report.rotateNow.map((item) => item.key)).toEqual(["STRIPE_KEY", "DB_PASSWORD"]);

    const lines = render(report);
    const text = lines.join("\n");
    expect(lines.slice(0, 9)).toEqual([
      "Commits",
      "COMMIT  FILE             FOUND",
      "abc123  src/config.ts:2  STRIPE_KEY (production)",
      "",
      "Actions logs",
      "RUN     LOG                 FOUND",
      "9 (CI)  build/1_Test.txt:2  DB_PASSWORD (production)",
      "",
      expect.stringMatching(/^\S 2 findings in "acme\/app" \(1 commit, 1 workflow run\)$/),
    ]);
    expect(text).toContain("Commits");
    expect(text).toContain("Actions logs");
    expect(text).toContain("abc123");
    expect(text).toContain("src/config.ts:2");
    expect(text).toContain("9 (CI)");
    expect(text).toContain("Rotate now:");
    expect(text).toContain("relic rotation");

    const serialized = JSON.stringify(report);
    for (const value of [STRIPE_KEY, DB_PASSWORD]) {
      expect(serialized).not.toContain(value);
      expect(text).not.toContain(value);
    }
  });

  test("neutralizes terminal control characters in remote names", () => {
    const report: GithubScanReport = {
      mode: "github",
      repo: "acme/app",
      scanned: { commits: 1, runs: 1, logEntries: 1, skippedFiles: 0, skippedRuns: 0 },
      values: { status: "loaded", environments: ["production"], patterns: 1, warnings: [] },
      findings: [
        {
          type: "log",
          runId: 9,
          runName: "CI\u0007",
          entry: "build/1_Test.txt\n",
          line: 2,
          secrets: [{ key: "STRIPE_KEY", environment: "production" }],
        },
      ],
      warnings: ["warn\u001b[31m"],
      rotateNow: [],
    };

    // The printer strips control characters, so this one keeps what it is given.
    const written: string[] = [];
    renderGithubReport(
      report,
      createPrinter({}, (line) => written.push(line)),
    );
    const text = written.join("\n");
    expect(text).not.toContain("\u0007");
    expect(text).not.toContain("warn\u001b[31m");
    expect(text).toContain("9 (CI?)");
    expect(text).toContain("build/1_Test.txt?:2");
  });

  test("fails with exit code 2 when values cannot load and skips GitHub requests", async () => {
    let called = false;
    const { report, exitCode } = await runScanGithub(
      { repo: "acme/app" },
      {
        cwd: process.cwd(),
        env: { GITHUB_TOKEN: "test-token" },
        valuesDeps: offlineDeps,
        github: {
          fetch: async () => {
            called = true;
            return new Response("unexpected");
          },
        },
      },
    );

    expect(exitCode).toBe(EXIT_ERROR);
    expect(called).toBe(false);
    expect(report.values.status).toBe("skipped");
    expect(render(report)[0]).toContain("Could not load secret values");
  });

  test("validates repo, limits, and token", async () => {
    expect(
      runScanGithub({ repo: "not a repo" }, { env: {}, valuesDeps: serviceTokenDeps(SECRETS) }),
    ).rejects.toBeInstanceOf(GitHubScanError);

    expect(
      runScanGithub(
        { repo: "acme/app", commits: "-1" },
        { env: {}, valuesDeps: serviceTokenDeps(SECRETS) },
      ),
    ).rejects.toBeInstanceOf(ScanUsageError);

    const error = await runScanGithub(
      { repo: "acme/app", environment: ["production"], commits: "0", runs: "0" },
      {
        env: {},
        valuesDeps: serviceTokenDeps(SECRETS),
        github: {
          fetch: async () => new Response("unexpected"),
          env: {},
          exec: async () => ({ stdout: "", exitCode: 1 }),
        },
      },
    ).catch((err) => err);
    expect(error).toBeInstanceOf(GitHubScanError);
    expect(error.message).toContain("GITHUB_TOKEN");
  });
});

describe("relic scan CLI", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "relic-scan-home-"));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function runCli(args: string[]) {
    const proc = Bun.spawn(["bun", CLI_ENTRY, ...args], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        NO_COLOR: "1",
        RELIC_TELEMETRY: "false",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  test("registers logs and github subcommands", async () => {
    const result = await runCli(["scan", "--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("logs");
    expect(result.stdout).toContain("github");
  });

  test("returns a JSON error with exit code 2 for unreadable input", async () => {
    const result = await runCli(["scan", "logs", join(home, "missing.log"), "--json"]);
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: expect.stringContaining("Could not read"),
    });
  });

  test("rejects an invalid GitHub repo before authenticating", async () => {
    const result = await runCli(["scan", "github", "--repo", "bad", "--json"]);
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: expect.stringContaining("owner/name"),
    });
  });
});

describe("relic scan CLI end-to-end", () => {
  const token = `fixture-${crypto.randomUUID()}`;
  const STRIPE = "sk_live_e2e_stripe_secret_value";
  const DB = "postgres://e2e:supersecret@db.internal/app";
  let root: string;
  let relicServer: ReturnType<typeof Bun.serve>;
  let githubServer: ReturnType<typeof Bun.serve>;
  let exportBodies: Array<Record<string, unknown>> = [];
  let githubRequests: Array<{ url: string; authorization: string | null }> = [];

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "relic-scan-e2e-"));
    await writeFile(join(root, "relic.toml"), 'project_id = "fixture"\n');

    const keys = await createServiceAccountKeys(token);
    const { projectKey, encryptedProjectKey } = await createProjectKey(keys.publicKey);
    const fixtures = [
      { key: "STRIPE_SECRET_KEY", encryptedValue: await encryptSecret(projectKey, STRIPE) },
      { key: "DATABASE_URL", encryptedValue: await encryptSecret(projectKey, DB) },
    ];

    relicServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (
          new URL(request.url).pathname !== "/api/sa/secrets/export" ||
          request.headers.get("authorization") !== `Bearer ${token}`
        ) {
          return new Response(null, { status: 404 });
        }
        exportBodies.push((await request.json()) as Record<string, unknown>);
        return Response.json({
          ...keys,
          environmentId: "env",
          folderId: null,
          encryptedProjectKey,
          secrets: fixtures,
          count: fixtures.length,
        });
      },
    });

    const zip = await buildZip([
      { name: "build/1_Test.txt", content: `running\nleaked ${DB}\n`, deflate: true },
    ]);
    githubServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url);
        githubRequests.push({
          url: `${url.pathname}${url.search}`,
          authorization: request.headers.get("authorization"),
        });
        if (url.pathname === "/repos/acme/app/commits") {
          return Response.json([{ sha: "abc1234" }]);
        }
        if (url.pathname === "/repos/acme/app/commits/abc1234") {
          return Response.json({
            files: [
              {
                filename: "src/config.ts",
                status: "modified",
                patch: `@@ -1,2 +1,3 @@\n context\n+const stripe = "${STRIPE}";\n`,
              },
            ],
          });
        }
        if (url.pathname === "/repos/acme/app/actions/runs") {
          return Response.json({
            workflow_runs: [{ id: 9, name: "CI", status: "completed" }],
          });
        }
        if (url.pathname === "/repos/acme/app/actions/runs/9/logs") {
          return new Response(zip, { status: 200 });
        }
        return new Response("not found", { status: 404 });
      },
    });
  });

  afterAll(async () => {
    relicServer.stop(true);
    githubServer.stop(true);
    await rm(root, { recursive: true, force: true });
  });

  async function runCli(
    args: string[],
    options: { env?: Record<string, string>; stdin?: string } = {},
  ) {
    const proc = Bun.spawn(["bun", CLI_ENTRY, ...args], {
      cwd: root,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        NO_COLOR: "1",
        RELIC_TELEMETRY: "false",
        RELIC_CONVEX_SITE_URL: relicServer.url.origin,
        RELIC_SERVICE_TOKEN: token,
        GITHUB_TOKEN: "ghp_test_token",
        GITHUB_API_URL: githubServer.url.origin,
        ...options.env,
      },
      stdin: options.stdin !== undefined ? "pipe" : "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    if (options.stdin !== undefined) {
      const stdin = proc.stdin;
      if (!stdin) throw new Error("stdin pipe unavailable");
      stdin.write(options.stdin);
      await stdin.end();
    }
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  test("scans piped text and reports only key names, lines, and rotate hints", async () => {
    const result = await runCli(["scan", "logs", "-", "-e", "production", "--json"], {
      stdin: `build started\nstripe=${STRIPE}\ndb=${DB}\n`,
    });

    expect(result.exitCode).toBe(1);
    const report = JSON.parse(result.stdout);
    expect(report.source).toBe("stdin");
    expect(report.findings).toEqual([
      { line: 2, secrets: [{ key: "STRIPE_SECRET_KEY", environment: "production" }] },
      { line: 3, secrets: [{ key: "DATABASE_URL", environment: "production" }] },
    ]);
    expect(report.rotateNow.map((item: { key: string }) => item.key)).toEqual([
      "STRIPE_SECRET_KEY",
      "DATABASE_URL",
    ]);
    expect(report.rotateNow[0].hint).toContain("relic rotation");

    const output = result.stdout + result.stderr;
    expect(output).not.toContain(STRIPE);
    expect(output).not.toContain(DB);
    expect(exportBodies.at(-1)?.environmentName).toBe("production");
  });

  test("uses RELIC_ENVIRONMENT when -e is omitted", async () => {
    const result = await runCli(["scan", "logs", "-", "--json"], {
      env: { RELIC_ENVIRONMENT: "staging" },
      stdin: `${STRIPE}\n`,
    });

    expect(result.exitCode).toBe(1);
    expect(exportBodies.at(-1)?.environmentName).toBe("staging");
    expect(result.stdout + result.stderr).not.toContain(STRIPE);
  });

  test("returns clean for logs without secret values", async () => {
    const result = await runCli(["scan", "logs", "-", "-e", "production"], {
      stdin: "nothing to see here\n",
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No leaks found");
  });

  test("scans GitHub commits and Actions logs without sending values", async () => {
    githubRequests = [];
    const result = await runCli([
      "scan",
      "github",
      "--repo",
      "acme/app",
      "--commits",
      "1",
      "--runs",
      "1",
      "-e",
      "production",
      "--json",
    ]);

    expect(result.exitCode).toBe(1);
    const report = JSON.parse(result.stdout);
    expect(report.findings).toEqual([
      {
        type: "commit",
        sha: "abc1234",
        file: "src/config.ts",
        line: 2,
        secrets: [{ key: "STRIPE_SECRET_KEY", environment: "production" }],
      },
      {
        type: "log",
        runId: 9,
        runName: "CI",
        entry: "build/1_Test.txt",
        line: 2,
        secrets: [{ key: "DATABASE_URL", environment: "production" }],
      },
    ]);
    expect(report.rotateNow[0].hint).toContain("relic rotation");

    const output = result.stdout + result.stderr;
    expect(output).not.toContain(STRIPE);
    expect(output).not.toContain(DB);
    expect(JSON.stringify(githubRequests)).not.toContain(STRIPE);
    expect(JSON.stringify(githubRequests)).not.toContain(DB);
    expect(
      githubRequests.every((request) => request.authorization === "Bearer ghp_test_token"),
    ).toBe(true);
  });
});
