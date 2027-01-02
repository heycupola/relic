import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectKey, createServiceAccountKeys, encryptBoundSecret } from "@repo/crypto";

interface ExportBody {
  environmentName?: string;
  folderName?: string;
  keys?: string[];
  consumer?: { kind: string };
}

describe("secret references in the shared decryption path", () => {
  const token = `fixture-${crypto.randomUUID()}`;
  let server: ReturnType<typeof Bun.serve>;
  let projectKey: CryptoKey;
  let encryptedProjectKey: string;
  let serviceAccountKeys: Awaited<ReturnType<typeof createServiceAccountKeys>>;
  let locations: Map<string, Map<string, string>>;
  let requests: ExportBody[];
  let knownEnvironments: Set<string>;
  let knownFolders: Set<string>;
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
            encryptedValue: await encryptBoundSecret(projectKey, value, {
              key,
              environmentId: `env_${environmentName}`,
              folderId: folderName,
            }),
          })),
        );

        return Response.json({
          ...serviceAccountKeys,
          environmentId: `env_${environmentName}`,
          folderId: folderName ?? null,
          encryptedProjectKey,
          secrets,
          count: secrets.length,
        });
      },
    });
    homeDir = await mkdtemp(join(tmpdir(), "relic-run-references-home-"));
  });

  afterAll(async () => {
    server.stop(true);
    await rm(homeDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    requests = [];
    locations = new Map([
      [
        "production",
        new Map([
          ["DATABASE_URL", "${{ shared.DATABASE_URL }}"],
          ["API_URL", "postgres://${{ shared.USER }}:${{ shared.PASS }}@db"],
          ["LITERAL", "\\${{ shared.DATABASE_URL }}"],
          ["BILLING_KEY", "${{ production.api/STRIPE_KEY }}"],
        ]),
      ],
      [
        "production/api",
        new Map([
          ["STRIPE_KEY", "sk_live_123"],
          ["OTHER", "api-only"],
        ]),
      ],
      [
        "shared",
        new Map([
          ["DATABASE_URL", "postgres://shared-db"],
          ["USER", "app"],
          ["PASS", "pw"],
          ["UNUSED", "never-print-me"],
        ]),
      ],
    ]);
    knownEnvironments = new Set(["production", "shared"]);
    knownFolders = new Set(["production/api"]);
  });

  afterEach(() => {
    locations.clear();
  });

  async function loadInChild(environment = "production") {
    const runModule = JSON.stringify(join(import.meta.dir, "run.ts"));
    const script = `
      const { loadSecrets } = await import(${runModule});
      const spinner = {
        start() { return spinner; },
        stop() {},
        succeed() {},
        fail() {},
        set text(_value) {},
      };
      try {
        const result = await loadSecrets(spinner, { environment: ${JSON.stringify(environment)} }, "service_token");
        console.log("RESULT:" + JSON.stringify({ ok: true, result }));
      } catch (err) {
        console.log("RESULT:" + JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    `;
    const proc = Bun.spawn([process.execPath, "--no-install", "--no-env-file", "-e", script], {
      cwd: import.meta.dir,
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
    const line = stdout.split("\n").find((candidate) => candidate.startsWith("RESULT:"));
    if (!line) {
      throw new Error(`child produced no result (exit ${exitCode}): ${stdout}${stderr}`);
    }
    return {
      ...(JSON.parse(line.slice("RESULT:".length)) as {
        ok: boolean;
        result?: { secrets: Record<string, string>; count: number };
        error?: string;
      }),
      output: stdout + stderr,
    };
  }

  test("resolves references, interpolation, folders and escapes without sending values", async () => {
    const child = await loadInChild();

    expect(child.ok).toBe(true);
    expect(child.result).toEqual({
      secrets: {
        DATABASE_URL: "postgres://shared-db",
        API_URL: "postgres://app:pw@db",
        LITERAL: "${{ shared.DATABASE_URL }}",
        BILLING_KEY: "sk_live_123",
      },
      count: 4,
    });

    const consumer = expect.objectContaining({ kind: "repository" });
    expect(requests[0]).toEqual({ environmentName: "production", consumer });
    expect(requests).toContainEqual({
      environmentName: "production",
      folderName: "api",
      keys: ["STRIPE_KEY"],
      consumer,
    });
    const bodies = JSON.stringify(requests);
    expect(bodies).not.toContain("postgres://shared-db");
    expect(bodies).not.toContain("sk_live_123");
    expect(bodies).not.toContain("never-print-me");
  });

  test("reports a missing target without printing values", async () => {
    locations.set(
      "production",
      new Map([
        ["API_URL", "${{ shared.MISSING }}"],
        ["OTHER", "never-print-me"],
      ]),
    );

    const child = await loadInChild();

    expect(child.ok).toBe(false);
    expect(child.error).toBe(
      'Secret "API_URL" in production references shared.MISSING, which was not found.',
    );
    expect(child.output).not.toContain("never-print-me");
  });

  test("reports a missing folder without printing values", async () => {
    locations.set(
      "production",
      new Map([
        ["API_URL", "${{ production.missing/KEY }}"],
        ["OTHER", "never-print-me"],
      ]),
    );

    const child = await loadInChild();

    expect(child.ok).toBe(false);
    expect(child.error).toBe(
      'Secret "API_URL" in production references production.missing/KEY, which was not found.',
    );
    expect(child.output).not.toContain("never-print-me");
  });

  test("reports cycles across environments and folders without printing values", async () => {
    locations.set(
      "production",
      new Map([
        ["A", "${{ shared.B }}"],
        ["UNRELATED", "never-print-me"],
      ]),
    );
    locations.set(
      "shared",
      new Map([
        ["B", "${{ production.api/C }}"],
        ["UNUSED", "x"],
      ]),
    );
    locations.set("production/api", new Map([["C", "${{ production.A }}"]]));

    const child = await loadInChild();

    expect(child.ok).toBe(false);
    expect(child.error).toBe(
      "Circular secret reference: production.A -> shared.B -> production.api/C -> production.A.",
    );
    expect(child.output).not.toContain("never-print-me");
  });
});
