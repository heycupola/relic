import { describe, expect, mock, test } from "bun:test";
import type { ResolvedProfile } from "../profiles";
import { capturePrinter } from "../ui.capture";
import { executePush, type PushContext, parseScopes } from "./execute";
import type { ReceiptDraft } from "./receipts";
import { createFakeDeps, type FetchCall, fail, ok } from "./test-helpers";
import { PushExitCode, type PushOptions, PushUsageError } from "./types";

const RELIC_SECRETS = {
  API_KEY: "sk_live_abcdef",
  DB_URL: "postgres://user:pass@db/app",
  NEXT_PUBLIC_URL: "https://acme.dev",
};

const REMOTE_ENVS = [
  { id: "env_api", key: "API_KEY", type: "sensitive", target: ["production"] },
  {
    id: "env_url",
    key: "NEXT_PUBLIC_URL",
    type: "encrypted",
    value: "https://acme.dev",
    decrypted: true,
    target: ["production"],
  },
  { id: "env_old", key: "LEGACY_TOKEN", type: "sensitive", target: ["production"] },
];

function setup(
  overrides: Partial<PushContext> = {},
  fetchHandler?: (call: FetchCall) => { status?: number; body?: unknown } | undefined,
) {
  const { deps, fetchCalls } = createFakeDeps({
    env: { VERCEL_TOKEN: "vercel_tok" },
    files: { "/work/.vercel/project.json": JSON.stringify({ projectId: "prj_web" }) },
    fetch:
      fetchHandler ??
      ((call) => (call.method === "GET" ? { body: { envs: REMOTE_ENVS } } : { body: {} })),
  });

  const out = capturePrinter();
  const err = capturePrinter();
  const record = mock(async (_draft: ReceiptDraft) => {});
  const beginReceipt = mock(async () => ({ projectId: "project_fixture", record }));
  const ctx: PushContext = {
    deps,
    beginReceipt,
    readProfile: mock(async () => {
      throw new Error("readProfile must not be called without --profile");
    }),
    loadSecrets: mock(async () => ({ secrets: { ...RELIC_SECRETS } })),
    confirm: mock(async () => true),
    isInteractive: true,
    isCi: false,
    status: () => {},
    stopStatus: () => {},
    out: out.to,
    err: err.to,
    ...overrides,
  };

  const writes = () => fetchCalls.filter((call) => call.method !== "GET");
  const output = () => [...out.lines, ...err.lines].join("\n");
  return { ctx, fetchCalls, writes, output, beginReceipt, record };
}

const OPTIONS: PushOptions = { environment: "production", target: "vercel" };

