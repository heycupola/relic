import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  encryptSecret,
} from "@repo/crypto";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import { NetworkError } from "../lib/api";
import type { PreviewApi, PreviewSummary, ResolvedPreview } from "../lib/preview";
import { capturePrinter } from "../lib/ui.capture";
import {
  buildPreviewJson,
  type EnvCommandDeps,
  envCreate,
  envDelete,
  envList,
  envRun,
  registerEnvCommands,
  renderPreviews,
} from "./env";

const PASSWORD = "synthetic-password";
const DAY_MS = 24 * 60 * 60 * 1000;

const SUMMARY: PreviewSummary = {
  id: "preview_1",
  name: "feature-a",
  sourceEnvironment: "development",
  folder: null,
  keys: ["API_KEY", "DB_URL"],
  expiresAt: Date.now() + DAY_MS,
  createdAt: Date.now(),
};

async function resolvedFixture(values: Record<string, string>): Promise<ResolvedPreview> {
  const userKeys = await createUserKeys(PASSWORD);
  const { projectKey, encryptedProjectKey } = await createProjectKey(userKeys.publicKey);
  const secrets = [];
  for (const [key, value] of Object.entries(values)) {
    secrets.push({ key, encryptedValue: await encryptSecret(projectKey, value) });
  }
  return {
    name: "feature-a",
    expiresAt: Date.now() + DAY_MS,
    encryptedProjectKey,
    encryptedPrivateKey: userKeys.encryptedPrivateKey,
    salt: userKeys.salt,
    secrets,
  };
}

function makeDeps(previews: Partial<PreviewApi>, overrides: Partial<EnvCommandDeps> = {}) {
  const exits: number[] = [];
  const runs: Array<{ command: string[]; env: Record<string, string> }> = [];
  const deps: EnvCommandDeps = {
    previews: () => previews as PreviewApi,
    hasActiveSession: async () => true,
    resolveProjectId: async (project) => project ?? "project_1",
    ensureUnlocked: async () => true,
    unlockPrivateKey: ({ encryptedPrivateKey, salt }) =>
      decryptPrivateKeyWithPassword(encryptedPrivateKey, PASSWORD, salt),
    commandExists: () => true,
    runWithEnv: async (command, env) => {
      runs.push({ command, env });
      return 7;
    },
    exit: async (code) => {
      exits.push(code);
      return undefined as never;
    },
    ...overrides,
  };
  return { deps, exits, runs };
}

let output: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
  output = [];
  const capture = (...args: unknown[]) => {
    output.push(args.map(String).join(" "));
  };
  spies.push(spyOn(console, "log").mockImplementation(capture));
  spies.push(spyOn(console, "error").mockImplementation(capture));
  spies.push(
    spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      output.push(String(chunk));
      return true;
    }),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe("registerEnvCommands", () => {
  test("keeps preview and environment sharing commands distinct", () => {
    const program = new Command().enablePositionalOptions();
    registerEnvCommands(program);
    const env = program.commands.find((c) => c.name() === "env")!;
    expect(env.commands.map((c) => c.name())).toEqual([
      "create",
      "list",
      "delete",
      "run",
      "share",
      "refresh",
      "shares",
      "use",
      "revoke",
    ]);

    const create = env.commands.find((c) => c.name() === "create")!;
    const required = create.options.filter((o) => o.mandatory).map((o) => o.long);
    expect(required).toEqual(["--from", "--keys", "--expires"]);
  });

  test("env use does not treat child flags after -- as share options", async () => {
    const program = new Command().enablePositionalOptions().exitOverride();
    registerEnvCommands(program);
    const use = program.commands[0]!.commands.find((c) => c.name() === "use")!;
    let captured: unknown[] = [];
    use.action((...args: unknown[]) => {
      captured = args.slice(0, 3);
    });
    await program.parseAsync(
      ["env", "use", "share-id", "--profile", "api", "--", "bun", "dev", "--folder", "app"],
      { from: "user" },
    );
    expect(captured).toEqual(["share-id", ["bun", "dev", "--folder", "app"], { profile: "api" }]);
  });

  test("run passes everything after -- to the child command", async () => {
    for (const argv of [
      ["env", "run", "feature-a", "-p", "proj", "--", "node", "-e", "x", "--flag"],
      ["env", "run", "-p", "proj", "feature-a", "--", "node", "-e", "x", "--flag"],
    ]) {
      const program = new Command().enablePositionalOptions().exitOverride();
      registerEnvCommands(program);
      const run = program.commands
        .find((c) => c.name() === "env")!
        .commands.find((c) => c.name() === "run")!;
      let captured: unknown[] = [];
      run.action((...args: unknown[]) => {
        captured = args.slice(0, 3);
      });

      await program.parseAsync(argv, { from: "user" });
      expect(captured[0]).toBe("feature-a");
      expect(captured[1]).toEqual(["node", "-e", "x", "--flag"]);
      expect(captured[2]).toMatchObject({ project: "proj" });
    }
  });
});

