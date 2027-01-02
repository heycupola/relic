import { describe, expect, mock, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProfileSecrets } from "../lib/delivery";
import type { ResolvedProfile } from "../lib/profiles";
import { readDeliveries, RECEIPTS_FILE } from "../lib/push/receipts";
import type { RunOptions, SecretFetchOptions } from "./run";

const PROFILE: ResolvedProfile = {
  name: "worker",
  environment: "development",
  bindings: [
    { key: "URL", folder: "database", as: "POSTGRES_URL" },
    { key: "STRIPE_SECRET_KEY", as: "STRIPE_KEY" },
    { key: "USER", folder: "database", as: "PGUSER" },
  ],
};

const SOURCES: Record<string, Record<string, string>> = {
  "": { STRIPE_SECRET_KEY: "sk_test_root", UNRELATED_ROOT: "root-only" },
  database: { URL: "postgres://db", USER: "app", PASSWORD: "folder-only" },
};

function fakeLoader(sources = SOURCES) {
  return mock(async (options: RunOptions, selection?: SecretFetchOptions) => {
    const secrets = sources[options.folder ?? ""] ?? {};
    if (Object.keys(secrets).length === 0 && !selection?.allowEmpty)
      throw new Error("No secrets found");
    return { secrets: { ...secrets }, count: Object.keys(secrets).length };
  });
}

describe("loadProfileSecrets", () => {
  test("reads each source folder once in the profile environment and returns only outputs", async () => {
    const load = fakeLoader();

    const result = await loadProfileSecrets(PROFILE, load, "proj_1");

    expect(result).toEqual({
      secrets: { POSTGRES_URL: "postgres://db", STRIPE_KEY: "sk_test_root", PGUSER: "app" },
      count: 3,
    });
    expect(load.mock.calls.map(([options]) => options)).toEqual([
      { environment: "development", folder: "database", project: "proj_1" },
      { environment: "development", folder: undefined, project: "proj_1" },
    ]);
    expect(load.mock.calls.map(([, selection]) => [...selection!.keys!])).toEqual([
      ["URL", "USER"],
      ["STRIPE_SECRET_KEY"],
    ]);
    for (const [options] of load.mock.calls) expect(options.scope).toBeUndefined();
  });

  test("passes a pinned protected-environment grant to every source read", async () => {
    const load = fakeLoader();

    await loadProfileSecrets(PROFILE, load, "proj_1", "req_protected");

    expect(load.mock.calls.map(([options]) => options.grant)).toEqual([
      "req_protected",
      "req_protected",
    ]);
  });

  test("fails the whole projection when a source is absent, naming only its location", async () => {
    const load = fakeLoader({ ...SOURCES, database: { URL: "postgres://db" } });

    const error = await loadProfileSecrets(PROFILE, load).catch((err: unknown) => err);

    expect((error as Error).message).toContain("database/USER");
    expect((error as Error).message).not.toContain("postgres://db");
  });

  test("treats an empty source as missing keys instead of falling back", async () => {
    const load = fakeLoader({ ...SOURCES, "": {} });

    const error = await loadProfileSecrets(PROFILE, load).catch((err: unknown) => err);

    expect((error as Error).message).toContain("STRIPE_SECRET_KEY");
  });

  test("propagates other source errors unchanged", async () => {
    const load = mock(async () => {
      throw new Error("OIDC token rejected");
    });

    await expect(loadProfileSecrets(PROFILE, load)).rejects.toThrow("OIDC token rejected");
  });
});

// The command exits the process. Keep its fake session, transport and module mocks in a child.
test.skipIf(process.platform === "win32")(
  "push records for the verified login and refuses a changed session",
  () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "relic-push-cmd-")));
    const workspace = join(home, "workspace");
    const file = join(home, RECEIPTS_FILE);
    const path = (name: string) => JSON.stringify(Bun.resolveSync(name, import.meta.dir));
    try {
      mkdirSync(workspace);
      writeFileSync(join(workspace, "relic.toml"), 'project_id = "project_fixture"');
      const script = `
      import { mock } from "bun:test";
      let sessionToken = "synthetic-session";
      mock.module(${path("@repo/auth")}, () => ({
        AuthenticationError: Error,
        AuthNetworkError: class extends Error {},
        getConfigDir: () => process.env.HOME,
        validateSession: async () => ({ isValid: true, isExpired: false, session: { sessionToken } }),
        PasswordPromptCancelledError: class extends Error {},
        canUnlock: async () => true,
        getPasswordFromStorage: async () => null,
        unlockPrivateKey: null,
        wasPasswordTyped: () => false,
        getUserKeyCacheDb: async () => ({}),
      }));
      mock.module(${path("../lib/api")}, () => ({
        getApi: () => ({ getCurrentUser: async () => ({ id: "alice", email: "private@example.com" }) }),
      }));
      mock.module(${path("./run")}, () => ({
        isCiEnvironment: () => false,
        prepareSecrets: async (project) => {
          if (project !== "project_fixture") throw new Error("Wrong project");
          return { secrets: { API_KEY: "synthetic-value" }, count: 1 };
        },
        prepareSecretsWithApiKey: null, prepareSecretsWithServiceToken: null,
      }));
      globalThis.fetch = async (_url, { method }) => {
        if (method === "GET") return Response.json({ envs: [] });
        if (method !== "POST") throw new Error("Unexpected adapter request");
        if (process.env.SWITCH) sessionToken = "synthetic-other-session";
        return Response.json({});
      };
      const { default: push } = await import(${path("./push")});
      await push({ environment: "staging", target: "vercel", vercelProject: "web", yes: true, recordReceipt: true });
    `;
      for (const change of ["yes", ""]) {
        const child = Bun.spawnSync(
          [process.execPath, "--no-install", "--no-env-file", "-e", script],
          {
            cwd: workspace,
            env: {
              HOME: home,
              SWITCH: change,
              RELIC_TELEMETRY: "false",
              VERCEL_TOKEN: "synthetic-platform",
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        expect(child.exitCode, child.stderr.toString()).toBe(0);
        expect(existsSync(file)).toBe(!change);
        expect(existsSync(join(workspace, RECEIPTS_FILE))).toBe(false);
      }
      const rows = readDeliveries(
        home,
        { userId: "alice", projectId: "project_fixture" },
        { key: "API_KEY" },
      );
      expect(rows).toMatchObject([{ target: "vercel", output: "API_KEY", status: "upsert" }]);
      expect(readFileSync(file).toString()).not.toMatch(/synthetic-|private@example\.com/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