describe("executePush", () => {
  test("dry run prints the plan, records a dry-run audit, and writes nothing", async () => {
    const { ctx, writes, output } = setup();

    const result = await executePush({ ...OPTIONS, dryRun: true, prune: true }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Success);
    expect(writes()).toHaveLength(0);
    expect(ctx.confirm).not.toHaveBeenCalled();
    expect(ctx.loadSecrets).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }), {
      scopes: undefined,
      push: { target: "vercel", destination: "prj_web (production)", dryRun: true },
    });
    expect(result.plan).toEqual({
      add: ["DB_URL"],
      update: ["API_KEY"],
      unchanged: ["NEXT_PUBLIC_URL"],
      remove: ["LEGACY_TOKEN"],
    });

    const text = output();
    expect(text).toContain("Dry run");
    for (const value of Object.values(RELIC_SECRETS)) {
      expect(text).not.toContain(value);
    }
  });

  test("requires --yes in non-interactive sessions", async () => {
    const { ctx, writes, output } = setup({ isInteractive: false });

    const result = await executePush(OPTIONS, ctx);

    expect(result.exitCode).toBe(PushExitCode.Usage);
    expect(writes()).toHaveLength(0);
    expect(output()).toContain("--yes");
  });

  test("requires --yes in CI even with a TTY", async () => {
    const { ctx, writes } = setup({ isCi: true });
    const result = await executePush(OPTIONS, ctx);
    expect(result.exitCode).toBe(PushExitCode.Usage);
    expect(writes()).toHaveLength(0);
  });

  test("asks before writing to production and stops when declined", async () => {
    const { ctx, writes } = setup({ confirm: mock(async () => false) });

    const result = await executePush(OPTIONS, ctx);

    expect(ctx.confirm).toHaveBeenCalledTimes(1);
    expect(result.exitCode).toBe(PushExitCode.Cancelled);
    expect(writes()).toHaveLength(0);
  });

  test("writes added and updated secrets after confirmation, without pruning by default", async () => {
    const { ctx, writes, output, beginReceipt } = setup();

    const result = await executePush(OPTIONS, ctx);

    expect(result.exitCode).toBe(PushExitCode.Success);
    expect(result.applied).toBe(true);
    expect(output()).toMatch(/ Pushed to Vercel "[^"]+" \(/);
    expect(beginReceipt).not.toHaveBeenCalled();
    expect(writes().map((call) => [call.method, new URL(call.url).pathname])).toEqual([
      ["PATCH", "/v9/projects/prj_web/env/env_api"],
      ["POST", "/v10/projects/prj_web/env"],
    ]);
    expect(writes().some((call) => call.method === "DELETE")).toBe(false);
  });

  test("--prune deletes platform secrets that are not in Relic", async () => {
    const { ctx, writes } = setup();

    await executePush({ ...OPTIONS, prune: true, yes: true }, ctx);

    expect(ctx.confirm).not.toHaveBeenCalled();
    expect(
      writes()
        .filter((call) => call.method === "DELETE")
        .map((call) => new URL(call.url).pathname),
    ).toEqual(["/v9/projects/prj_web/env/env_old"]);
  });

  test("does not prompt for non-production targets in an interactive shell", async () => {
    const { ctx, writes } = setup();

    const result = await executePush(
      { environment: "staging", target: "vercel", vercelTarget: ["preview"] },
      ctx,
    );

    expect(result.exitCode).toBe(PushExitCode.Success);
    expect(ctx.confirm).not.toHaveBeenCalled();
    expect(writes().length).toBeGreaterThan(0);
  });

  test("passes several scopes to the Relic export", async () => {
    const { ctx } = setup();

    await executePush({ ...OPTIONS, scope: "client,shared", dryRun: true }, ctx);

    expect(ctx.loadSecrets).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scopes: ["client", "shared"] }),
    );
  });

  test("reports already-in-sync without writing", async () => {
    const { ctx, writes, output } = setup({
      loadSecrets: mock(async () => ({ secrets: { NEXT_PUBLIC_URL: "https://acme.dev" } })),
    });

    const result = await executePush(OPTIONS, ctx);

    expect(result.exitCode).toBe(PushExitCode.Success);
    expect(writes()).toHaveLength(0);
    expect(output()).toContain("already in sync");
  });

  test("fails on platform auth before decrypting anything from Relic", async () => {
    const { ctx, output } = setup({}, () => ({
      status: 401,
      body: { error: { message: "invalid token" } },
    }));

    const result = await executePush(OPTIONS, ctx);

    expect(result.exitCode).toBe(PushExitCode.AuthRequired);
    expect(ctx.loadSecrets).not.toHaveBeenCalled();
    expect(output()).toContain("vercel login");
  });

  test("redacts secret values that a platform CLI echoes in its errors", async () => {
    const { deps } = createFakeDeps({
      files: { "/work/wrangler.toml": 'name = "api"', "/work/node_modules/.bin/wrangler": "" },
      exec: (call) =>
        call.args[1] === "list"
          ? ok("[]")
          : fail(
              `✘ Could not parse input near "sk_live_abcdef" (DB_URL=postgres://user:pass@db/app)`,
            ),
    });
    const { ctx, output } = setup({ deps });

    const result = await executePush(
      { environment: "production", target: "cloudflare", yes: true },
      ctx,
    );

    expect(result.exitCode).toBe(PushExitCode.Failure);
    expect(output()).toContain("wrangler secret bulk failed");
    expect(output()).toContain("[redacted]");
    for (const value of Object.values(RELIC_SECRETS)) {
      expect(output()).not.toContain(value);
    }
  });

  test("stops with a usage error when the platform rejects names", async () => {
    const { ctx, writes, output } = setup({
      loadSecrets: mock(async () => ({ secrets: { "bad-name": "value-1" } })),
    });

    const result = await executePush({ ...OPTIONS, yes: true }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Usage);
    expect(writes()).toHaveLength(0);
    expect(output()).toContain("bad-name");
  });

  test("rejects unknown targets", async () => {
    const { ctx, output } = setup();
    const result = await executePush({ environment: "production", target: "heroku" }, ctx);
    expect(result.exitCode).toBe(PushExitCode.Usage);
    expect(output()).toContain("Supported targets: vercel, cloudflare, github, fly");
  });
});

