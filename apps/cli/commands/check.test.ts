import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI_ENTRY = join(import.meta.dir, "../index.ts");

interface RecordedRequest {
  path: string;
  authorization: string | null;
  oidc?: string | null;
  body: Record<string, unknown>;
}

let server: ReturnType<typeof Bun.serve>;
let requests: RecordedRequest[] = [];
let namesByEnvironment: Record<string, string[]> = {};

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as Record<string, unknown>;
      const path = new URL(request.url).pathname;
      const recorded: RecordedRequest = {
        path,
        authorization: request.headers.get("Authorization"),
        body,
      };
      if (request.headers.has("X-Oidc-Token")) recorded.oidc = request.headers.get("X-Oidc-Token");
      requests.push(recorded);

      const location = body.folderName
        ? `${body.environmentName}/${body.folderName}`
        : String(body.environmentName);
      const names = namesByEnvironment[location];
      if (!names) {
        return Response.json({ error: "Environment not found" }, { status: 404 });
      }
      return Response.json({
        secrets: names.map((key) => ({ key, scope: "shared", valueType: "string" })),
        count: names.length,
        environmentId: "env_1",
        folderId: null,
      });
    },
  });
});

afterAll(() => {
  server.stop(true);
});

describe("relic check", () => {
  let projectDir: string;
  let homeDir: string;

  beforeEach(async () => {
    requests = [];
    namesByEnvironment = {
      production: ["DATABASE_URL", "LEGACY_TOKEN"],
      staging: ["DATABASE_URL", "STRIPE_KEY"],
    };

    projectDir = await mkdtemp(join(tmpdir(), "relic-check-project-"));
    homeDir = await mkdtemp(join(tmpdir(), "relic-check-home-"));
    await writeFile(join(projectDir, "relic.toml"), 'project_id = "proj_123"\n');
    await writeFile(
      join(projectDir, ".env.example"),
      "DATABASE_URL=postgres://placeholder-value\nSTRIPE_KEY=sk_placeholder\n",
    );
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  });

  async function runCheck(args: string[], env: Record<string, string> = {}) {
    const proc = Bun.spawn(["bun", CLI_ENTRY, "check", ...args], {
      cwd: projectDir,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: homeDir,
        NO_COLOR: "1",
        RELIC_TELEMETRY: "false",
        RELIC_CONVEX_SITE_URL: server.url.origin,
        ...env,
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

  const serviceToken = { RELIC_SERVICE_TOKEN: "rsk_test_token" };

  test("fails when a required key is missing, using one names-only request", async () => {
    const result = await runCheck(["-e", "production", "--json"], serviceToken);

    expect(result.exitCode).toBe(1);
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBe(false);
    expect(report.required.missing).toEqual([{ key: "STRIPE_KEY", locations: [".env.example"] }]);
    expect(report.required.unused).toEqual(["LEGACY_TOKEN"]);

    expect(requests).toEqual([
      {
        path: "/api/sa/secrets/names",
        authorization: "Bearer rsk_test_token",
        body: { environmentName: "production" },
      },
    ]);
  });

  test("passes when every required key exists", async () => {
    const result = await runCheck(["-e", "staging"], serviceToken);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("2/2 required keys present");
  });

  test("never prints values from the template files", async () => {
    const result = await runCheck(["-e", "production"], serviceToken);

    const output = result.stdout + result.stderr;
    expect(output).toContain("STRIPE_KEY");
    expect(output).not.toContain("placeholder");
  });

  test("--strict fails on unused keys", async () => {
    namesByEnvironment.staging = ["DATABASE_URL", "STRIPE_KEY", "EXTRA"];

    expect((await runCheck(["-e", "staging"], serviceToken)).exitCode).toBe(0);
    expect((await runCheck(["-e", "staging", "--strict"], serviceToken)).exitCode).toBe(1);
  });

  test("forwards folder and scope filters", async () => {
    await runCheck(["-e", "staging", "-f", "api", "-s", "SERVER"], serviceToken);

    expect(requests[0]?.body).toEqual({
      environmentName: "staging",
      folderName: "api",
      scope: "server",
    });
  });

  test("--compare works without required-key sources", async () => {
    await rm(join(projectDir, ".env.example"));

    const result = await runCheck(
      ["-e", "staging", "--compare", "production", "--json"],
      serviceToken,
    );

    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.required).toBeNull();
    expect(report.compare).toEqual({
      base: "staging",
      other: "production",
      onlyInBase: ["STRIPE_KEY"],
      onlyInOther: ["LEGACY_TOKEN"],
    });
    expect(requests.map((r) => r.body.environmentName).sort()).toEqual(["production", "staging"]);

    const strict = await runCheck(["-e", "staging", "--compare", "production", "--strict"], {
      ...serviceToken,
    });
    expect(strict.exitCode).toBe(1);
  });

  test("errors without any required-key source or --compare", async () => {
    await rm(join(projectDir, ".env.example"));

    const result = await runCheck(["-e", "production", "--json"], serviceToken);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout).error).toContain("No required keys found");
    expect(requests).toEqual([]);
  });

  test("uses the API key route with the project from relic.toml and its ignore list", async () => {
    await writeFile(
      join(projectDir, "relic.toml"),
      'project_id = "proj_123"\n\n[check]\nignore = ["STRIPE_*"]\n',
    );

    const result = await runCheck(["-e", "production", "--json"], {
      RELIC_API_KEY: "relic_sk_test",
    });

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).ignored).toEqual(["STRIPE_KEY"]);
    expect(requests).toEqual([
      {
        path: "/api/secrets/names",
        authorization: "Bearer relic_sk_test",
        body: { projectId: "proj_123", environmentName: "production" },
      },
    ]);
  });

  test("merges --ignore flags with the config", async () => {
    const result = await runCheck(
      ["-e", "production", "--ignore", "STRIPE_KEY,OTHER", "--ignore", "LEGACY_TOKEN", "--strict"],
      serviceToken,
    );

    expect(result.exitCode).toBe(0);
  });

  test("reports API errors as JSON", async () => {
    const result = await runCheck(["-e", "preview", "--json"], serviceToken);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({ ok: false, error: "Environment not found" });
  });

  describe("--profile", () => {
    const PROFILE_CONFIG = [
      'project_id = "proj_123"',
      "",
      "[profiles.worker.keys]",
      'DATABASE_URL = "database/URL"',
      'STRIPE_KEY = "STRIPE_SECRET_KEY"',
      "",
      "[profiles.pinned]",
      'environment = "production"',
      "",
      "[profiles.pinned.keys]",
      'DATABASE_URL = "database/URL"',
      "",
    ].join("\n");

    beforeEach(async () => {
      await writeFile(join(projectDir, "relic.toml"), PROFILE_CONFIG);
      namesByEnvironment = {
        production: ["STRIPE_SECRET_KEY", "LEGACY_TOKEN"],
        "production/database": ["URL", "PASSWORD"],
        staging: ["STRIPE_SECRET_KEY"],
        "staging/database": ["PASSWORD"],
      };
    });

    function runProfileCheck(
      options: {
        environment: string;
        profile: string;
        compare?: string;
        folder?: string;
        json?: boolean;
      },
      env: Record<string, string> = serviceToken,
    ) {
      const args = ["-e", options.environment, "--profile", options.profile];
      if (options.json) args.push("--json");
      if (options.compare) args.push("--compare", options.compare);
      if (options.folder) args.push("--folder", options.folder);
      return runCheck(args, env);
    }

    test("checks output names with one names-only request per source folder", async () => {
      const result = await runProfileCheck(
        { environment: "production", profile: "worker", json: true },
        { ...serviceToken, RELIC_OIDC_TOKEN: "oidc_test" },
      );

      expect(result.exitCode).toBe(0);
      const report = JSON.parse(result.stdout);
      expect(report.profile).toBe("worker");
      expect(report.folder).toBeNull();
      expect(report.required).toEqual({ total: 2, present: 2, missing: [], unused: [] });
      expect(requests).toEqual([
        {
          path: "/api/sa/secrets/names",
          authorization: "Bearer rsk_test_token",
          oidc: "oidc_test",
          body: { environmentName: "production", folderName: "database" },
        },
        {
          path: "/api/sa/secrets/names",
          authorization: "Bearer rsk_test_token",
          oidc: "oidc_test",
          body: { environmentName: "production" },
        },
      ]);
      expect(requests.every((r) => !r.path.includes("export"))).toBe(true);
    });

    test("reports required keys by output name, not by source name", async () => {
      await writeFile(join(projectDir, ".env.example"), "DATABASE_URL=\nURL=\n");

      const result = await runProfileCheck({
        environment: "production",
        profile: "worker",
        json: true,
      });

      expect(result.exitCode).toBe(1);
      const report = JSON.parse(result.stdout);
      expect(report.required.missing.map((m: { key: string }) => m.key)).toEqual(["URL"]);
      expect(report.required.unused).toEqual(["STRIPE_KEY"]);
    });

    test("fails when a source is missing instead of falling back", async () => {
      const result = await runProfileCheck({
        environment: "staging",
        profile: "worker",
        json: true,
      });

      expect(result.exitCode).toBe(1);
      const output = JSON.parse(result.stdout);
      expect(output.ok).toBe(false);
      expect(output.error).toContain("database/URL");
    });

    test("compares the same projection across environments", async () => {
      namesByEnvironment["staging/database"] = ["URL"];
      namesByEnvironment.staging = [];
      await writeFile(join(projectDir, ".env.example"), "DATABASE_URL=\n");

      const result = await runProfileCheck({
        environment: "staging",
        profile: "worker",
        compare: "production",
        json: true,
      });

      expect(JSON.parse(result.stdout).error).toContain("STRIPE_SECRET_KEY");

      namesByEnvironment.staging = ["STRIPE_SECRET_KEY"];
      const ok = await runProfileCheck({
        environment: "staging",
        profile: "worker",
        compare: "production",
        json: true,
      });
      expect(ok.exitCode).toBe(0);
      expect(JSON.parse(ok.stdout).compare).toEqual({
        base: "staging",
        other: "production",
        onlyInBase: [],
        onlyInOther: [],
      });
    });

    test("rejects --compare against a pinned profile before any request", async () => {
      const result = await runProfileCheck({
        environment: "production",
        profile: "pinned",
        compare: "staging",
        json: true,
      });

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout).error).toContain("--compare staging");
      expect(JSON.parse(result.stdout).error).toContain("pinned");
      expect(requests).toEqual([]);
    });

    test("rejects -e that conflicts with the pin", async () => {
      const result = await runProfileCheck({
        environment: "staging",
        profile: "pinned",
        json: true,
      });

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout).error).toContain("pinned");
      expect(requests).toEqual([]);
    });

    test("rejects --folder with a profile", async () => {
      const result = await runProfileCheck({
        environment: "production",
        profile: "worker",
        folder: "database",
        json: true,
      });

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout).error).toContain("--folder");
      expect(requests).toEqual([]);
    });

    test("labels the text report with the profile and never prints values", async () => {
      const result = await runProfileCheck({ environment: "production", profile: "worker" });

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Profile worker");
      expect(result.stdout).not.toContain("placeholder");
    });
  });

  test("rejects comparing an environment with itself", async () => {
    const result = await runCheck(["-e", "staging", "--compare", "Staging"], serviceToken);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--compare must name a different environment");
    expect(requests).toEqual([]);
  });
});
