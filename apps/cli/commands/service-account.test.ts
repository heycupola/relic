import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  type SerializedKeyPair,
} from "@repo/crypto";
import * as logger from "@repo/logger";
import { ConvexError } from "convex/values";
import { NetworkError, type ServiceAccount, UPGRADE_URL } from "../lib/api";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE, NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import * as telemetry from "../lib/telemetry";
import { capturePrinter, plain } from "../lib/ui.capture";
import {
  renderServiceAccounts,
  renderServiceToken,
  resolveExpiresAt,
  resolveOidcArgs,
  type ServiceAccountDeps,
  selectServiceAccountToRevoke,
  serviceAccountCreate,
  serviceAccountList,
  serviceAccountRevoke,
} from "./service-account";

const DAY_MS = 24 * 60 * 60 * 1000;

function account(overrides: Partial<ServiceAccount>): ServiceAccount {
  return {
    id: "sa_1",
    name: "deploy",
    publicKey: "pk",
    tokenPrefix: "rsk_abc",
    createdAt: 0,
    ...overrides,
  };
}

describe("resolveOidcArgs", () => {
  test("accepts GitLab subgroups", () => {
    const args = resolveOidcArgs({ gitlab: "group/sub/project", branch: "main" });
    expect(args.oidcSubjectPattern).toBe("project_path:group/sub/project:ref_type:branch:ref:main");
  });

  test("rejects malformed GitLab paths", () => {
    expect(() => resolveOidcArgs({ gitlab: "group" })).toThrow("--gitlab");
    expect(() => resolveOidcArgs({ gitlab: "group//project" })).toThrow("--gitlab");
  });

  test("GitHub requires exactly org/repo", () => {
    expect(resolveOidcArgs({ github: "org/repo" }).oidcSubjectPattern).toBe("repo:org/repo:*");
    expect(() => resolveOidcArgs({ github: "org/repo/extra" })).toThrow("--github");
  });

  test("defaults OIDC audience to relic when a policy is set", () => {
    expect(resolveOidcArgs({ github: "org/repo" }).oidcAudience).toBe("relic");
    expect(resolveOidcArgs({ gitlab: "group/project" }).oidcAudience).toBe("relic");
    expect(
      resolveOidcArgs({
        oidcIssuer: "https://token.actions.githubusercontent.com",
        oidcSubject: "repo:org/repo:*",
      }).oidcAudience,
    ).toBe("relic");
    expect(resolveOidcArgs({ github: "org/repo", oidcAudience: "custom" }).oidcAudience).toBe(
      "custom",
    );
    expect(resolveOidcArgs({}).oidcAudience).toBeUndefined();
  });

  test("--branch without a provider is an error", () => {
    expect(() => resolveOidcArgs({ branch: "main" })).toThrow("--branch");
    expect(() => resolveOidcArgs({ branch: "main", oidcIssuer: "https://x" })).toThrow("--branch");
  });
});

describe("resolveExpiresAt", () => {
  test("accepts whole days between 1 and 365", () => {
    expect(resolveExpiresAt("1", 0)).toBe(DAY_MS);
    expect(resolveExpiresAt("365", 0)).toBe(365 * DAY_MS);
    expect(resolveExpiresAt(undefined)).toBeUndefined();
  });

  test.each(["0", "366", "10abc", "1.5", "-3", "", "abc"])("rejects %p", (value) => {
    expect(() => resolveExpiresAt(value)).toThrow("--expires-in");
  });
});

describe("selectServiceAccountToRevoke", () => {
  test("prefers the active account over revoked ones with the same name", () => {
    const accounts = [account({ id: "old", revokedAt: 1 }), account({ id: "current" })];
    expect(selectServiceAccountToRevoke(accounts, { name: "deploy" }).id).toBe("current");
  });

  test("errors on ambiguity and lists the ids", () => {
    const accounts = [account({ id: "a" }), account({ id: "b" })];
    expect(() => selectServiceAccountToRevoke(accounts, { name: "deploy" })).toThrow(/a .*b /);
  });

  test("selects by id", () => {
    const accounts = [account({ id: "a" }), account({ id: "b" })];
    expect(selectServiceAccountToRevoke(accounts, { id: "b" }).id).toBe("b");
  });

  test("reports already revoked and missing accounts", () => {
    const accounts = [account({ id: "a", revokedAt: 1 })];
    expect(() => selectServiceAccountToRevoke(accounts, { name: "deploy" })).toThrow(
      "already revoked",
    );
    expect(() => selectServiceAccountToRevoke(accounts, { name: "other" })).toThrow("not found");
  });
});

