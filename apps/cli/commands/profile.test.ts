import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { parse } from "smol-toml";
import type { RelicConfig } from "../lib/config";
import { parseProfiles } from "../lib/profiles";
import { type RecordedDelivery, writeReceipt } from "../lib/push/receipts";
import { capturePrinter } from "../lib/ui.capture";
import {
  buildProfileSuggestion,
  findDeclaredUsages,
  registerProfileCommands,
  renderDeliveries,
  renderProfileList,
  renderProfileSuggestion,
  renderWhere,
  toProfileListJson,
} from "./profile";

const TOML = `
project_id = "proj"

[profiles.api]
environment = "development"

[profiles.api.keys]
DATABASE_URL = "database/URL"
STRIPE_SECRET_KEY = "STRIPE_SECRET_KEY"

[profiles.worker.keys]
POSTGRES_URL = "database/URL"
`;

const profiles = parseProfiles(parse(TOML) as unknown as RelicConfig);

describe("profile list", () => {
  test("JSON lists names and locations only", () => {
    expect(toProfileListJson(profiles)).toEqual({
      profiles: [
        {
          name: "api",
          environment: "development",
          keys: [
            { as: "DATABASE_URL", source: "database/URL", folder: "database", key: "URL" },
            {
              as: "STRIPE_SECRET_KEY",
              source: "STRIPE_SECRET_KEY",
              folder: null,
              key: "STRIPE_SECRET_KEY",
            },
          ],
        },
        {
          name: "worker",
          environment: null,
          keys: [{ as: "POSTGRES_URL", source: "database/URL", folder: "database", key: "URL" }],
        },
      ],
    });
  });

  test("text output shows pins and unpinned profiles", () => {
    const { lines, to } = capturePrinter();
    renderProfileList(profiles, to);
    expect(lines).toEqual([
      "PROFILE  ENV          NAME               SOURCE",
      "api      development  DATABASE_URL       database/URL",
      "api      development  STRIPE_SECRET_KEY  STRIPE_SECRET_KEY",
      "worker   requires -e  POSTGRES_URL       database/URL",
    ]);
  });

  test("text output names the next step without profiles", () => {
    const { lines, to } = capturePrinter();
    renderProfileList([], to);
    expect(lines.join("\n")).toEndWith(
      " No profiles in relic.toml. Run relic profile suggest to draft one.",
    );
  });
});

describe("where", () => {
  test("finds a shared source under different output names", () => {
    expect(findDeclaredUsages(profiles, "database/URL")).toEqual([
      {
        profile: "api",
        environment: "development",
        as: "DATABASE_URL",
        source: "database/URL",
        matches: ["source"],
      },
      {
        profile: "worker",
        environment: null,
        as: "POSTGRES_URL",
        source: "database/URL",
        matches: ["source"],
      },
    ]);
  });

  test("matches folder names the way the backend does", () => {
    expect(findDeclaredUsages(profiles, "Database/URL")).toHaveLength(2);
  });

  test("matches output names and bare source keys", () => {
    expect(findDeclaredUsages(profiles, "POSTGRES_URL").map((u) => u.matches)).toEqual([
      ["output"],
    ]);
    expect(findDeclaredUsages(profiles, "URL").map((u) => u.profile)).toEqual(["api", "worker"]);
    expect(findDeclaredUsages(profiles, "STRIPE_SECRET_KEY")[0]?.matches).toEqual([
      "output",
      "source",
    ]);
  });

  test("a root key does not match a folder key", () => {
    expect(findDeclaredUsages(profiles, "other/URL")).toEqual([]);
  });

  test("rejects malformed queries", () => {
    expect(() => findDeclaredUsages(profiles, "a/b/C")).toThrow(/KEY or folder\/KEY/);
  });

  test("labels results as declared, not observed", () => {
    const { lines, to } = capturePrinter();
    renderWhere("database/URL", findDeclaredUsages(profiles, "database/URL"), to);
    expect(lines[0]).toBe("PROFILE  ENV          NAME          SOURCE");
    expect(lines).toContain("worker   requires -e  POSTGRES_URL  database/URL");
    expect(lines.at(-1)).toContain("not evidence of a deployment or runtime use");
  });

  test("says when no profile declares the key", () => {
    const { lines, to } = capturePrinter();
    renderWhere("NOPE", [], to);
    expect(lines).toEqual([
      expect.stringMatching(/^\S "NOPE" is not declared by any profile in relic\.toml$/),
    ]);
  });

  test("lists recorded pushes with where they went", () => {
    const delivery: RecordedDelivery = {
      recordedAt: "2026-01-02T03:04:05.000Z",
      status: "remove",
      output: "DATABASE_URL",
      source: null,
      target: "fly",
      destination: "shop",
      environment: "production",
      profile: null,
      matches: ["output"],
    };
    const { lines, to } = capturePrinter();
    renderDeliveries("DATABASE_URL", [delivery], to);
    expect(lines.slice(0, 3)).toEqual([
      "RECORDED                  STATUS   NAME          SOURCE  TARGET  DESTINATION  ENV         PROFILE",
      "2026-01-02T03:04:05.000Z  removed  DATABASE_URL  -       fly     shop         production  -",
      "",
    ]);
    expect(lines[3]).toContain("not an assertion of current remote state");
  });
});

