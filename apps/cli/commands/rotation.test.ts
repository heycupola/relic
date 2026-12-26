import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import { ConvexError } from "convex/values";
import * as apiModule from "../lib/api";
import type { ProjectRotationStatus, SecretRotationEntry } from "../lib/api";
import * as ui from "../lib/ui";
import { capturePrinter, plain } from "../lib/ui.capture";
import {
  buildRotationJson,
  findEnvironment,
  getRotationExitCode,
  parseRotationDays,
  renderRotationStatus,
  rotationClear,
  rotationSet,
  rotationStatus,
  summarizeRotation,
} from "./rotation";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 9);

function entry(overrides: Partial<SecretRotationEntry>): SecretRotationEntry {
  return {
    secretId: "secret_1",
    key: "API_KEY",
    environmentId: "env_1",
    environmentName: "production",
    folderId: null,
    folderName: null,
    valueChangedAt: NOW - 10 * DAY_MS,
    ageDays: 10,
    rotateEveryDays: 90,
    policySource: "environment",
    status: "ok",
    dueAt: NOW + 80 * DAY_MS,
    daysUntilDue: 80,
    ...overrides,
  };
}

const ENTRIES: SecretRotationEntry[] = [
  entry({ key: "STRIPE_KEY", ageDays: 412, status: "overdue", policySource: "secret" }),
  entry({ key: "DB_URL", ageDays: 80, status: "due_soon", folderName: "db" }),
  entry({ key: "API_KEY" }),
  entry({
    key: "FEATURE_FLAG",
    status: "no_policy",
    rotateEveryDays: null,
    policySource: null,
    dueAt: null,
    daysUntilDue: null,
  }),
];

describe("parseRotationDays", () => {
  test("accepts whole days in range", () => {
    expect(parseRotationDays("90")).toBe(90);
    expect(parseRotationDays(" 1 ")).toBe(1);
    expect(parseRotationDays("3650")).toBe(3650);
  });

  test("rejects invalid values", () => {
    for (const input of ["0", "-1", "1.5", "abc", "", "3651", "90d"]) {
      expect(() => parseRotationDays(input)).toThrow("--every must be");
    }
  });
});

describe("rotation report helpers", () => {
  test("summarizes statuses", () => {
    expect(summarizeRotation(ENTRIES)).toEqual({
      total: 4,
      ok: 1,
      dueSoon: 1,
      overdue: 1,
      noPolicy: 1,
    });
  });

  test("fails only when asked and something is overdue", () => {
    expect(getRotationExitCode(ENTRIES)).toBe(0);
    expect(getRotationExitCode(ENTRIES, true)).toBe(1);
    expect(
      getRotationExitCode(
        ENTRIES.filter((e) => e.status !== "overdue"),
        true,
      ),
    ).toBe(0);
  });

  test("builds JSON with ISO timestamps and no values", () => {
    const json = buildRotationJson({
      projectId: "proj_1",
      projectName: "app",
      generatedAt: NOW,
      secrets: ENTRIES,
    });

    expect(json.generatedAt).toBe(new Date(NOW).toISOString());
    expect(json.summary.overdue).toBe(1);
    expect(json.secrets[0]).toEqual({
      key: "STRIPE_KEY",
      environment: "production",
      folder: null,
      ageDays: 412,
      valueChangedAt: new Date(NOW - 10 * DAY_MS).toISOString(),
      rotateEveryDays: 90,
      policySource: "secret",
      status: "overdue",
      dueAt: new Date(NOW + 80 * DAY_MS).toISOString(),
    });
    expect(json.secrets[3]?.dueAt).toBeNull();
    expect(JSON.stringify(json)).not.toContain("encryptedValue");
  });

  test("prints a table with folder paths, policy source and status labels, then counts them", () => {
    const { lines, to } = capturePrinter();
    renderRotationStatus(ENTRIES, to);

    expect(lines).toEqual([
      "KEY           ENV          AGE  POLICY     STATUS",
      "STRIPE_KEY    production  412d  90d        overdue",
      "db/DB_URL     production   80d  90d (env)  due soon",
      "API_KEY       production   10d  90d (env)  ok",
      "FEATURE_FLAG  production   10d  -          no policy",
      "",
      expect.stringMatching(/^\S 1 overdue · 1 due soon · 1 ok · 1 without a policy$/),
    ]);
  });

  test("draws the worst status in front of the counts", () => {
    const drawing = (entries: SecretRotationEntry[]) => {
      const { lines, to } = capturePrinter();
      renderRotationStatus(entries, to);
      return lines.at(-1)!.split(" ")[0];
    };

    expect(drawing(ENTRIES)).toBe(plain(ui.glyph("fail", {})));
    expect(drawing(ENTRIES.slice(1))).toBe(plain(ui.glyph("warn", {})));
    expect(drawing(ENTRIES.slice(2))).toBe(plain(ui.glyph("ok", {})));
  });

  test("says how to set a policy when no secret has one", () => {
    const { lines, to } = capturePrinter();
    renderRotationStatus(ENTRIES.slice(3), to);

    expect(lines.slice(-2)).toEqual([
      expect.stringMatching(/^\S 1 without a policy$/),
      "  Set a policy with relic rotation set -e <environment> --every 90",
    ]);
  });

  test("says so when there are no secrets", () => {
    const { lines, to } = capturePrinter();
    renderRotationStatus([], to);
    expect(lines).toEqual([expect.stringMatching(/^\S No secrets found$/)]);
  });

  test("matches environments by name or slug, case-insensitively", () => {
    const environments = [
      { id: "1", name: "Production", slug: "production", projectId: "p" },
      { id: "2", name: "Staging EU", slug: "staging-eu", projectId: "p" },
    ];

    expect(findEnvironment(environments, "production")?.id).toBe("1");
    expect(findEnvironment(environments, "STAGING EU")?.id).toBe("2");
    expect(findEnvironment(environments, "staging-eu")?.id).toBe("2");
    expect(findEnvironment(environments, "dev")).toBeUndefined();
  });
});

