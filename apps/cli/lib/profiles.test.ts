import { describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import type { RelicConfig } from "./config";
import {
  isSafeOutputKey,
  type Profile,
  ProfileError,
  parseBindingPath,
  parseProfiles,
  projectProfile,
  readProfile,
  resolveProfile,
} from "./profiles";

const SPEC_TOML = `
project_id = "your-project-id"

[profiles.api]
environment = "development"

[profiles.api.keys]
DATABASE_URL = "database/URL"
STRIPE_SECRET_KEY = "STRIPE_SECRET_KEY"

[profiles.worker.keys]
POSTGRES_URL = "database/URL"
`;

function toml(content: string): RelicConfig {
  return parse(content) as unknown as RelicConfig;
}

function withProfiles(profiles: unknown): RelicConfig {
  return { project_id: "p", profiles };
}

function errorOf(fn: () => unknown): Error {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected an error");
}

describe("parseProfiles", () => {
  test("parses the documented example in declaration order", () => {
    expect(parseProfiles(toml(SPEC_TOML))).toEqual([
      {
        name: "api",
        environment: "development",
        bindings: [
          { key: "URL", folder: "database", as: "DATABASE_URL" },
          { key: "STRIPE_SECRET_KEY", as: "STRIPE_SECRET_KEY" },
        ],
      },
      { name: "worker", bindings: [{ key: "URL", folder: "database", as: "POSTGRES_URL" }] },
    ]);
  });

  test("returns no profiles when the table is absent", () => {
    expect(parseProfiles({ project_id: "p" })).toEqual([]);
  });

  test("allows one source under several output names", () => {
    const [profile] = parseProfiles(withProfiles({ api: { keys: { A: "db/URL", B: "db/URL" } } }));
    expect(profile?.bindings.map((b) => b.as)).toEqual(["A", "B"]);
  });

  test.each([
    ["profiles is not a table", ["a"], "[profiles] must be a table"],
    ["profile is not a table", { api: "x" }, "[profiles.api] must be a table"],
    ["unknown field", { api: { keys: { A: "A" }, folder: "db" } }, '"folder"'],
    ["missing keys", { api: { environment: "dev" } }, "[profiles.api.keys] must be a table"],
    ["empty keys", { api: { keys: {} } }, "at least one key"],
    ["empty environment", { api: { environment: "", keys: { A: "A" } } }, "environment"],
    ["padded environment", { api: { environment: " dev", keys: { A: "A" } } }, "environment"],
    ["non-string path", { api: { keys: { A: 1 } } }, "keys.A must be a string"],
    ["empty path", { api: { keys: { A: "" } } }, "keys.A"],
    ["wildcard", { api: { keys: { A: "db/*" } } }, "keys.A"],
    ["nested path", { api: { keys: { A: "a/b/KEY" } } }, "keys.A"],
    ["root-relative path", { api: { keys: { A: "/KEY" } } }, "keys.A"],
    ["trailing slash", { api: { keys: { A: "db/" } } }, "keys.A"],
    ["invalid output name", { api: { keys: { "1A": "A" } } }, "not a valid environment variable"],
    ["case conflict", { api: { keys: { Token: "A", TOKEN: "B" } } }, "differ only by case"],
    ["profile case conflict", { api: { keys: { A: "A" } }, API: { keys: { A: "A" } } }, "case"],
    ["invalid profile name", { "a b": { keys: { A: "A" } } }, "invalid profile name"],
    ["prototype profile name", { constructor: { keys: { A: "A" } } }, "invalid profile name"],
    ["folder spellings", { api: { keys: { A: "DB/A", B: "db/B" } } }, "same folder"],
  ])("rejects %s", (_label, profiles, message) => {
    const err = errorOf(() => parseProfiles(withProfiles(profiles)));
    expect(err).toBeInstanceOf(ProfileError);
    expect(err.message).toContain(message);
  });

  test.each([
    "PATH",
    "Path",
    "RELIC_API_KEY",
    "relic_x",
    "LD_PRELOAD",
    "DYLD_INSERT_LIBRARIES",
    "NODE_OPTIONS",
    "__proto__",
    "constructor",
    "toString",
  ])("rejects reserved output %s", (name) => {
    const err = errorOf(() => parseProfiles(withProfiles({ api: { keys: { [name]: "A" } } })));
    expect(err.message).toContain("reserved");
  });

  test("never echoes invalid values", () => {
    const secret = "sk_live_supersecretvalue";
    for (const profiles of [
      { api: { keys: { A: secret.replace("_", "/") + "/x" } } },
      { api: { keys: { A: `${secret} ` } } },
      { api: { environment: `${secret}\n`, keys: { A: "A" } } },
      { api: { keys: { [`${secret}-x`]: "A" } } },
      { [`${secret} x`]: { keys: { A: "A" } } },
      { api: { keys: { A: "A" }, [`${secret}.x`]: 1 } },
    ]) {
      expect(errorOf(() => parseProfiles(withProfiles(profiles))).message).not.toContain(
        "supersecret",
      );
    }
  });

  test("ignores inherited properties", () => {
    const inherited = Object.create({ evil: { keys: { A: "A" } } });
    inherited.api = Object.assign(Object.create({ environment: "production" }), {
      keys: Object.assign(Object.create({ INJECTED: "X" }), { A: "A" }),
    });
    expect(parseProfiles(withProfiles(inherited))).toEqual([
      { name: "api", bindings: [{ key: "A", as: "A" }] },
    ]);
  });

  test("rejects prototype keys parsed from TOML", () => {
    const err = errorOf(() =>
      parseProfiles(toml('project_id = "p"\n[profiles.api.keys]\n__proto__ = "A"\n')),
    );
    expect(err.message).toContain("reserved");
  });
});

describe("isSafeOutputKey", () => {
  test("accepts ordinary names", () => {
    for (const name of ["DATABASE_URL", "api_key", "_PRIVATE", "PATH_PREFIX", "RELICS"]) {
      expect(isSafeOutputKey(name)).toBe(true);
    }
  });

  test("rejects loader and relic variables", () => {
    for (const name of [
      "PATH",
      "path",
      "RELIC_PROJECT_ID",
      "_RELIC_VERSION",
      "LD_LIBRARY_PATH",
      "BASH_ENV",
      "BASH_FUNC_x%%",
      "PYTHONPATH",
      "",
      "A-B",
      "1A",
    ]) {
      expect(isSafeOutputKey(name)).toBe(false);
    }
  });
});

describe("parseBindingPath", () => {
  test("accepts KEY and folder/KEY", () => {
    expect(parseBindingPath("KEY")).toEqual({ key: "KEY" });
    expect(parseBindingPath("my folder/KEY")).toEqual({ key: "KEY", folder: "my folder" });
  });

  test("rejects ambiguous forms", () => {
    for (const path of ["", "/", "a/", "/A", "a//A", "a/b/A", "*", "a/*", " a/A", "a /A", 7]) {
      expect(parseBindingPath(path)).toBeNull();
    }
  });
});

describe("resolveProfile", () => {
  const config = toml(SPEC_TOML);

  test("uses the pinned environment", () => {
    expect(resolveProfile(config, "api").environment).toBe("development");
    expect(resolveProfile(config, "api", "development").environment).toBe("development");
    expect(resolveProfile(config, "api", "Development").environment).toBe("development");
  });

  test("rejects a different -e for a pinned profile", () => {
    expect(() => resolveProfile(config, "api", "production")).toThrow(/pinned to environment/);
  });

  test("requires -e for an unpinned profile", () => {
    expect(() => resolveProfile(config, "worker")).toThrow(/pass -e/);
    expect(resolveProfile(config, "worker", "staging")).toMatchObject({
      name: "worker",
      environment: "staging",
    });
  });

  test("rejects an empty -e", () => {
    expect(() => resolveProfile(config, "worker", "")).toThrow(/environment/);
  });

  test("never falls back to another profile or an implicit one", () => {
    expect(() => resolveProfile(config, "API")).toThrow(/not defined/);
    expect(() => resolveProfile({ project_id: "p" }, "default", "dev")).toThrow(/not defined/);
    expect(() => resolveProfile(undefined, "api")).toThrow(/No relic.toml/);
    expect(() => resolveProfile(config, "__proto__")).toThrow(/Invalid profile name/);
  });
});

describe("projectProfile", () => {
  const profile: Profile = {
    name: "api",
    environment: "development",
    bindings: [
      { key: "URL", folder: "database", as: "DATABASE_URL" },
      { key: "STRIPE", as: "STRIPE_SECRET_KEY" },
      { key: "URL", folder: "database", as: "POSTGRES_URL" },
      { key: "TOKEN", folder: "queue", as: "QUEUE_TOKEN" },
      { key: "EMPTY", as: "EMPTY" },
    ],
  };

  const store: Record<string, Record<string, string>> = {
    "": { STRIPE: "sk", EMPTY: "", URL: "root-url", EXTRA: "nope" },
    database: { URL: "pg://", OTHER: "nope" },
    queue: { TOKEN: "q" },
  };

  function fetcher(calls: Array<string | undefined>, data = store) {
    return async (folder?: string) => {
      calls.push(folder);
      return new Map(Object.entries(data[folder ?? ""] ?? {}));
    };
  }

  test("returns only the projection, with aliases and empty strings", async () => {
    const calls: Array<string | undefined> = [];
    const result = await projectProfile(profile, fetcher(calls));
    expect(result).toEqual({
      DATABASE_URL: "pg://",
      STRIPE_SECRET_KEY: "sk",
      POSTGRES_URL: "pg://",
      QUEUE_TOKEN: "q",
      EMPTY: "",
    });
    expect(Object.keys(result)).toEqual([
      "DATABASE_URL",
      "STRIPE_SECRET_KEY",
      "POSTGRES_URL",
      "QUEUE_TOKEN",
      "EMPTY",
    ]);
    expect(calls).toEqual(["database", undefined, "queue"]);
  });

  test("fails the whole projection when any source is missing, without root fallback", async () => {
    const data = { ...store, database: { OTHER: "nope" }, queue: {} };
    const err = await projectProfile(profile, fetcher([], data)).catch((e: Error) => e);
    expect(err).toBeInstanceOf(ProfileError);
    expect((err as Error).message).toBe(
      'Profile "api" is missing sources in development: database/URL, queue/TOKEN',
    );
    expect((err as Error).message).not.toContain("root-url");
  });

  test("does not treat inherited map-like names as present", async () => {
    const err = await projectProfile(
      { name: "p", bindings: [{ key: "constructor", as: "X" }] },
      async () => new Map(),
    ).catch((e: Error) => e);
    expect((err as Error).message).toContain("missing a source");
  });

  test("propagates folder fetch errors", async () => {
    const err = await projectProfile(profile, async (folder) => {
      if (folder === "queue") throw new Error("folder not found");
      return new Map(Object.entries(store[folder ?? ""] ?? {}));
    }).catch((e: Error) => e);
    expect((err as Error).message).toBe("folder not found");
  });

  test("rechecks hand-built profiles", async () => {
    const fetch = async () => new Map([["A", "1"]]);
    await expect(
      projectProfile({ name: "p", bindings: [{ key: "A", as: "PATH" }] }, fetch),
    ).rejects.toThrow(/reserved/);
    await expect(
      projectProfile(
        {
          name: "p",
          bindings: [
            { key: "A", as: "x" },
            { key: "A", as: "X" },
          ],
        },
        fetch,
      ),
    ).rejects.toThrow(/more than once/);
    await expect(
      projectProfile({ name: "p", bindings: [{ key: "A", folder: "a/b", as: "X" }] }, fetch),
    ).rejects.toThrow(/invalid source/);
  });
});

// Other suites replace ./config with a global mock.module, so readProfile runs in a child process.
async function readProfileInChild(
  relicToml: string,
  cases: Array<{ options: Parameters<typeof readProfile>[0]; envProject?: string }>,
): Promise<Array<{ profile?: Awaited<ReturnType<typeof readProfile>>; error?: string }>> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "relic-profiles-")));
  try {
    await writeFile(join(dir, "relic.toml"), relicToml);
    const script = `
      const { readProfile } = await import(${JSON.stringify(join(import.meta.dir, "profiles.ts"))});
      const results = [];
      for (const { options, envProject } of JSON.parse(process.env.PROFILE_CASES)) {
        if (envProject === undefined) delete process.env.RELIC_PROJECT_ID;
        else process.env.RELIC_PROJECT_ID = envProject;
        try {
          results.push({ profile: await readProfile(options) });
        } catch (err) {
          results.push({ error: err.message });
        }
      }
      console.log(JSON.stringify(results));
    `;
    const { RELIC_PROJECT_ID: _, ...env } = process.env;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      cwd: dir,
      env: { ...env, PROFILE_CASES: JSON.stringify(cases) },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (child.exitCode !== 0) throw new Error(child.stderr.toString());
    return JSON.parse(child.stdout.toString());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("readProfile", () => {
  test("resolves from relic.toml and rejects project, pin and filter conflicts", async () => {
    const results = await readProfileInChild(SPEC_TOML, [
      { options: { profile: "api", project: "your-project-id" } },
      { options: { profile: "api" }, envProject: "your-project-id" },
      { options: { profile: "api", project: "other" } },
      { options: { profile: "api" }, envProject: "other" },
      { options: { profile: "api", project: "your-project-id" }, envProject: "other" },
      { options: { profile: "api", folder: "database" } },
      { options: { profile: "api", scope: "server" } },
      { options: { profile: "api", environment: "production" } },
      { options: { profile: "worker" } },
      { options: { profile: "worker", environment: "staging" } },
    ]);

    expect(results[0]?.profile).toMatchObject({ name: "api", environment: "development" });
    expect(results[0]?.profile?.bindings).toHaveLength(2);
    expect(results[1]?.profile?.name).toBe("api");
    expect(results.slice(2).map((r) => r.error ?? null)).toEqual([
      expect.stringContaining("--project does not match"),
      expect.stringContaining("RELIC_PROJECT_ID does not match"),
      expect.stringContaining("RELIC_PROJECT_ID does not match"),
      expect.stringContaining("--folder"),
      expect.stringContaining("--scope"),
      expect.stringContaining("pinned"),
      expect.stringContaining("pass -e"),
      null,
    ]);
    expect(results[9]?.profile?.environment).toBe("staging");
  });

  test("requires project_id", async () => {
    const [result] = await readProfileInChild('[profiles.api.keys]\nA = "A"\n', [
      { options: { profile: "api", environment: "dev" } },
    ]);
    expect(result?.error).toContain("project_id");
  });
});