describe("renderServiceAccounts", () => {
  test("lists accounts with their status, then the trust policies", () => {
    const { lines, to } = capturePrinter();
    const day = new Date(DAY_MS).toLocaleDateString();
    renderServiceAccounts(
      [
        account({
          createdAt: DAY_MS,
          oidcIssuer: "https://gitlab.com",
          oidcSubjectPattern: "project_path:group/project:*",
        }),
        account({ id: "sa_2", name: "old", createdAt: DAY_MS, expiresAt: DAY_MS }),
        account({ id: "sa_3", name: "gone", createdAt: DAY_MS, revokedAt: 1 }),
      ],
      to,
      2 * DAY_MS,
    );

    const cells = lines.slice(0, 4).map((line) => line.split(/ {2,}/));
    expect(cells).toEqual([
      ["NAME", "STATUS", "TOKEN", "EXPIRES", "USED", "CREATED", "ID"],
      ["deploy", "active", "rsk_abc...", "never", "never", day, "sa_1"],
      ["old", "expired", "rsk_abc...", day, "never", day, "sa_2"],
      ["gone", "revoked", "rsk_abc...", "never", "never", day, "sa_3"],
    ]);
    expect(lines.slice(4)).toEqual([
      "",
      "OIDC trust policies",
      "deploy",
      "├─ Issuer   https://gitlab.com",
      "└─ Subject  project_path:group/project:*",
    ]);
  });

  test("is one line when there are none", () => {
    const { lines, to } = capturePrinter();
    renderServiceAccounts([], to);
    expect(lines).toEqual([expect.stringMatching(/^\S No service accounts in this project$/)]);
  });
});

describe("renderServiceToken", () => {
  function render(options: Parameters<typeof resolveOidcArgs>[0]): string[] {
    const { lines, to } = capturePrinter();
    renderServiceToken("synthetic-token", options, resolveOidcArgs(options), to);
    return lines;
  }

  test("prints the token once, alone on its line", () => {
    expect(render({})).toEqual([
      "",
      "synthetic-token",
      "",
      "This service token is shown once. Store it in your CI provider's secret storage.",
      "Set it as RELIC_SERVICE_TOKEN in your pipeline environment.",
    ]);
  });

  test("adds a job snippet for GitLab", () => {
    expect(render({ gitlab: "group/project" }).slice(5)).toEqual([
      "",
      "OIDC trust policy",
      "project_path:group/project:*",
      "",
      "In GitLab CI, add an ID token named RELIC_OIDC_TOKEN to your job:",
      "",
      "id_tokens:",
      "  RELIC_OIDC_TOKEN:",
      "    aud: relic",
    ]);
  });

  test("warns about a custom audience on GitHub only", () => {
    expect(render({ github: "org/repo", oidcAudience: "custom" }).at(-1)).toMatch(
      /^\S The CLI requests GitHub tokens with audience "relic"\. With audience "custom"/,
    );
    expect(render({ github: "org/repo" }).join("\n")).not.toContain("audience");
  });
});