describe("executePush --record-receipt", () => {
  const options = { ...OPTIONS, recordReceipt: true, prune: true };

  test("pins the project and records only actual writes and removals after all calls succeed", async () => {
    const { ctx, record, writes } = setup();
    const result = await executePush({ ...options, folder: "api" }, ctx);
    expect(result.receipt).toBe("recorded");
    expect(ctx.loadSecrets).toHaveBeenCalledWith(
      expect.objectContaining({ project: "project_fixture" }),
      expect.objectContaining({
        push: { target: "vercel", destination: "prj_web (production)", dryRun: undefined },
      }),
    );
    expect(writes().map((call) => call.method)).toEqual(["PATCH", "POST", "DELETE"]);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[0]).toEqual({
      environment: "production",
      target: "vercel",
      destination: "prj_web (production)",
      recordedAt: expect.any(Number),
      profile: null,
      entries: [
        { output: "DB_URL", key: "DB_URL", folder: "api", status: "upsert" },
        { output: "API_KEY", key: "API_KEY", folder: "api", status: "upsert" },
        { output: "LEGACY_TOKEN", key: null, folder: null, status: "remove" },
      ],
    });
  });

  test("a delete-only push records no invented sources", async () => {
    const { ctx, record, writes } = setup({
      loadSecrets: async () => ({ secrets: { NEXT_PUBLIC_URL: RELIC_SECRETS.NEXT_PUBLIC_URL } }),
    });
    await executePush(options, ctx);
    expect(writes().map((call) => call.method)).toEqual(["DELETE", "DELETE"]);
    expect(record.mock.calls[0]?.[0].entries).toEqual([
      { output: "API_KEY", key: null, folder: null, status: "remove" },
      { output: "LEGACY_TOKEN", key: null, folder: null, status: "remove" },
    ]);
  });

  test("no receipt for a dry run, declined confirmation, unchanged keys or partial failure", async () => {
    const dry = setup();
    const cancelled = setup({ confirm: async () => false });
    const unchanged = setup({
      loadSecrets: async () => ({ secrets: { NEXT_PUBLIC_URL: RELIC_SECRETS.NEXT_PUBLIC_URL } }),
    });
    const failed = setup({}, ({ method }) =>
      method === "GET"
        ? { body: { envs: REMOTE_ENVS } }
        : { status: method === "DELETE" ? 500 : 200, body: {} },
    );
    await executePush({ ...options, dryRun: true }, dry.ctx);
    expect(dry.beginReceipt).not.toHaveBeenCalled();
    await executePush(options, cancelled.ctx);
    await executePush({ ...options, prune: false }, unchanged.ctx);
    expect((await executePush(options, failed.ctx)).exitCode).toBe(PushExitCode.Failure);
    expect(failed.writes()).toHaveLength(3);
    for (const run of [dry, cancelled, unchanged, failed])
      expect(run.record).not.toHaveBeenCalled();
  });

  test("rejects CI and machine credentials before contacting the adapter or Relic", async () => {
    for (const mode of ["CI", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN"]) {
      const { ctx, beginReceipt, fetchCalls } = setup({ isCi: mode === "CI" });
      ctx.deps.env[mode] = "synthetic";
      expect((await executePush({ ...options, yes: true }, ctx)).exitCode).toBe(PushExitCode.Usage);
      expect(beginReceipt).not.toHaveBeenCalled();
      expect(fetchCalls).toHaveLength(0);
    }
  });

  test("does not expose a URL, platform credential or secret in a destination", async () => {
    for (const vercelProject of [
      "https://me:fake@host/path-token?q=secret",
      "vercel_tok",
      RELIC_SECRETS.API_KEY,
    ]) {
      const { ctx, record, output } = setup();
      await executePush({ ...options, vercelProject }, ctx);
      expect(record.mock.calls[0]?.[0].destination).toBe("[redacted]");
      expect(output()).not.toContain(vercelProject);
    }
  });

  test("a receipt error after success is a safe warning, never a retry", async () => {
    const { ctx, record, writes, output } = setup();
    record.mockRejectedValueOnce(new Error("synthetic-private-error"));
    const result = await executePush(options, ctx);
    expect(result).toMatchObject({
      applied: true,
      exitCode: PushExitCode.Success,
      receipt: "failed",
    });
    expect(writes()).toHaveLength(3);
    expect(record).toHaveBeenCalledTimes(1);
    expect(output()).toContain("push succeeded, but no local deployment receipt was recorded");
    expect(output()).not.toContain("synthetic-private-error");
  });
});

