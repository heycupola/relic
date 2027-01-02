import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectKey, createServiceAccountKeys, encryptSecret } from "@repo/crypto";

const CLI_ENTRY = join(import.meta.dir, "../index.ts");

interface ExportBody {
  environmentName?: string;
  folderName?: string;
  keys?: string[];
  consumer?: { kind: string };
}

describe("relic check --resolve-references", () => {
  const token = `fixture-${crypto.randomUUID()}`;
  let server: ReturnType<typeof Bun.serve>;
  let projectKey: CryptoKey;
  let encryptedProjectKey: string;
  let serviceAccountKeys: Awaited<ReturnType<typeof createServiceAccountKeys>>;
  let locations: Map<string, Map<string, string>>;
  let knownEnvironments: Set<string>;
  let knownFolders: Set<string>;
  let requests: ExportBody[];
  let projectDir: string;
  let homeDir: string;

  beforeAll(async () => {
    serviceAccountKeys = await createServiceAccountKeys(token);
    const project = await createProjectKey(serviceAccountKeys.publicKey);
    projectKey = project.projectKey;
    encryptedProjectKey = project.encryptedProjectKey;

    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (
          new URL(request.url).pathname !== "/api/sa/secrets/export" ||
          request.headers.get("authorization") !== `Bearer ${token}`
        ) {
          return new Response(null, { status: 404 });
        }

        const body = (await request.json()) as ExportBody;
        requests.push(body);
        const environmentName = body.environmentName ?? "";
        const folderName = body.folderName;

        if (!knownEnvironments.has(environmentName)) {
          return Response.json({ error: "Environment not found" }, { status: 404 });
        }
        if (folderName !== undefined && !knownFolders.has(`${environmentName}/${folderName}`)) {
          return Response.json({ error: "Folder not found" }, { status: 404 });
        }

        const location = folderName ? `${environmentName}/${folderName}` : environmentName;
        const values = locations.get(location) ?? new Map<string, string>();
        const keys = body.keys;
        const selected = [...values.entries()].filter(
          ([key]) => keys === undefined || keys.includes(key),
        );
        const secrets = await Promise.all(
          selected.map(async ([key, value]) => ({
            key,
            encryptedValue: await encryptSecret(projectKey, value),
          })),
        );

        return Response.json({
          ...serviceAccountKeys,
          environmentId: "env_1",
          folderId: folderName ?? null,
          encryptedProjectKey,
          secrets,
          count: secrets.length,
        });
      },
    });
  });

  afterAll(() => {
    server.stop(true);
  });

  beforeEach(async () => {
    requests = [];
    knownEnvironments = new Set(["production", "shared"]);
    knownFolders = new Set(["production/api"]);
    locations = new Map([
      [
        "production",
        new Map([
          ["DATABASE_URL", "${{ shared.DATABASE_URL }}"],
          ["STRIPE_KEY", "${{ production.api/STRIPE_KEY }}"],
        ]),
      ],
      ["production/api", new Map([["STRIPE_KEY", "sk_live_123"]])],
      [
        "shared",
        new Map([
          ["DATABASE_URL", "postgres://shared-db"],
          ["UNUSED", "never-print-me"],
        ]),
      ],
    ]);

    projectDir = await mkdtemp(join(tmpdir(), "relic-check-references-"));
    homeDir = await mkdtemp(join(tmpdir(), "relic-check-references-home-"));
    await writeFile(join(projectDir, "relic.toml"), 'project_id = "proj_123"\n');
    await writeFile(
      join(projectDir, ".env.example"),
      "DATABASE_URL=postgres://placeholder\nSTRIPE_KEY=sk_placeholder\n",
    );
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  });

  async function runCheck(args: string[]) {
    const proc = Bun.spawn(["bun", CLI_ENTRY, "check", ...args], {
      cwd: projectDir,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: homeDir,
        NO_COLOR: "1",
        RELIC_TELEMETRY: "false",
        RELIC_CONVEX_SITE_URL: server.url.origin,
        RELIC_SERVICE_TOKEN: token,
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

  test("resolves references and folder targets without printing values", async () => {
    const result = await runCheck(["-e", "production", "--resolve-references", "--json"]);

    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBe(true);
    expect(report.required.missing).toEqual([]);
    expect(result.stdout + result.stderr).not.toContain("postgres://shared-db");
    expect(result.stdout + result.stderr).not.toContain("sk_live_123");
    expect(result.stdout + result.stderr).not.toContain("never-print-me");
    expect(requests).toContainEqual({
      environmentName: "production",
      folderName: "api",
      keys: ["STRIPE_KEY"],
      consumer: { kind: "inspect" },
    });
  });

  test("fails on a missing reference target with a clear error", async () => {
    locations.set(
      "production",
      new Map([
        ["DATABASE_URL", "${{ shared.MISSING }}"],
        ["STRIPE_KEY", "never-print-me"],
      ]),
    );

    const result = await runCheck(["-e", "production", "--resolve-references", "--json"]);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      ok: false,
      error: 'Secret "DATABASE_URL" in production references shared.MISSING, which was not found.',
    });
    expect(result.stdout + result.stderr).not.toContain("never-print-me");
  });

  test("resolves references through profile outputs", async () => {
    await writeFile(
      join(projectDir, "relic.toml"),
      [
        'project_id = "proj_123"',
        "",
        "[profiles.api]",
        'environment = "production"',
        "",
        "[profiles.api.keys]",
        'DATABASE_URL = "database/URL"',
        'STRIPE_KEY = "STRIPE_KEY"',
        "",
      ].join("\n"),
    );
    locations.set(
      "production",
      new Map([
        ["STRIPE_KEY", "sk_live_123"],
        ["UNUSED", "never-print-me"],
      ]),
    );
    locations.set(
      "production/database",
      new Map([
        ["URL", "${{ shared.DATABASE_URL }}"],
        ["PASSWORD", "never-print-me"],
      ]),
    );
    knownFolders.add("production/database");

    const result = await runCheck([
      "-e",
      "production",
      "--profile",
      "api",
      "--resolve-references",
      "--json",
    ]);

    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.profile).toBe("api");
    expect(report.required.missing).toEqual([]);
    expect(result.stdout + result.stderr).not.toContain("postgres://shared-db");
    expect(result.stdout + result.stderr).not.toContain("sk_live_123");
    expect(result.stdout + result.stderr).not.toContain("never-print-me");
    expect(requests).toContainEqual({
      environmentName: "production",
      folderName: "database",
      keys: ["URL"],
      consumer: { kind: "inspect" },
    });
    expect(requests).toContainEqual({
      environmentName: "shared",
      keys: ["DATABASE_URL"],
      consumer: { kind: "inspect" },
    });
  });

  test("fails on a circular reference with a clear error", async () => {
    locations.set(
      "production",
      new Map([
        ["DATABASE_URL", "${{ shared.B }}"],
        ["STRIPE_KEY", "never-print-me"],
      ]),
    );
    locations.set(
      "shared",
      new Map([
        ["B", "${{ production.DATABASE_URL }}"],
        ["UNUSED", "never-print-me"],
      ]),
    );

    const result = await runCheck(["-e", "production", "--resolve-references", "--json"]);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      ok: false,
      error:
        "Circular secret reference: production.DATABASE_URL -> shared.B -> production.DATABASE_URL.",
    });
    expect(result.stdout + result.stderr).not.toContain("never-print-me");
  });
});