describe("envRun", () => {
  test("injects only the decrypted selection through the runner and never prints values", async () => {
    const resolved = await resolvedFixture({ API_KEY: "synthetic-a", DB_URL: "synthetic-b" });
    const resolveCalls: string[] = [];
    const { deps, exits, runs } = makeDeps({
      resolve: async (projectId, name) => {
        resolveCalls.push(`${projectId}:${name}`);
        return resolved;
      },
    });

    await envRun("feature-a", ["node", "app.js"], {}, deps);
    await envRun("feature-a", ["node", "app.js"], {}, deps);

    expect(resolveCalls).toEqual(["project_1:feature-a", "project_1:feature-a"]);
    expect(runs[0]).toEqual({
      command: ["node", "app.js"],
      env: { API_KEY: "synthetic-a", DB_URL: "synthetic-b" },
    });
    expect(exits).toEqual([7, 7]);
    expect(output.join("\n")).not.toContain("synthetic-");
  });

  test("does not run when the server refuses the preview", async () => {
    const { deps, exits, runs } = makeDeps({
      resolve: async () => {
        throw new ConvexError({
          code: "INVALID_RESOURCE_STATE",
          message: "This preview has expired",
        });
      },
    });
    await envRun("feature-a", ["node"], {}, deps);
    expect(runs).toHaveLength(0);
    expect(exits).toEqual([1]);
    expect(output.join("\n")).toContain("This preview has expired");
  });

  test("requires a session, a stored password and a command", async () => {
    const resolve = async () => {
      throw new Error("should not fetch");
    };
    for (const overrides of [
      { hasActiveSession: async () => false },
      { ensureUnlocked: async () => false },
      { resolveProjectId: async () => null },
    ] as Partial<EnvCommandDeps>[]) {
      const { deps, exits, runs } = makeDeps({ resolve }, overrides);
      await envRun("feature-a", ["node"], {}, deps);
      expect(exits).toEqual([1]);
      expect(runs).toHaveLength(0);
    }
    const { deps, exits } = makeDeps({ resolve });
    await envRun("feature-a", [], {}, deps);
    expect(exits).toEqual([1]);
  });

  test("fails before running when the command is missing", async () => {
    const resolved = await resolvedFixture({ API_KEY: "synthetic-a" });
    const { deps, exits, runs } = makeDeps(
      { resolve: async () => resolved },
      { commandExists: () => false },
    );
    await envRun("feature-a", ["missing-binary"], {}, deps);
    expect(runs).toHaveLength(0);
    expect(exits).toEqual([1]);
  });
});