describe("executePush with --profile", () => {
  const PROFILE: ResolvedProfile = {
    name: "web",
    environment: "production",
    bindings: [
      { key: "API_KEY", as: "API_KEY" },
      { key: "URL", folder: "database", as: "DB_URL" },
    ],
  };
  const PROJECTED = { API_KEY: "sk_live_abcdef", DB_URL: "postgres://user:pass@db/app" };

  function profileSetup(overrides: Partial<PushContext> = {}) {
    return setup({
      readProfile: mock(async () => PROFILE),
      loadSecrets: mock(async () => ({ secrets: { ...PROJECTED } })),
      ...overrides,
    });
  }

  test("records the original folder/key for the alias, without any values", async () => {
    const { ctx, record } = profileSetup();
    await executePush({ ...OPTIONS, profile: "web", recordReceipt: true }, ctx);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      profile: "web",
      entries: [
        { output: "DB_URL", key: "URL", folder: "database", status: "upsert" },
        { output: "API_KEY", key: "API_KEY", folder: null, status: "upsert" },
      ],
    });
    const serialized = JSON.stringify(record.mock.calls);
    for (const value of Object.values(PROJECTED)) expect(serialized).not.toContain(value);
  });

  test("dry run plans only the projection, never prunes, and audits as a dry run", async () => {
    const { ctx, writes, output } = profileSetup();

    const result = await executePush({ ...OPTIONS, profile: "web", dryRun: true }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Success);
    expect(ctx.readProfile).toHaveBeenCalledWith({
      profile: "web",
      environment: "production",
      project: undefined,
    });
    expect(ctx.loadSecrets).toHaveBeenCalledWith(
      expect.objectContaining({ environment: "production", profile: "web" }),
      {
        scopes: undefined,
        profile: PROFILE,
        push: { target: "vercel", destination: "prj_web (production)", dryRun: true },
      },
    );
    expect(result.plan).toEqual({
      add: ["DB_URL"],
      update: ["API_KEY"],
      unchanged: [],
      remove: [],
    });
    expect(writes()).toHaveLength(0);
    expect(output()).toContain("profile web");
    expect(output()).not.toContain("LEGACY_TOKEN");
    for (const value of Object.values(PROJECTED)) expect(output()).not.toContain(value);
  });

  test("writes only the projected keys and never deletes remote secrets", async () => {
    const { ctx, writes } = profileSetup();

    const result = await executePush({ ...OPTIONS, profile: "web", yes: true }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Success);
    expect(writes().map((call) => [call.method, new URL(call.url).pathname])).toEqual([
      ["PATCH", "/v9/projects/prj_web/env/env_api"],
      ["POST", "/v10/projects/prj_web/env"],
    ]);
    expect(JSON.stringify(writes().map((call) => call.body))).not.toContain("NEXT_PUBLIC_URL");
  });

  for (const [flag, extra] of [
    ["--prune", { prune: true }],
    ["--scope", { scope: "server" }],
    ["--folder", { folder: "database" }],
  ] as const) {
    test(`rejects ${flag} before reading config or contacting the platform`, async () => {
      const { ctx, fetchCalls, output } = profileSetup();

      const result = await executePush({ ...OPTIONS, profile: "web", ...extra }, ctx);

      expect(result.exitCode).toBe(PushExitCode.Usage);
      expect(output()).toContain(`${flag} cannot be combined with --profile`);
      expect(ctx.readProfile).not.toHaveBeenCalled();
      expect(ctx.loadSecrets).not.toHaveBeenCalled();
      expect(fetchCalls).toHaveLength(0);
    });
  }

  test("reports profile configuration errors as usage errors without contacting anything", async () => {
    const { ctx, fetchCalls, output } = profileSetup({
      readProfile: mock(async () => {
        throw new Error('Profile "web" is pinned to environment "staging"');
      }),
    });

    const result = await executePush({ ...OPTIONS, profile: "web" }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Usage);
    expect(output()).toContain("pinned");
    expect(fetchCalls).toHaveLength(0);
    expect(ctx.loadSecrets).not.toHaveBeenCalled();
  });

  test("refuses an empty profile instead of widening", async () => {
    const { ctx, fetchCalls } = profileSetup({
      readProfile: mock(async () => ({ ...PROFILE, bindings: [] })),
    });

    const result = await executePush({ ...OPTIONS, profile: "web", yes: true }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Usage);
    expect(ctx.loadSecrets).not.toHaveBeenCalled();
    expect(fetchCalls).toHaveLength(0);
  });

  test("refuses to push when the loaded secrets are not exactly the projection", async () => {
    const { ctx, writes, output } = profileSetup({
      loadSecrets: mock(async () => ({ secrets: { ...PROJECTED, EXTRA: "extra-value" } })),
    });

    const result = await executePush({ ...OPTIONS, profile: "web", yes: true }, ctx);

    expect(result.exitCode).toBe(PushExitCode.Failure);
    expect(writes()).toHaveLength(0);
    expect(output()).toContain("do not match profile");
    expect(output()).not.toContain("extra-value");
  });
});

describe("parseScopes", () => {
  test("parses and de-duplicates comma-separated scopes", () => {
    expect(parseScopes("Client, shared,client")).toEqual(["client", "shared"]);
    expect(parseScopes(undefined)).toEqual([]);
  });

  test("rejects unknown scopes", () => {
    expect(() => parseScopes("client,public")).toThrow(PushUsageError);
  });
});
