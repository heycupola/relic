import { describe, expect, test } from "bun:test";
import { Command } from "commander";
import type { CollectedKeys } from "../lib/check";
import type { RelicConfig } from "../lib/config";
import { resolveProfile } from "../lib/profiles";
import { capturePrinter } from "../lib/ui.capture";
import type { AccessRequestOptions } from "./access";
import { DEV_EXIT, type DevDeps, type DevOptions, dev, registerDevCommands } from "./dev";
import type { RunOptions } from "./run";

const CONFIG: RelicConfig = {
  project_id: "proj_1",
  check: { ignore: ["IGNORED_*"] },
  profiles: {
    api: {
      environment: "local",
      keys: { DATABASE_URL: "database/URL", STRIPE_SECRET_KEY: "STRIPE_SECRET_KEY" },
    },
    worker: { keys: { DATABASE_URL: "database/URL" } },
  },
};

function setup(
  options: {
    required?: string[];
    names?: Record<string, string[]>;
    interactive?: boolean;
    confirm?: boolean;
    authMode?: ReturnType<DevDeps["authMode"]>;
    namesError?: Error;
  } = {},
) {
  const out = capturePrinter();
  const err = capturePrinter();
  const calls = {
    names: [] as Array<{ environmentName: string; folderName?: string }>,
    collect: [] as Array<{ rootDir: string; scan?: string[] }>,
    requests: [] as AccessRequestOptions[],
    runs: [] as Array<[string[], RunOptions]>,
    confirms: [] as string[],
    exits: [] as number[],
    out: out.lines,
    err: err.lines,
  };
  const required = options.required ?? ["DATABASE_URL", "STRIPE_SECRET_KEY"];
  const names = options.names ?? {};
  const deps: DevDeps = {
    findConfig: async () => ({ config: CONFIG, configPath: "/repo/relic.toml", rootDir: "/repo" }),
    async collectRequiredKeys(input) {
      calls.collect.push({ rootDir: input.rootDir, scan: input.scan });
      const keys: CollectedKeys["keys"] = new Map(
        required.map((key) => [key, [{ file: ".env.example" }]]),
      );
      return { keys, sources: [{ type: "file", path: ".env.example", keys: required.length }] };
    },
    resolveProject: async (project) => project ?? "proj_1",
    async resolveProfile(name, environment) {
      return resolveProfile(
        CONFIG,
        name,
        environment ?? (name === "api" ? "local" : "development"),
      );
    },
    authMode: () => options.authMode ?? "session",
    hasSession: async () => true,
    async listSecretNames(request) {
      calls.names.push({
        environmentName: request.environmentName,
        folderName: request.folderName,
      });
      if (options.namesError) throw options.namesError;
      return names[request.folderName ?? ""] ?? [];
    },
    isInteractive: () => options.interactive ?? true,
    async confirm(message) {
      calls.confirms.push(message);
      return options.confirm ?? true;
    },
    accessRequest: async (input) => void calls.requests.push(input),
    run: async (command, input) => void calls.runs.push([command, input]),
    out: out.to,
    err: err.to,
    exit: (async (code: number) => void calls.exits.push(code)) as DevDeps["exit"],
  };
  return { calls, deps, output: () => [...calls.out, ...calls.err].join("\n") };
}

