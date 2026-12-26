import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConvexError } from "convex/values";
import { NetworkError, type Project } from "../lib/api";
import { plain } from "../lib/ui.capture";
import { limits, type LimitsCommandDeps } from "./limits";

let stdout: string[] = [];
let stderr: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
  stdout = [];
  stderr = [];
  spies.push(
    spyOn(console, "log").mockImplementation((line: unknown) => {
      stdout.push(String(line));
    }),
    spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      stderr.push(String(chunk));
      return true;
    }),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

type LimitsApi = ReturnType<LimitsCommandDeps["api"]>;

function makeDeps(api: Partial<LimitsApi> = {}, overrides: Partial<LimitsCommandDeps> = {}) {
  const exits: number[] = [];
  const shareCalls: string[] = [];
  const deps: LimitsCommandDeps = {
    api: () => ({
      getProjectLimits: async () => ({ totalProjectsCount: 3, freeLimit: 5 }),
      getProject: async (id) => ({ id, organizationId: null }) as Project,
      getShareLimits: async (projectId) => {
        shareCalls.push(projectId);
        return {
          hasPro: true,
          totalSharesCount: 1,
          freeShareLimit: 2,
          serviceAccounts: { used: 4, limit: 5 },
        };
      },
      // The server sends 0 days outside the grace period.
      getBillingOverview: async () => ({ inGracePeriod: false, gracePeriodDaysRemaining: 0 }),
      ...api,
    }),
    hasActiveSession: async () => true,
    resolveProjectId: async (project) => project ?? null,
    env: {},
    exit: async (code) => {
      exits.push(code);
      return undefined as never;
    },
    ...overrides,
  };
  return { deps, exits, shareCalls };
}

const inGrace = (days: number): Partial<LimitsApi> => ({
  getBillingOverview: async () => ({ inGracePeriod: true, gracePeriodDaysRemaining: days }),
});

describe("limits --json", () => {
  test("has shares only when a project is known", async () => {
    const { deps, exits, shareCalls } = makeDeps();
    await limits({ json: true }, deps);
    expect(JSON.parse(stdout.splice(0).join("\n"))).toEqual({
      projects: { used: 3, limit: 5 },
      shares: null,
      serviceAccounts: null,
      gracePeriodDaysRemaining: null,
    });
    expect(shareCalls).toEqual([]);

    await limits({ json: true, project: "proj_1" }, deps);
    expect(JSON.parse(stdout.join("\n"))).toEqual({
      projects: { used: 3, limit: 5 },
      shares: { used: 1, included: 2 },
      serviceAccounts: { used: 4, limit: 5 },
      gracePeriodDaysRemaining: null,
    });
    expect(shareCalls).toEqual(["proj_1"]);
    expect(stderr).toEqual([]);
    expect(exits).toEqual([]);
  });

  test("has no share quota for a project of an organization", async () => {
    // The server answers with one more than is used there, which is not a quota.
    const { deps } = makeDeps({
      getProject: async (id) => ({ id, organizationId: "org_1" }) as Project,
      getShareLimits: async () => ({ hasPro: true, totalSharesCount: 3, freeShareLimit: 4 }),
    });
    await limits({ json: true, project: "proj_1" }, deps);
    expect(JSON.parse(stdout.join("\n"))).toMatchObject({ shares: null });
  });

  test.each([
    ["an organization's project", "org_1", true, { used: 2, limit: 5 }, { used: 2, limit: 5 }],
    ["a project without a plan", null, false, { used: 2, limit: 5 }, { used: 2, limit: 0 }],
    ["a viewer", null, true, null, null],
    ["a server that doesn't count them", null, true, undefined, null],
  ] as const)("has the service accounts of %s", async (_name, org, hasPro, sent, expected) => {
    const { deps, exits } = makeDeps({
      getProject: async (id) => ({ id, organizationId: org }) as Project,
      getShareLimits: async () => ({
        hasPro,
        totalSharesCount: 0,
        freeShareLimit: 2,
        serviceAccounts: sent,
      }),
    });
    await limits({ json: true, project: "proj_1" }, deps);
    expect(JSON.parse(stdout.join("\n")).serviceAccounts).toEqual(expected);
    expect(exits).toEqual([]);
  });

  test("includes no shares without Pro", async () => {
    // The server answers with what Pro would include.
    const { deps } = makeDeps({
      getShareLimits: async () => ({ hasPro: false, totalSharesCount: 0, freeShareLimit: 2 }),
    });
    await limits({ json: true, project: "proj_1" }, deps);
    expect(JSON.parse(stdout.join("\n"))).toMatchObject({ shares: { used: 0, included: 0 } });
  });

  test.each(["PROJECT_NOT_FOUND", "PROJECT_INACCESSIBLE", "INSUFFICIENT_PERMISSION"])(
    "keeps the account's numbers when the project of this directory answers %s",
    async (code) => {
      const refused = new ConvexError({ code, message: "This project is archived" });
      const { deps, exits } = makeDeps(
        {
          getProject: async () => {
            throw refused;
          },
          getShareLimits: async () => {
            throw refused;
          },
        },
        { resolveProjectId: async (project) => project ?? "proj_from_config" },
      );
      await limits({ json: true }, deps);
      expect(JSON.parse(stdout.splice(0).join("\n"))).toEqual({
        projects: { used: 3, limit: 5 },
        shares: null,
        serviceAccounts: null,
        gracePeriodDaysRemaining: null,
      });
      expect(exits).toEqual([]);

      // A project named with --project is an error.
      await limits({ json: true, project: "proj_1" }, deps);
      expect(JSON.parse(stdout.join("\n")).error.message).toBe("This project is archived");
      expect(exits).toEqual([1]);
    },
  );

  test("fails when the project of this directory cannot be read for another reason", async () => {
    const { deps, exits } = makeDeps(
      {
        getShareLimits: async () => {
          throw new NetworkError("unreachable");
        },
      },
      { resolveProjectId: async () => "proj_from_config" },
    );
    await limits({ json: true }, deps);
    expect(JSON.parse(stdout.join("\n")).error.code).toBe("network");
    expect(exits).toEqual([1]);
  });

  test("has the days left in the grace period", async () => {
    await limits({ json: true }, makeDeps(inGrace(4)).deps);
    expect(JSON.parse(stdout.join("\n"))).toMatchObject({ gracePeriodDaysRemaining: 4 });
  });

  const failWith = (err: Error): Partial<LimitsApi> => ({
    getShareLimits: async () => {
      throw err;
    },
  });
  const notFound = new ConvexError({ code: "PROJECT_NOT_FOUND", message: "Project not found" });
  const archived = new ConvexError({ code: "PROJECT_INACCESSIBLE", message: "It is archived" });
  const noRole = new ConvexError({ code: "INSUFFICIENT_PERMISSION", message: "Not allowed" });

  test.each([
    ["not_logged_in", makeDeps({}, { hasActiveSession: async () => false })],
    ["invalid_option", makeDeps({}, { env: { RELIC_API_KEY: "synthetic" } })],
    ["invalid_option", makeDeps({}, { env: { RELIC_SERVICE_TOKEN: "synthetic" } })],
    ["project_not_found", makeDeps(failWith(notFound))],
    ["project_inaccessible", makeDeps(failWith(archived))],
    ["permission_denied", makeDeps(failWith(noRole))],
    ["network", makeDeps(failWith(new NetworkError("unreachable")))],
  ] as Array<[string, ReturnType<typeof makeDeps>]>)(
    "fails with %s",
    async (code, { deps, exits }) => {
      await limits({ json: true, project: "proj_1" }, deps);
      expect(JSON.parse(stdout.join("\n"))).toEqual({
        error: { code, message: expect.any(String) },
      });
      expect(stderr).toEqual([]);
      expect(exits).toEqual([1]);
    },
  );
});