describe("envCreate", () => {
  test("sends the parsed explicit selection", async () => {
    const created: unknown[] = [];
    const { deps, exits } = makeDeps({
      create: async (input) => {
        created.push(input);
        return SUMMARY;
      },
    });
    await envCreate(
      "feature-a",
      { from: "development", keys: "API_KEY, DB_URL", expires: "24h", folder: "api" },
      deps,
    );
    expect(exits).toEqual([]);
    expect(created).toEqual([
      {
        projectId: "project_1",
        name: "feature-a",
        sourceEnvironment: "development",
        folder: "api",
        keys: ["API_KEY", "DB_URL"],
        ttlMs: DAY_MS,
      },
    ]);
  });

  test("rejects non-development sources, long lifetimes and wildcards locally", async () => {
    for (const options of [
      { from: "production", keys: "API_KEY", expires: "24h" },
      { from: "development", keys: "API_KEY", expires: "8d" },
      { from: "development", keys: "*", expires: "24h" },
    ]) {
      const { deps, exits } = makeDeps({
        create: async () => {
          throw new Error("should not be called");
        },
      });
      await envCreate("feature-a", options, deps);
      expect(exits).toEqual([1]);
    }
  });
});

describe("envList and envDelete", () => {
  test("prints names and metadata only as JSON", async () => {
    const { deps } = makeDeps({ list: async () => [SUMMARY] });
    await envList({ json: true }, deps);
    const json = JSON.parse(output.find((line) => line.startsWith("{"))!);
    expect(json).toEqual(buildPreviewJson("project_1", [SUMMARY]));
    expect(json.previews[0]).toEqual({
      name: "feature-a",
      sourceEnvironment: "development",
      folder: null,
      keys: ["API_KEY", "DB_URL"],
      expiresAt: new Date(SUMMARY.expiresAt).toISOString(),
      createdAt: new Date(SUMMARY.createdAt).toISOString(),
    });
  });

  test("delete fails for an unknown preview", async () => {
    const { deps, exits } = makeDeps({ remove: async () => false });
    await envDelete("nope", {}, deps);
    expect(exits).toEqual([1]);

    const ok = makeDeps({ remove: async () => true });
    await envDelete("feature-a", {}, ok.deps);
    expect(ok.exits).toEqual([]);
  });
});