describe("--json", () => {
  const PASSWORD = "Synthetic master password 123!";
  const withPassword =
    (password: string): ServiceAccountDeps["unlockPrivateKey"] =>
    ({ encryptedPrivateKey, salt }) =>
      decryptPrivateKeyWithPassword(encryptedPrivateKey, password, salt);
  const json = { project: "proj_1", json: true };
  let userKeys: SerializedKeyPair;
  let encryptedProjectKey: string;
  let stdout: string[];
  let stderr: string;
  let exits: number[];
  let requests: string[];
  let trackEvent: ReturnType<typeof spyOn>;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeAll(async () => {
    userKeys = await createUserKeys(PASSWORD);
    encryptedProjectKey = (await createProjectKey(userKeys.publicKey)).encryptedProjectKey;
  });

  beforeEach(() => {
    stdout = [];
    stderr = "";
    exits = [];
    requests = [];
    trackEvent = spyOn(logger, "trackEvent").mockImplementation(() => {});
    // Other test files replace this module for the whole run, so the spy can arrive with calls.
    trackEvent.mockClear();
    spies.push(
      trackEvent,
      spyOn(console, "log").mockImplementation((text: unknown) => {
        stdout.push(String(text));
      }),
      spyOn(console, "error").mockImplementation((text: unknown) => {
        stderr += String(text);
      }),
      spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
        stderr += String(chunk);
        return true;
      }),
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  function makeDeps(
    api: Record<string, unknown> = {},
    overrides: Partial<ServiceAccountDeps> = {},
  ): ServiceAccountDeps {
    const methods: Record<string, unknown> = {
      getFullUser: async () => ({ id: "user_1", ...userKeys }),
      getProject: async () => ({ id: "proj_1", encryptedProjectKey }),
      createServiceAccount: async (args: { tokenPrefix: string }) => ({
        id: "sa_new",
        tokenPrefix: args.tokenPrefix,
      }),
      listServiceAccounts: async () => [account({})],
      revokeServiceAccount: async () => ({ success: true }),
      ...api,
    };
    return {
      hasSession: async () => true,
      resolveProjectId: async (projectId) => projectId ?? null,
      getApi: () =>
        new Proxy(methods, {
          get(target, name) {
            requests.push(String(name));
            return target[String(name)];
          },
        }) as unknown as ReturnType<ServiceAccountDeps["getApi"]>,
      unlockPrivateKey: withPassword(PASSWORD),
      exit: async (code) => {
        exits.push(code);
        return undefined as never;
      },
      ...overrides,
    };
  }

  /** The one document on stdout. Nothing may be on stderr. */
  function document() {
    expect(stdout).toHaveLength(1);
    expect(stderr).toBe("");
    return JSON.parse(stdout.splice(0)[0]!);
  }

  function failure() {
    const { error } = document();
    expect(exits.splice(0)).toEqual([1]);
    return error;
  }

  test("create prints the token in the document and nowhere else", async () => {
    let sent: Record<string, unknown> = {};
    const before = Date.now();
    await serviceAccountCreate(
      { ...json, name: " deploy ", github: "org/repo", expiresIn: "30" },
      makeDeps({
        createServiceAccount: async (args: Record<string, unknown>) => {
          sent = args;
          return { id: "sa_new", tokenPrefix: "prefix_from_server" };
        },
      }),
    );

    const printed = stdout.join("\n");
    const result = document();
    expect(result).toEqual({
      id: "sa_new",
      name: "deploy",
      tokenPrefix: "prefix_from_server",
      token: expect.any(String),
      expiresAt: new Date(sent.expiresAt as number).toISOString(),
      oidcIssuer: "https://token.actions.githubusercontent.com",
      oidcSubjectPattern: "repo:org/repo:*",
      oidcAudience: "relic",
    });
    expect(Date.parse(result.expiresAt)).toBeGreaterThanOrEqual(before + 30 * DAY_MS);
    expect(result.token.startsWith(sent.tokenPrefix as string)).toBe(true);
    expect(printed.split(result.token)).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toContain(result.token);
    expect(trackEvent.mock.calls).toEqual([["service_account_created", { hasOidc: true }]]);
    expect(exits).toEqual([]);
  });

  test("create prints null for what was not set", async () => {
    await serviceAccountCreate({ ...json, name: "deploy" }, makeDeps());
    expect(document()).toMatchObject({
      expiresAt: null,
      oidcIssuer: null,
      oidcSubjectPattern: null,
      oidcAudience: null,
    });
  });

  test("create without --json still prints the token as text", async () => {
    await serviceAccountCreate({ project: "proj_1", name: "deploy" }, makeDeps());
    expect(stderr).toContain("Service account created");
    expect(stdout.join("\n")).toContain("This service token is shown once.");
    expect(exits).toEqual([]);
  });

  test("list prints every account in order", async () => {
    await serviceAccountList(
      json,
      makeDeps({
        listServiceAccounts: async () => [
          account({ id: "sa_2", name: "b", createdAt: DAY_MS }),
          account({
            id: "sa_1",
            name: "a",
            oidcIssuer: "https://gitlab.com",
            oidcSubjectPattern: "project_path:group/project:*",
            oidcAudience: "relic",
            expiresAt: 2 * DAY_MS,
            revokedAt: 3 * DAY_MS,
            lastUsedAt: 4 * DAY_MS,
          }),
        ],
      }),
    );
    expect(document()).toEqual([
      {
        id: "sa_2",
        name: "b",
        publicKey: "pk",
        tokenPrefix: "rsk_abc",
        oidcIssuer: null,
        oidcSubjectPattern: null,
        oidcAudience: null,
        expiresAt: null,
        revokedAt: null,
        lastUsedAt: null,
        createdAt: "1970-01-02T00:00:00.000Z",
      },
      {
        id: "sa_1",
        name: "a",
        publicKey: "pk",
        tokenPrefix: "rsk_abc",
        oidcIssuer: "https://gitlab.com",
        oidcSubjectPattern: "project_path:group/project:*",
        oidcAudience: "relic",
        expiresAt: "1970-01-03T00:00:00.000Z",
        revokedAt: "1970-01-04T00:00:00.000Z",
        lastUsedAt: "1970-01-05T00:00:00.000Z",
        createdAt: "1970-01-01T00:00:00.000Z",
      },
    ]);
  });

  test("list prints an empty array when there are none", async () => {
    await serviceAccountList(json, makeDeps({ listServiceAccounts: async () => [] }));
    expect(document()).toEqual([]);
  });

  test("revoke names the account", async () => {
    await serviceAccountRevoke({ ...json, name: "deploy" }, makeDeps());
    expect(document()).toEqual({ id: "sa_1", name: "deploy", revoked: true });
    expect(requests).toEqual(["listServiceAccounts", "revokeServiceAccount"]);
    expect(exits).toEqual([]);
  });

  const commands: Array<[string, (deps: ServiceAccountDeps) => Promise<void>]> = [
    ["create", (deps) => serviceAccountCreate({ json: true, name: "deploy" }, deps)],
    ["list", (deps) => serviceAccountList({ json: true }, deps)],
    ["revoke", (deps) => serviceAccountRevoke({ json: true, id: "sa_1" }, deps)],
  ];

  test.each(commands)("%s without a project or a session", async (_name, run) => {
    await run(makeDeps());
    expect(failure().code).toBe("no_config");
    await run(makeDeps({}, { hasSession: async () => false }));
    expect(failure()).toEqual({ code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE });
    expect(requests).toEqual([]);
  });

  test("create rejects bad flags before any request", async () => {
    const bad = [
      { github: "a/b", gitlab: "a/b" },
      { github: "a" },
      { gitlab: "a" },
      { branch: "main" },
      { expiresIn: "0" },
    ];
    for (const flags of bad) {
      await serviceAccountCreate({ ...json, name: "deploy", ...flags }, makeDeps());
      expect(failure().code).toBe("invalid_option");
    }
    expect(requests).toEqual([]);
  });

  test("create reports the shared failures", async () => {
    const run = (deps: ServiceAccountDeps) => serviceAccountCreate({ ...json, name: "x" }, deps);
    await run(makeDeps({}, { unlockPrivateKey: async () => null }));
    expect(failure()).toEqual({ code: "password_required", message: NO_PASSWORD_MESSAGE });
    await run(makeDeps({}, { unlockPrivateKey: withPassword("Synthetic wrong password") }));
    expect(failure().code).toBe("password_incorrect");
    await run(makeDeps({ getFullUser: async () => ({ id: "user_1" }) }));
    expect(failure().code).toBe("no_keys");
    // An account without keys has no password either.
    await run(
      makeDeps(
        { getFullUser: async () => ({ id: "user_1" }) },
        { unlockPrivateKey: async () => null },
      ),
    );
    expect(failure()).toEqual({ code: "no_keys", message: NO_KEYS_MESSAGE });
    await run(
      makeDeps({
        getProject: async () => {
          throw new NetworkError("No connection");
        },
      }),
    );
    expect(failure()).toEqual({ code: "network", message: "No connection" });
  });

  test("revoke reports what it could not choose", async () => {
    await serviceAccountRevoke(json, makeDeps());
    expect(failure().code).toBe("invalid_option");

    const accounts = [
      account({ id: "a" }),
      account({ id: "b" }),
      account({ id: "c", name: "old", revokedAt: 1 }),
    ];
    const deps = makeDeps({ listServiceAccounts: async () => accounts });
    const targets = [
      [{ id: "x" }, "item_not_found"],
      [{ name: "x" }, "item_not_found"],
      [{ id: "c" }, "failed"],
      [{ name: "old" }, "failed"],
      [{ name: "deploy" }, "failed"],
    ] as const;
    for (const [target, code] of targets) {
      await serviceAccountRevoke({ ...json, ...target }, deps);
      expect(failure().code).toBe(code);
    }
    expect(requests).not.toContain("revokeServiceAccount");
  });

  test("revoke reports an account that is gone at the server", async () => {
    await serviceAccountRevoke(
      { ...json, id: "sa_1" },
      makeDeps({
        revokeServiceAccount: async () => {
          throw new ConvexError({
            code: "REQUEST_NOT_FOUND",
            message: "Service account not found",
          });
        },
      }),
    );
    expect(failure()).toEqual({ code: "item_not_found", message: "Service account not found" });
  });

  test("create names the maximum, and tells it from too many requests", async () => {
    const message = "Maximum 5 active service accounts per project";
    const refuse = (data: Record<string, string | number>) =>
      serviceAccountCreate(
        { ...json, name: "deploy" },
        makeDeps({
          createServiceAccount: async () => {
            throw new ConvexError({ code: "RATE_LIMIT_EXCEEDED", message, ...data });
          },
        }),
      );
    await refuse({ limit: 5 });
    expect(failure()).toEqual({ code: "limit_reached", message, limit: 5 });
    await refuse({ retryAfterSeconds: 7 });
    expect(failure()).toEqual({ code: "rate_limited", message, retryAfterSeconds: 7 });
    // A server from before the number was in the error.
    await refuse({});
    expect(failure()).toEqual({ code: "failed", message });
  });

  test("the plan error names the upgrade page and never waits for Enter", async () => {
    const isTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    // The upgrade prompt only waits in a terminal.
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    try {
      await serviceAccountCreate(
        { ...json, name: "deploy" },
        makeDeps({
          createServiceAccount: async () => {
            throw new ConvexError({
              code: "PRO_PLAN_REQUIRED",
              message: "Service accounts require a Pro plan.",
            });
          },
        }),
      );
    } finally {
      if (isTTY) Object.defineProperty(process.stdin, "isTTY", isTTY);
      else Reflect.deleteProperty(process.stdin, "isTTY");
    }
    expect(failure()).toEqual({
      code: "plan_required",
      message: `Service accounts require a Pro plan. Upgrade at ${UPGRADE_URL}`,
      upgradeUrl: UPGRADE_URL,
    });
  });

  test("the terminal keeps the text of a plan refusal", async () => {
    const exit = spyOn(telemetry, "exitWithTelemetry").mockResolvedValue(undefined as never);
    const isTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    try {
      await serviceAccountCreate(
        { project: "proj_1", name: "deploy" },
        makeDeps({
          createServiceAccount: async () => {
            throw new ConvexError({ code: "PRO_PLAN_REQUIRED", message: "Needs Pro." });
          },
        }),
      );
    } finally {
      exit.mockRestore();
      if (isTTY) Object.defineProperty(process.stdin, "isTTY", isTTY);
      else Reflect.deleteProperty(process.stdin, "isTTY");
    }
    const text = plain(stderr).replace(/\s+/g, " ");
    expect(text).toContain(`Needs Pro. Upgrade at ${UPGRADE_URL}`);
    expect(stdout).toEqual([]);
  });
});

describe("through the real parser", () => {
  async function runCli(args: string[]) {
    const home = await mkdtemp(join(tmpdir(), "relic-service-account-cmd-"));
    try {
      const run = (argv: string[]) =>
        Bun.spawnSync(
          [process.execPath, "--no-env-file", join(import.meta.dir, "..", "index.ts"), ...argv],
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
      // The first command in a new home prints the first-run screen on stderr.
      run(["version"]);
      const child = run(args);
      return {
        exitCode: child.exitCode,
        json: JSON.parse(child.stdout.toString()),
        stderr: child.stderr.toString(),
      };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each(["list --json --project p", "revoke --json --project p --id x"])(
    "relic service-account %s needs a login",
    async (line) => {
      const result = await runCli(["service-account", ...line.split(" ")]);
      expect(result).toEqual({
        exitCode: 1,
        json: { error: { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE } },
        stderr: "",
      });
    },
    30_000,
  );

  test("relic service-account create --json needs --name", async () => {
    const { exitCode, json } = await runCli(["service-account", "create", "--json"]);
    expect(exitCode).toBe(1);
    expect(json).toMatchObject({ error: { code: "invalid_option" } });
  }, 30_000);
});