describe("renderProfileSuggestion", () => {
  function render(name: string, ...required: string[]): string[] {
    const { lines, to } = capturePrinter();
    const suggestion = buildProfileSuggestion({
      name,
      required: new Map(required.map((key) => [key, [{ file: ".env.example" }]])),
      sources: [{ type: "file", path: ".env.example", keys: required.length }],
      profiles,
    });
    renderProfileSuggestion(suggestion, to);
    return lines;
  }

  test("prints a draft that can be copied as it is", () => {
    const lines = render("jobs", "REDIS_URL", "PATH");
    expect(lines[0]).toEndWith(' Drafted profile "jobs" with 1 key. Add this to relic.toml:');
    expect(lines).toContain("[profiles.jobs.keys]");
    expect(lines).toContain('REDIS_URL = "REDIS_URL"');
    expect(lines).toContain("Required keys from .env.example");
    expect(lines.at(-1)).toEndWith(" Skipped reserved names: PATH");
  });

  test("points at an existing profile, or says that nothing is missing", () => {
    expect(render("api", "REDIS_URL", "DATABASE_URL")[0]).toEndWith(
      ' Found 1 key to add to profile "api". Add this to [profiles.api.keys] in relic.toml:',
    );
    const done = render("api", "DATABASE_URL");
    expect(done[0]).toEndWith(' Nothing to add to profile "api"');
    expect(done).toContain("Already declared: DATABASE_URL");
  });
});

describe("buildProfileSuggestion", () => {
  const required = new Map([
    ["DATABASE_URL", [{ file: "src/db.ts", line: 3 }]],
    ["REDIS_URL", [{ file: ".env.example" }, { file: "src/q.ts", line: 9 }]],
    ["PATH", [{ file: "src/x.ts", line: 1 }]],
    ["NODE_ENV", [{ file: "src/x.ts", line: 2 }]],
  ]);

  test("drafts a new profile from required names, skipping reserved and ignored", () => {
    const suggestion = buildProfileSuggestion({
      name: "jobs",
      environment: "development",
      required,
      sources: [],
      profiles,
      isIgnored: (key) => key === "NODE_ENV",
    });
    expect(suggestion.keys.map((k) => k.name)).toEqual(["DATABASE_URL", "REDIS_URL"]);
    expect(suggestion.keys[1]?.locations).toEqual([".env.example", "src/q.ts:9"]);
    expect(suggestion.skipped).toEqual([{ name: "PATH", reason: "reserved" }]);
    expect(parse(suggestion.toml)).toEqual({
      profiles: {
        jobs: {
          environment: "development",
          keys: { DATABASE_URL: "DATABASE_URL", REDIS_URL: "REDIS_URL" },
        },
      },
    });
  });

  test("only proposes missing entries for an existing profile", () => {
    const suggestion = buildProfileSuggestion({ name: "api", required, sources: [], profiles });
    expect(suggestion.exists).toBe(true);
    expect(suggestion.declared).toEqual(["DATABASE_URL"]);
    expect(parse(suggestion.toml)).toEqual({ NODE_ENV: "NODE_ENV", REDIS_URL: "REDIS_URL" });
  });

  test("rejects invalid names without echoing them", () => {
    expect(() =>
      buildProfileSuggestion({ name: "sk live", required, sources: [], profiles }),
    ).toThrow(/Profile name/);
    expect(() =>
      buildProfileSuggestion({ name: "a", environment: " x", required, sources: [], profiles }),
    ).toThrow(/--environment/);
  });
});