describe("relic dev readiness", () => {
  test("reports names only and exits 0 when ready", async () => {
    const { calls, deps, output } = setup({ names: { "": ["DATABASE_URL", "STRIPE_SECRET_KEY"] } });
    await dev([], {}, deps);
    expect(calls.names).toEqual([{ environmentName: "development", folderName: undefined }]);
    expect(calls.collect).toEqual([{ rootDir: "/repo", scan: undefined }]);
    expect(calls.exits).toEqual([DEV_EXIT.ready]);
    expect(calls.runs).toEqual([]);
    expect(output()).toContain("2/2 required keys present");
  });

  test("exits 1 with missing names and never runs the command", async () => {
    const { calls, deps } = setup({ names: { api: ["DATABASE_URL"] } });
    await dev(["npm", "run", "dev"], { folder: "api" }, deps);
    expect(calls.names).toEqual([{ environmentName: "development", folderName: "api" }]);
    expect(calls.runs).toEqual([]);
    expect(calls.exits).toEqual([DEV_EXIT.notReady]);
    expect(calls.err.join("\n")).toContain("STRIPE_SECRET_KEY");
  });

  test("prints metadata-only JSON", async () => {
    const { calls, deps } = setup({ required: ["A_KEY", "IGNORED_X", "PATH"], names: {} });
    await dev([], { json: true, scan: true }, deps);
    expect(calls.collect[0]?.scan).toEqual([]);
    const report = JSON.parse(calls.out.join(""));
    expect(report).toMatchObject({
      ok: false,
      projectId: "proj_1",
      environment: "development",
      ignored: ["IGNORED_X"],
      reserved: ["PATH"],
      missing: [{ name: "A_KEY", reason: "absent" }],
    });
    expect(calls.exits).toEqual([DEV_EXIT.notReady]);
  });

  test("restricts to development environments before any lookup", async () => {
    const { calls, deps } = setup();
    await dev([], { environment: "production", json: true }, deps);
    expect(JSON.parse(calls.out.join("")).error).toContain("development environments");
    expect(calls.collect).toEqual([]);
    expect(calls.names).toEqual([]);
    expect(calls.exits).toEqual([DEV_EXIT.failed]);
  });

  test("requires a personal session", async () => {
    const { calls, deps } = setup({ authMode: "service_token" });
    await dev([], {}, deps);
    expect(calls.names).toEqual([]);
    expect(calls.err.join("")).toContain("your own login");
    expect(calls.exits).toEqual([DEV_EXIT.failed]);
  });

  test("suggests a request when names cannot be listed", async () => {
    const { calls, deps } = setup({ namesError: new Error("Project not found") });
    await dev([], {}, deps);
    expect(calls.err.join("")).toContain("relic dev --request");
    expect(calls.exits).toEqual([DEV_EXIT.failed]);
  });

  test("checks each profile folder once using the pinned environment", async () => {
    const { calls, deps } = setup({ names: { database: ["URL"], "": ["STRIPE_SECRET_KEY"] } });
    await dev([], { profile: "api" }, deps);
    expect(calls.names).toEqual([
      { environmentName: "local", folderName: "database" },
      { environmentName: "local", folderName: undefined },
    ]);
    expect(calls.exits).toEqual([DEV_EXIT.ready]);
  });

  test("reports required names the profile does not map", async () => {
    const { calls, deps } = setup({ names: { database: ["URL"] } });
    await dev([], { profile: "worker", json: true }, deps);
    const report = JSON.parse(calls.out.join(""));
    expect(report.missing).toEqual([
      { name: "STRIPE_SECRET_KEY", source: null, reason: "unmapped", locations: [] },
    ]);
    expect(calls.exits).toEqual([DEV_EXIT.notReady]);
  });
});

describe("relic dev -- command", () => {
  test("runs the explicit argv with only the required keys", async () => {
    const { calls, deps } = setup({
      names: { database: ["URL", "OTHER"], "": ["STRIPE_SECRET_KEY"] },
    });
    await dev(["npm", "run", "dev"], { profile: "api" }, deps);
    expect(calls.exits).toEqual([]);
    expect(calls.runs).toEqual([
      [
        ["npm", "run", "dev"],
        {
          environment: "local",
          project: "proj_1",
          profile: {
            name: "api",
            environment: "local",
            bindings: [
              { key: "URL", folder: "database", as: "DATABASE_URL" },
              { key: "STRIPE_SECRET_KEY", as: "STRIPE_SECRET_KEY" },
            ],
          },
        },
      ],
    ]);
    expect(calls.runs[0]?.[1]).not.toHaveProperty("inheritEnv");
    expect(calls.out).toEqual([]);
    expect(calls.err).toEqual([expect.stringMatching(/^\S 2\/2 required keys present$/)]);
  });
});