describe("limits as text", () => {
  test("shows one row for each limit", async () => {
    const { deps } = makeDeps();
    await limits({}, deps);
    expect(stdout.splice(0).map(plain)).toEqual(["Projects  3 used, 5 included"]);
    await limits({ project: "proj_1" }, deps);
    expect(stdout.map(plain)).toEqual([
      "Projects  3 used, 5 included",
      "Shares    1 used, 2 included",
    ]);
  });

  test("warns in the grace period", async () => {
    await limits({}, makeDeps(inGrace(1)).deps);
    const text = plain(stdout.join("\n")).replace(/\s+/g, " ");
    expect(text).toContain("Pro has ended. Extra projects become read-only in 1 day.");
  });

  test("says why it failed on stderr", async () => {
    const { deps, exits } = makeDeps({}, { hasActiveSession: async () => false });
    await limits({}, deps);
    expect(stdout).toEqual([]);
    expect(plain(stderr.join(""))).toContain("Not logged in");
    expect(exits).toEqual([1]);
  });
});

describe("through the real parser", () => {
  async function runCli(args: string[]) {
    const home = await mkdtemp(join(tmpdir(), "relic-limits-cmd-"));
    try {
      // The environment is built from nothing, so the CI variables of a workflow stay out of it.
      const child = Bun.spawnSync(
        [process.execPath, "--no-env-file", join(import.meta.dir, "..", "index.ts"), ...args],
        {
          cwd: home,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            APPDATA: home,
            USERPROFILE: home,
            RELIC_TELEMETRY: "false",
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      return { exitCode: child.exitCode, json: JSON.parse(child.stdout.toString()) };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each([["limits --json", "not_logged_in"]])(
    "relic %s fails with %s",
    async (line, code) => {
      const { exitCode, json } = await runCli(line.split(" "));
      expect(exitCode).toBe(1);
      expect(json).toEqual({ error: { code, message: expect.any(String) } });
    },
    30_000,
  );
});