// Other suites replace ../lib/config with a global mock.module, so the CLI runs in a child process.
async function runCli(
  files: Record<string, string>,
  args: string[],
  fixture: { user?: string; env?: Record<string, string>; session?: object } = {},
): Promise<{ exitCode: number; stdout: string; json: unknown }> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "relic-profile-cmd-")));
  const dir = join(home, "workspace");
  try {
    await mkdir(dir);
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), content);
    }
    if (fixture.session) {
      // Linux and macOS read the first path, Windows the second.
      for (const config of [join(home, ".config", "relic"), join(home, "relic")]) {
        await mkdir(config, { recursive: true });
        await writeFile(join(config, "session.json"), JSON.stringify(fixture.session));
      }
    }
    if (fixture.user) {
      const scope = { userId: "alice", projectId: "proj" };
      const common = { environment: "staging", target: "fly" as const, destination: "web" };
      writeReceipt(home, scope, {
        ...common,
        recordedAt: Date.now() - 1000,
        profile: "previous",
        entries: [{ output: "DATABASE_URL", key: "URL", folder: "database", status: "upsert" }],
      });
      writeReceipt(home, scope, {
        ...common,
        recordedAt: Date.now(),
        profile: null,
        entries: [{ output: "DATABASE_URL", key: null, folder: null, status: "remove" }],
      });
    }
    const script = `
      globalThis.fetch = async () => { throw new Error("No network in command tests"); };
      const { Command } = await import(${JSON.stringify(Bun.resolveSync("commander", import.meta.dir))});
      const { registerProfileCommands } = await import(${JSON.stringify(join(import.meta.dir, "profile.ts"))});
      const program = new Command();
      registerProfileCommands(program, process.env.FIXTURE_USER ? {
        currentUserId: async () => process.env.FIXTURE_USER,
        receiptsDir: async () => process.env.HOME,
      } : undefined);
      await program.parseAsync(JSON.parse(process.env.PROFILE_ARGS), { from: "user" });
    `;
    const child = Bun.spawnSync([process.execPath, "--no-install", "--no-env-file", "-e", script], {
      cwd: dir,
      env: {
        HOME: home,
        APPDATA: home,
        USERPROFILE: home,
        RELIC_TELEMETRY: "false",
        PROFILE_ARGS: JSON.stringify(args),
        FIXTURE_USER: fixture.user,
        ...fixture.env,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = child.stdout.toString();
    let json: unknown = null;
    try {
      json = JSON.parse(stdout);
    } catch {
      // text output
    }
    return { exitCode: child.exitCode ?? 1, stdout, json };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

const PROJECT_FILES = {
  "relic.toml": TOML,
  ".env.example": "DATABASE_URL=\nSENTRY_DSN=\n",
  "src/app.ts": "const k = process.env.QUEUE_TOKEN;\n",
};

describe("registerProfileCommands", () => {
  test("registers profile list, profile suggest, and where", () => {
    const root = new Command();
    registerProfileCommands(root);
    const profile = root.commands.find((c) => c.name() === "profile");
    expect(profile?.commands.map((c) => c.name())).toEqual(["list", "suggest"]);
    expect(root.commands.find((c) => c.name() === "where")?.registeredArguments[0]?.name()).toBe(
      "key",
    );
  });

  test("profile list --json reads relic.toml without a session", async () => {
    const { exitCode, json } = await runCli(PROJECT_FILES, ["profile", "list", "--json"]);
    expect(exitCode).toBe(0);
    expect((json as { profiles: Array<{ name: string }> }).profiles.map((p) => p.name)).toEqual([
      "api",
      "worker",
    ]);
  });

  test("profile list reports a missing relic.toml and invalid profiles", async () => {
    const missing = await runCli({}, ["profile", "list", "--json"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.json).toMatchObject({ error: { code: "no_config" } });

    const invalid = await runCli(
      { "relic.toml": 'project_id = "p"\n[profiles.api.keys]\nA = "sk_live_value/x/y"\n' },
      ["profile", "list", "--json"],
    );
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stdout).not.toContain("sk_live_value");
  });

  test("where --json reports declared usages", async () => {
    const { exitCode, json } = await runCli(PROJECT_FILES, ["where", "database/URL", "--json"]);
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ key: "database/URL", declared: true });
    expect((json as { usages: unknown[] }).usages).toHaveLength(2);
    expect(json).not.toHaveProperty("deployments");
  });

  test("where --help explains the opt-in and its login requirement", async () => {
    const { stdout } = await runCli({}, ["where", "--help"]);
    expect(stdout).toContain("--deployments");
    expect(stdout).toContain("--record-receipt");
    expect(stdout).toContain("login");
  });

  test.skipIf(process.platform === "win32")(
    "where --deployments finds pushes and removals without profiles",
    async () => {
      const args = ["where", "DATABASE_URL", "--deployments", "--json"];
      const files = { "relic.toml": 'project_id = "proj"' };
      const { exitCode, json } = await runCli(files, args, { user: "alice" });
      expect(exitCode).toBe(0);
      expect(json).toMatchObject({
        declared: false,
        usages: [],
        deployments: {
          recorded: true,
          projectId: "proj",
          note: expect.stringContaining("not an assertion"),
          deliveries: [
            { status: "remove", target: "fly", output: "DATABASE_URL", source: null },
            { status: "upsert", profile: "previous", source: "database/URL", matches: ["output"] },
          ],
        },
      });
      const other = await runCli(files, args, { user: "bob" });
      expect(other.exitCode).toBe(1);
      expect(other.json).toMatchObject({ deployments: { recorded: false, deliveries: [] } });
      const text = await runCli({}, args.slice(0, -1), {
        user: "alice",
        env: { RELIC_PROJECT_ID: "proj" },
      });
      expect(text.stdout).toContain("removed");
      expect(text.stdout).toContain("Local history");
    },
  );

  test.skipIf(process.platform === "win32")(
    "where keeps current declarations separate from historical aliases",
    async () => {
      const result = await runCli(
        PROJECT_FILES,
        ["where", "Database/URL", "--deployments", "--json"],
        { user: "alice" },
      );
      expect(result.json).toMatchObject({
        declared: true,
        usages: [{ profile: "api" }, { profile: "worker" }],
        deployments: {
          deliveries: [{ profile: "previous", output: "DATABASE_URL", matches: ["source"] }],
        },
      });
    },
  );

  test("where --deployments requires an unambiguous project and a local login", async () => {
    const args = ["where", "URL", "--deployments", "--json"];
    expect((await runCli({}, args)).json).toMatchObject({ error: { code: "no_config" } });
    expect((await runCli(PROJECT_FILES, args)).json).toMatchObject({
      error: { code: "not_logged_in" },
    });
    for (const name of ["RELIC_PROJECT_ID", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN", "CI"]) {
      const result = await runCli(PROJECT_FILES, args, { env: { [name]: "fixture" } });
      expect(result.json).toMatchObject({ error: { code: "invalid_option" } });
      expect(result.stdout).not.toContain("fixture");
    }
  });

  test("where --deployments tells an unreachable server from a missing login", async () => {
    // Every fetch in the child process throws.
    const session = { sessionToken: "fixture", expiresAt: Date.now() + 3_600_000 };
    const { exitCode, json } = await runCli(
      PROJECT_FILES,
      ["where", "URL", "--deployments", "--json"],
      { session },
    );
    expect(exitCode).toBe(1);
    expect(json).toEqual({
      error: { code: "network", message: "Couldn't reach Relic (network error)." },
    });
  });

  test("where exits 1 for undeclared or malformed keys", async () => {
    const undeclared = await runCli(PROJECT_FILES, ["where", "NOPE", "--json"]);
    expect(undeclared.exitCode).toBe(1);
    expect(undeclared.json).toMatchObject({ declared: false, usages: [] });

    const malformed = await runCli(PROJECT_FILES, ["where", "a/b/C", "--json"]);
    expect(malformed.exitCode).toBe(1);
    expect(malformed.json).toMatchObject({ error: { code: "invalid_option" } });
  });

  test("profile suggest --json uses templates and the source scanner", async () => {
    const { exitCode, json } = await runCli(PROJECT_FILES, [
      "profile",
      "suggest",
      "jobs",
      "--json",
    ]);
    expect(exitCode).toBe(0);
    const suggestion = json as { keys: Array<{ name: string }>; sources: Array<{ type: string }> };
    expect(suggestion.keys.map((k) => k.name)).toEqual([
      "DATABASE_URL",
      "QUEUE_TOKEN",
      "SENTRY_DSN",
    ]);
    expect(suggestion.sources.map((s) => s.type)).toEqual(["file", "scan"]);
  });

  test("profile suggest honours [check] ignore", async () => {
    const { json } = await runCli(
      { ...PROJECT_FILES, "relic.toml": 'project_id = "proj"\n\n[check]\nignore = ["SENTRY_*"]\n' },
      ["profile", "suggest", "jobs", "--json"],
    );
    expect((json as { keys: Array<{ name: string }> }).keys.map((k) => k.name)).toEqual([
      "DATABASE_URL",
      "QUEUE_TOKEN",
    ]);
  });
});