describe("relic dev --request", () => {
  test("shows the exact selection and sends it after confirmation, without listing names", async () => {
    const { calls, deps } = setup();
    await dev([], { request: true, folder: "api" }, deps);
    expect(calls.names).toEqual([]);
    const shown = calls.out.join("\n");
    expect(calls.out).toEqual([
      "Project  proj_1",
      "Source   development/api",
      "Keys     DATABASE_URL, STRIPE_SECRET_KEY",
      "",
    ]);
    expect(shown).toContain("proj_1");
    expect(shown).toContain("development/api");
    expect(shown).toContain("DATABASE_URL, STRIPE_SECRET_KEY");
    expect(calls.requests).toEqual([
      {
        environment: "development",
        folder: "api",
        project: "proj_1",
        keys: "DATABASE_URL,STRIPE_SECRET_KEY",
      },
    ]);
    expect(calls.exits).toEqual([DEV_EXIT.ready]);
  });

  test("requests source names, not profile aliases", async () => {
    const { calls, deps } = setup({ required: ["DATABASE_URL"] });
    await dev([], { request: true, profile: "worker" }, deps);
    expect(calls.requests).toEqual([
      { environment: "development", folder: "database", project: "proj_1", keys: "URL" },
    ]);
  });

  test("sends nothing when declined", async () => {
    const { calls, deps } = setup({ confirm: false });
    await dev([], { request: true }, deps);
    expect(calls.confirms).toHaveLength(1);
    expect(calls.err.join("\n")).toEndWith(" Cancelled. Nothing was requested.");
    expect(calls.requests).toEqual([]);
    expect(calls.exits).toEqual([DEV_EXIT.notReady]);
  });

  test("needs an interactive terminal", async () => {
    const { calls, deps } = setup({ interactive: false });
    await dev([], { request: true }, deps);
    expect(calls.confirms).toEqual([]);
    expect(calls.requests).toEqual([]);
    expect(calls.exits).toEqual([DEV_EXIT.failed]);
  });

  test("refuses mixed folders and points to per-folder requests", async () => {
    const { calls, deps } = setup();
    await dev([], { request: true, profile: "api" }, deps);
    expect(calls.requests).toEqual([]);
    const message = calls.err.join("\n");
    expect(message).toContain("relic access request -e local -f database --keys URL");
    expect(message).toContain("relic access request -e local --keys STRIPE_SECRET_KEY");
    expect(calls.exits).toEqual([DEV_EXIT.failed]);
  });

  test("cannot be combined with a command or --json", async () => {
    for (const [command, options] of [
      [["npm"], { request: true }],
      [[], { request: true, json: true }],
    ] as Array<[string[], DevOptions]>) {
      const { calls, deps } = setup();
      await dev(command, options, deps);
      expect(calls.requests).toEqual([]);
      expect(calls.runs).toEqual([]);
      expect(calls.exits).toEqual([DEV_EXIT.failed]);
    }
  });
});

describe("registerDevCommands", () => {
  function parse(...argv: string[]) {
    const calls: Array<[string[], DevOptions]> = [];
    const program = new Command()
      .name("relic")
      .enablePositionalOptions()
      .exitOverride()
      .configureOutput({ writeErr: () => {}, writeOut: () => {} });
    registerDevCommands(program, async (command, options) => void calls.push([command, options]));
    return program.parseAsync(argv, { from: "user" }).then(() => calls);
  }

  test("parses options and passes the command through untouched", async () => {
    const calls = await parse(
      "dev",
      "--profile",
      "api",
      "--",
      "npm",
      "run",
      "dev",
      "--port",
      "3000",
    );
    expect(JSON.parse(JSON.stringify(calls))).toEqual([
      [["npm", "run", "dev", "--port", "3000"], { profile: "api" }],
    ]);
  });

  test("defaults to a names-only report", async () => {
    const calls = await parse("dev", "--scan", "src", "--json");
    expect(JSON.parse(JSON.stringify(calls))).toEqual([[[], { scan: ["src"], json: true }]]);
  });
});