describe("--json", () => {
  const CREATE = { from: "dev", keys: "API_KEY,DB_URL", expires: "1h", json: true };
  const ROW = {
    name: "feature-a",
    sourceEnvironment: "development",
    folder: null,
    keys: ["API_KEY", "DB_URL"],
    expiresAt: new Date(SUMMARY.expiresAt).toISOString(),
    createdAt: new Date(SUMMARY.createdAt).toISOString(),
  };

  /** Both streams together, so this fails when anything but one document was written. */
  function onlyDocument(): unknown {
    const text = output.splice(0).join("\n");
    return JSON.parse(text);
  }

  test("create prints one row of env list", async () => {
    const { deps, exits } = makeDeps({ create: async () => SUMMARY, list: async () => [SUMMARY] });
    await envCreate("feature-a", CREATE, deps);
    expect(onlyDocument()).toEqual(ROW);
    await envList({ json: true }, deps);
    expect(onlyDocument()).toEqual({ projectId: "project_1", previews: [ROW] });
    expect(exits).toEqual([]);
  });

  test("delete names what it deleted", async () => {
    const { deps, exits } = makeDeps({ remove: async () => true });
    await envDelete("feature-a", { json: true }, deps);
    expect(onlyDocument()).toEqual({ projectId: "project_1", name: "feature-a", deleted: true });
    expect(exits).toEqual([]);
  });

  const commands: Array<[string, (deps: EnvCommandDeps) => Promise<void>]> = [
    ["create", (deps) => envCreate("feature-a", CREATE, deps)],
    ["list", (deps) => envList({ json: true }, deps)],
    ["delete", (deps) => envDelete("feature-a", { json: true }, deps)],
  ];

  test.each(commands)("%s prints an envelope and nothing on stderr", async (_, command) => {
    const refuse = (err: Error) => {
      const fail = async () => {
        throw err;
      };
      return { create: fail, list: fail, remove: fail };
    };
    const notFound = new ConvexError({ code: "PROJECT_NOT_FOUND", message: "Project not found" });
    const cases: Array<[ReturnType<typeof makeDeps>, string, string]> = [
      [makeDeps({}, { hasActiveSession: async () => false }), "not_logged_in", "Not logged in"],
      [makeDeps({}, { resolveProjectId: async () => null }), "no_config", "project"],
      [makeDeps(refuse(notFound)), "project_not_found", "Project not found"],
      [makeDeps(refuse(new NetworkError("unreachable"))), "network", "unreachable"],
    ];
    for (const [{ deps, exits }, code, message] of cases) {
      await command(deps);
      expect(onlyDocument()).toEqual({
        error: { code, message: expect.stringMatching(new RegExp(message, "i")) },
      });
      expect(exits).toEqual([1]);
    }
  });

  test.each(["RELIC_API_KEY", "RELIC_SERVICE_TOKEN"])("%s is invalid_option", async (name) => {
    const before = process.env[name];
    process.env[name] = "synthetic-token";
    try {
      const { deps, exits } = makeDeps({});
      await envList({ json: true }, deps);
      expect(onlyDocument()).toMatchObject({ error: { code: "invalid_option" } });
      expect(exits).toEqual([1]);
    } finally {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    }
  });

  test.each([{ expires: "8d" }, { keys: "*" }, { from: "production" }])(
    "create refuses %p as invalid_option",
    async (bad) => {
      const { deps, exits } = makeDeps({});
      await envCreate("feature-a", { ...CREATE, ...bad }, deps);
      expect(onlyDocument()).toMatchObject({ error: { code: "invalid_option" } });
      expect(exits).toEqual([1]);
    },
  );

  test("create says how long to wait after too many requests", async () => {
    const message = "Too many requests. Please wait 7 seconds.";
    const { deps, exits } = makeDeps({
      create: async () => {
        throw new ConvexError({ code: "RATE_LIMIT_EXCEEDED", message, retryAfterSeconds: 7 });
      },
    });
    await envCreate("feature-a", CREATE, deps);
    expect(onlyDocument()).toEqual({
      error: { code: "rate_limited", message, retryAfterSeconds: 7 },
    });
    expect(exits).toEqual([1]);
  });

  test("delete reports an unknown preview", async () => {
    const { deps, exits } = makeDeps({ remove: async () => false });
    await envDelete("nope", { json: true }, deps);
    expect(onlyDocument()).toEqual({
      error: { code: "failed", message: 'Preview "nope" not found.' },
    });
    expect(exits).toEqual([1]);
  });
});

describe("renderPreviews", () => {
  test("shows the source, key count and time left, without key names", () => {
    const { lines, to } = capturePrinter();
    renderPreviews(
      [
        { ...SUMMARY, expiresAt: DAY_MS },
        { ...SUMMARY, name: "b", folder: "api", keys: ["API_KEY"], expiresAt: 60_000 },
      ],
      to,
      0,
    );
    expect(lines).toEqual([
      "NAME       SOURCE           KEYS  EXPIRES IN",
      "feature-a  development         2  1d 0h",
      "b          development/api     1  1m",
    ]);
  });

  test("is one line when there are none", () => {
    const { lines, to } = capturePrinter();
    renderPreviews([], to);
    expect(lines).toEqual([expect.stringMatching(/^\S No active previews$/)]);
  });
});

describe("through the real parser", () => {
  async function runCli(args: string[]) {
    const home = await mkdtemp(join(tmpdir(), "relic-env-cmd-"));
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

  test.each([
    ["env create x --from dev --keys A --expires 1h --project p --json", "not_logged_in"],
    ["env delete x --project p --json", "not_logged_in"],
    ["env list --project p --json", "not_logged_in"],
    ["env revoke x --json", "invalid_option"],
  ])(
    "relic %s fails with %s",
    async (line, code) => {
      const { exitCode, json } = await runCli(line.split(" "));
      expect(exitCode).toBe(1);
      expect(json).toEqual({ error: { code, message: expect.any(String) } });
    },
    30_000,
  );
});