describe("findEnvironment", () => {
  test("matches the ID before a name that reads the same", () => {
    const environments = [
      { id: "1", name: "2", slug: "2", projectId: "p" },
      { id: "2", name: "Staging", slug: "staging", projectId: "p" },
    ];
    expect(findEnvironment(environments, "2")?.name).toBe("Staging");
    expect(findEnvironment(environments, "1")?.name).toBe("2");
  });
});

describe("rotation commands", () => {
  const status: ProjectRotationStatus = {
    projectId: "proj_1",
    projectName: "app",
    generatedAt: NOW,
    secrets: ENTRIES,
  };

  let fakeApi: Record<string, ReturnType<typeof spyOn> | ((...args: unknown[]) => unknown)>;
  let logSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;
  let exitSpy: ReturnType<typeof spyOn>;
  let sessionSpy: ReturnType<typeof spyOn>;
  let getApiSpy: ReturnType<typeof spyOn>;
  const originalExitCode = process.exitCode;

  beforeEach(() => {
    fakeApi = {
      getRotationStatus: async () => status,
      getProjectEnvironments: async () => [
        { id: "env_1", name: "production", slug: "production", projectId: "proj_1" },
      ],
      getEnvironmentData: async () => ({
        folders: [{ id: "folder_1", name: "db", environmentId: "env_1" }],
        secrets: [
          { id: "secret_root", key: "DB_URL", environmentId: "env_1" },
          { id: "secret_db", key: "DB_URL", environmentId: "env_1", folderId: "folder_1" },
        ],
      }),
      setSecretRotationPolicy: async () => ({ success: true }),
      setEnvironmentRotationPolicy: async () => ({ success: true }),
    };
    for (const name of Object.keys(fakeApi)) {
      fakeApi[name] = spyOn(fakeApi as Record<string, () => unknown>, name);
    }

    sessionSpy = spyOn(auth, "validateSession").mockResolvedValue({
      isValid: true,
      isExpired: false,
    } as Awaited<ReturnType<typeof auth.validateSession>>);
    getApiSpy = spyOn(apiModule, "getApi").mockReturnValue(
      fakeApi as unknown as apiModule.ProtectedApi,
    );
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
    exitSpy = spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit");
    });
    process.env.RELIC_PROJECT_ID = "proj_1";
  });

  afterEach(() => {
    sessionSpy.mockRestore();
    getApiSpy.mockRestore();
    logSpy.mockRestore();
    errorSpy.mockRestore();
    stderrSpy.mockRestore();
    exitSpy.mockRestore();
    process.exitCode = originalExitCode ?? 0;
    delete process.env.RELIC_PROJECT_ID;
  });

  const stderrText = () =>
    stderrSpy.mock.calls.map(([chunk]: unknown[]) => plain(String(chunk))).join("");

  test("status --json prints a parseable report and exits 1 with --fail-on-overdue", async () => {
    await rotationStatus({ json: true, failOnOverdue: true });

    const output = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    const parsed = JSON.parse(output);
    expect(parsed.summary).toEqual({ total: 4, ok: 1, dueSoon: 1, overdue: 1, noPolicy: 1 });
    expect(process.exitCode).toBe(1);
  });

  test("status exits 0 without --fail-on-overdue", async () => {
    await rotationStatus({});
    expect(process.exitCode).toBe(0);
  });

  test("status resolves the environment filter", async () => {
    await rotationStatus({ environment: "Production" });
    expect(fakeApi.getRotationStatus).toHaveBeenCalledWith("proj_1", "env_1");
  });

  test("status uses RELIC_SERVICE_TOKEN without a session", async () => {
    const serviceSpy = spyOn(apiModule, "getRotationStatusViaServiceToken").mockResolvedValue(
      status,
    );
    process.env.RELIC_SERVICE_TOKEN = "rsk_test";
    process.env.RELIC_OIDC_TOKEN = "oidc_test";
    try {
      await rotationStatus({ environment: "production", failOnOverdue: true });

      expect(serviceSpy).toHaveBeenCalledWith(
        "rsk_test",
        { environmentName: "production" },
        "oidc_test",
      );
      expect(sessionSpy).not.toHaveBeenCalled();
      expect(fakeApi.getRotationStatus).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    } finally {
      serviceSpy.mockRestore();
      delete process.env.RELIC_SERVICE_TOKEN;
      delete process.env.RELIC_OIDC_TOKEN;
    }
  });

  test("set targets a secret inside a folder", async () => {
    await rotationSet("DB_URL", { every: "30", environment: "production", folder: "db" });
    expect(fakeApi.setSecretRotationPolicy).toHaveBeenCalledWith("secret_db", 30);
    expect(stderrText()).toContain('DB_URL in "production" now rotates every 30 days');
  });

  test("set without a key targets the environment", async () => {
    await rotationSet(undefined, { every: "90", environment: "production" });
    expect(fakeApi.setEnvironmentRotationPolicy).toHaveBeenCalledWith("env_1", 90);
    expect(fakeApi.setSecretRotationPolicy).not.toHaveBeenCalled();
    expect(stderrText()).toContain('Secrets in "production" now rotate every 90 days');
  });

  test("set rejects an invalid interval before calling the API", async () => {
    await expect(rotationSet("DB_URL", { every: "0", environment: "production" })).rejects.toThrow(
      "process.exit",
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(fakeApi.setSecretRotationPolicy).not.toHaveBeenCalled();
    // One status line on stderr. console.error would be painted red by Bun.
    expect(stderrText()).toContain(" --every must be a whole number of days between 1 and 3650");
    expect(errorSpy).not.toHaveBeenCalled();
  });

  const document = () => {
    expect(logSpy).toHaveBeenCalledTimes(1);
    return JSON.parse(String(logSpy.mock.calls[0]?.[0]));
  };

  async function failure(run: () => Promise<unknown>, exitCode: number) {
    logSpy.mockClear();
    exitSpy.mockClear();
    await expect(run()).rejects.toThrow("process.exit");
    expect(exitSpy).toHaveBeenCalledWith(exitCode);
    expect(stderrText()).toBe("");
    return document().error;
  }

  test("set --json prints the policy of a secret and nothing on stderr", async () => {
    await rotationSet("DB_URL", {
      every: "30",
      environment: "production",
      folder: "db",
      json: true,
    });
    expect(fakeApi.setSecretRotationPolicy).toHaveBeenCalledWith("secret_db", 30);
    expect(document()).toEqual({
      projectId: "proj_1",
      environment: "production",
      folder: "db",
      key: "DB_URL",
      rotateEveryDays: 30,
    });
    expect(stderrText()).toBe("");
  });

  test("set --json takes IDs and prints the stored names", async () => {
    await rotationSet("DB_URL", {
      every: "30",
      environment: "env_1",
      folder: "folder_1",
      json: true,
    });
    expect(fakeApi.setSecretRotationPolicy).toHaveBeenCalledWith("secret_db", 30);
    expect(document()).toEqual({
      projectId: "proj_1",
      environment: "production",
      folder: "db",
      key: "DB_URL",
      rotateEveryDays: 30,
    });
  });

  test("a missing secret is reported with the stored names", async () => {
    const target = { environment: "env_1", folder: "folder_1", json: true };
    expect(await failure(() => rotationClear("MISSING", target), 1)).toEqual({
      code: "secret_not_found",
      message: 'Secret "MISSING" not found in "production/db".',
    });
  });

  test("status takes an environment ID", async () => {
    await rotationStatus({ environment: "env_1", json: true });
    expect(fakeApi.getRotationStatus).toHaveBeenCalledWith("proj_1", "env_1");
  });

  test("clear --json prints null for the key of an environment and for the interval", async () => {
    await rotationClear(undefined, { environment: "production", json: true });
    expect(fakeApi.setEnvironmentRotationPolicy).toHaveBeenCalledWith("env_1", null);
    expect(document()).toEqual({
      projectId: "proj_1",
      environment: "production",
      folder: null,
      key: null,
      rotateEveryDays: null,
    });
    expect(stderrText()).toBe("");
  });

  test("set and clear --json report failures as an envelope", async () => {
    const target = { environment: "production", json: true };

    expect(await failure(() => rotationSet("DB_URL", { ...target, every: "0" }), 1)).toEqual({
      code: "invalid_option",
      message: "--every must be a whole number of days between 1 and 3650.",
    });
    const cases: Array<[() => Promise<unknown>, string]> = [
      [() => rotationClear("DB_URL", { json: true }), "invalid_option"],
      [() => rotationClear(undefined, { ...target, folder: "db" }), "invalid_option"],
      [() => rotationClear("DB_URL", { ...target, environment: "dev" }), "environment_not_found"],
      [() => rotationClear("DB_URL", { ...target, folder: "cache" }), "folder_not_found"],
      [() => rotationClear("MISSING", target), "secret_not_found"],
    ];
    for (const [run, code] of cases) expect((await failure(run, 1)).code).toBe(code);
    expect(fakeApi.setSecretRotationPolicy).not.toHaveBeenCalled();
    expect(fakeApi.setEnvironmentRotationPolicy).not.toHaveBeenCalled();
  });

  test("status --json reports a failure as an envelope and exits 2", async () => {
    const error = await failure(() => rotationStatus({ environment: "dev", json: true }), 2);
    expect(error).toEqual({
      code: "environment_not_found",
      message: 'Environment "dev" not found. Available: production',
    });

    sessionSpy.mockResolvedValue({ isValid: false, isExpired: true } as never);
    expect((await failure(() => rotationStatus({ json: true }), 2)).code).toBe("not_logged_in");
  });

  test("status --json names a refusal of the service token's HTTP API", async () => {
    const upgradeUrl = "https://example.test/upgrade";
    const serviceSpy = spyOn(apiModule, "getRotationStatusViaServiceToken");
    process.env.RELIC_SERVICE_TOKEN = "rsk_test";
    try {
      serviceSpy.mockRejectedValueOnce(
        new apiModule.ProPlanRequiredError("Service accounts require a Pro plan.", upgradeUrl),
      );
      expect(await failure(() => rotationStatus({ json: true }), 2)).toEqual({
        code: "plan_required",
        message: "Service accounts require a Pro plan.",
        upgradeUrl,
      });

      serviceSpy.mockRejectedValueOnce(
        new apiModule.SiteApiError("Too many requests. Please wait 7 seconds.", {
          code: "RATE_LIMIT_EXCEEDED",
          retryAfterSeconds: 7,
        }),
      );
      expect(await failure(() => rotationStatus({ json: true }), 2)).toEqual({
        code: "rate_limited",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      });
      expect(sessionSpy).not.toHaveBeenCalled();
    } finally {
      serviceSpy.mockRestore();
      delete process.env.RELIC_SERVICE_TOKEN;
    }
  });

  test("status and set --json carry how long the server asks to wait", async () => {
    const refuse = async () => {
      throw new ConvexError({
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      });
    };
    fakeApi.getRotationStatus = refuse;
    fakeApi.setSecretRotationPolicy = refuse;
    const limited = {
      code: "rate_limited",
      message: "Too many requests. Please wait 7 seconds.",
      retryAfterSeconds: 7,
    };
    const target = { environment: "production", json: true };
    expect(await failure(() => rotationStatus({ json: true }), 2)).toEqual(limited);
    expect(await failure(() => rotationSet("DB_URL", { ...target, every: "30" }), 1)).toEqual(
      limited,
    );
  });
});
