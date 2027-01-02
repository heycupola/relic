import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectKey, createServiceAccountKeys, encryptSecret } from "@repo/crypto";
import { getPlatformLibrary } from "../ffi/helper";

const cli = join(import.meta.dir, "../index.ts");
const runnerAvailable = await getPlatformLibrary().then(
  () => true,
  () => false,
);

describe("profile CLI delivery", () => {
  const token = `fixture-${crypto.randomUUID()}`;
  let root: string;
  let server: ReturnType<typeof Bun.serve>;
  const requests: unknown[] = [];

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "relic-launch-"));
    await writeFile(
      join(root, "relic.toml"),
      `
project_id = "fixture"
[profiles.api]
environment = "development"
[profiles.api.keys]
DATABASE_URL = "database/URL"
APP_TOKEN = "TOKEN"
`,
    );
    const keys = await createServiceAccountKeys(token);
    const { projectKey, encryptedProjectKey } = await createProjectKey(keys.publicKey);
    const fixtures = new Map([
      ["URL", await encryptSecret(projectKey, "fixture-db")],
      ["TOKEN", await encryptSecret(projectKey, "fixture-token")],
    ]);
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        if (
          new URL(req.url).pathname !== "/api/sa/secrets/export" ||
          req.headers.get("authorization") !== `Bearer ${token}`
        ) {
          return new Response(null, { status: 404 });
        }
        const body = (await req.json()) as { folderName?: string };
        requests.push(body);
        const key = body.folderName === "database" ? "URL" : "TOKEN";
        return Response.json({
          ...keys,
          environmentId: "env",
          folderId: body.folderName ?? null,
          encryptedProjectKey,
          // Even a server returning a wider set must not cause unrelated values to be decrypted.
          secrets: [
            { key, encryptedValue: fixtures.get(key) },
            { key: "UNSELECTED", encryptedValue: "not-encrypted" },
          ],
          count: 2,
        });
      },
    });
  });

  afterAll(async () => {
    server.stop(true);
    await rm(root, { recursive: true, force: true });
  });

  async function launch(...flags: string[]) {
    requests.length = 0;
    const assertion = `
      const env = process.env;
      const correct = env.DATABASE_URL === "fixture-db" && env.APP_TOKEN === "fixture-token"
        && !env.URL && !env.TOKEN && !env.UNSELECTED && !env.RELIC_SERVICE_TOKEN;
      process.exit(correct ? 23 : 51);
    `;
    const proc = Bun.spawn(
      [
        process.execPath,
        cli,
        "run",
        "--profile",
        "api",
        ...flags,
        "--",
        process.execPath,
        "-e",
        assertion,
      ],
      {
        cwd: root,
        env: {
          HOME: root,
          PATH: process.env.PATH ?? "",
          DEV: "true",
          NO_COLOR: "1",
          RELIC_TELEMETRY: "false",
          RELIC_CONVEX_SITE_URL: server.url.origin,
          RELIC_SERVICE_TOKEN: token,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(out + err).not.toContain(token);
    expect(out + err).not.toContain("fixture-token");
    expect(out + err).not.toContain("fixture-db");
    return { code, err };
  }

  test("pin conflicts and personal machine runs fail before a request", async () => {
    expect((await launch("-e", "production")).err).toContain("pinned");
    expect(requests).toHaveLength(0);
    expect((await launch("--personal")).err).toContain("--personal");
    expect(requests).toHaveLength(0);
  });

  // The native library isn't built by the TypeScript-only CI job.
  test.skipIf(!runnerAvailable)(
    "passes only both aliases to the real child and preserves its status",
    async () => {
      expect((await launch()).code).toBe(23);
      const consumer = { kind: "repository" };
      expect(requests).toEqual([
        { environmentName: "development", folderName: "database", keys: ["URL"], consumer },
        { environmentName: "development", keys: ["TOKEN"], consumer },
      ]);
    },
  );
});
