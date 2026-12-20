import { describe, expect, test } from "bun:test";
import {
  checkSelection,
  InvalidTargetError,
  isProfileName,
  quoteArg,
  runArgs,
  runCommandLine,
  shellArgs,
} from "../src/core/args";
import { secretNamesKey } from "../src/core/cli";
import { parseConfig, type ProfileDeclaration } from "../src/core/config";
import { readProfileSetting, resolveSettings } from "../src/core/profiles";

const CONFIG = `project_id = "proj_1"

[profiles.api]
environment = "development"

[profiles.api.keys]
DATABASE_URL = "database/URL"

[profiles.worker.keys]
POSTGRES_URL = "database/URL"
`;

const profiles = parseConfig(CONFIG)!.profiles;

describe("parseConfig", () => {
  test("reads profile names and pinned environments only", () => {
    expect([...profiles.entries()]).toEqual([
      ["api", { environment: "development" }],
      ["worker", {}],
    ]);
  });

  test("keeps configs without profiles working", () => {
    expect(parseConfig('project_id = "p"\n')).toEqual({ projectId: "p", profiles: new Map() });
  });

  test("skips non-table profiles and ignores a non-table profiles key", () => {
    const parsed = parseConfig('project_id = "p"\n[profiles]\nbad = "x"\n[profiles.ok]\n');
    expect([...parsed!.profiles.keys()]).toEqual(["ok"]);
    expect(parseConfig('project_id = "p"\nprofiles = ["api"]\n')!.profiles.size).toBe(0);
  });

  test("treats an empty or non-string environment as unpinned", () => {
    const parsed = parseConfig(
      'project_id = "p"\n[profiles.a]\nenvironment = ""\n[profiles.b]\nenvironment = 3\n',
    );
    expect(parsed!.profiles.get("a")).toEqual({});
    expect(parsed!.profiles.get("b")).toEqual({});
  });
});

describe("profile names", () => {
  test("accepts plain names", () => {
    for (const name of ["api", "worker-2", "API_v2", "0", "a".repeat(128)]) {
      expect(isProfileName(name)).toBe(true);
    }
  });

  test("rejects names that need quoting or look like flags", () => {
    for (const name of [
      "",
      "-x",
      "--personal",
      "_local",
      "constructor",
      "hasOwnProperty",
      "prototype",
      "a b",
      "a;b",
      "a&b",
      "%PATH%",
      "$(id)",
      "${input:profile}",
      "a\nb",
      "a".repeat(129),
    ]) {
      expect(isProfileName(name)).toBe(false);
      expect(() => checkSelection({ profile: name })).toThrow(InvalidTargetError);
    }
  });

  test("valid names pass through every shell quoting unchanged", () => {
    for (const kind of ["posix", "powershell", "cmd"] as const) {
      expect(quoteArg("worker-2", kind)).toBe("worker-2");
    }
  });
});

describe("checkSelection", () => {
  test("makes profile exclusive with folder and scope", () => {
    expect(() => checkSelection({ profile: "api", folder: "db" })).toThrow(InvalidTargetError);
    expect(() => checkSelection({ profile: "api", scope: "server" })).toThrow(InvalidTargetError);
    expect(() => checkSelection({ folder: "db", scope: "server" })).not.toThrow();
    expect(() => checkSelection({ profile: "api", folder: "" })).not.toThrow();
  });
});

describe("profile argv", () => {
  test("adds --profile alongside -e before the command", () => {
    expect(runArgs({ environment: "development", profile: "api" }, ["node", "index.js"])).toEqual([
      "run",
      "-e",
      "development",
      "--profile",
      "api",
      "--",
      "node",
      "index.js",
    ]);
  });

  test("keeps non-profile argv unchanged", () => {
    expect(runArgs({ environment: "dev", folder: "api" }, ["x"])).toEqual([
      "run",
      "-e",
      "dev",
      "-f",
      "api",
      "--",
      "x",
    ]);
    expect(runArgs({ environment: "dev" }, ["x"])).not.toContain("--profile");
  });

  test("refuses unsafe or conflicting profiles when building argv", () => {
    expect(() => runArgs({ environment: "dev", profile: "--personal" }, [])).toThrow(
      InvalidTargetError,
    );
    expect(() => runArgs({ environment: "dev", profile: "api", scope: "client" }, [])).toThrow(
      InvalidTargetError,
    );
    expect(() => runArgs({ environment: "dev", profile: "" }, [])).toThrow(InvalidTargetError);
  });

  test("never passes a profile to relic shell", () => {
    expect(() => shellArgs({ environment: "dev", profile: "api" })).toThrow(InvalidTargetError);
  });

  test("builds a typed command line with a profile", () => {
    expect(
      runCommandLine("relic", { environment: "dev", profile: "api" }, "npm test", "posix"),
    ).toBe("relic run -e dev --profile api -- npm test");
  });
});

describe("resolveSettings", () => {
  test("returns settings unchanged without a profile", () => {
    const settings = { environment: "prod", folder: "api", scope: "server" as const };
    expect(resolveSettings(settings, profiles)).toBe(settings);
    expect(resolveSettings({}, profiles)).toEqual({});
  });

  test("uses a pinned environment when none is given", () => {
    expect(resolveSettings({ profile: "api" }, profiles)).toEqual({
      environment: "development",
      profile: "api",
    });
    expect(resolveSettings({ profile: "api", environment: "" }, profiles)).toEqual({
      environment: "development",
      profile: "api",
    });
  });

  test("accepts a matching environment and rejects a different one", () => {
    expect(resolveSettings({ profile: "api", environment: "development" }, profiles)).toEqual({
      environment: "development",
      profile: "api",
    });
    expect(() => resolveSettings({ profile: "api", environment: "production" }, profiles)).toThrow(
      /pinned to the "development" environment/,
    );
    expect(resolveSettings({ profile: "api", environment: "Development" }, profiles)).toEqual({
      environment: "Development",
      profile: "api",
    });
  });

  test("leaves an unpinned profile's environment to the caller", () => {
    expect(resolveSettings({ profile: "worker" }, profiles)).toEqual({
      environment: undefined,
      profile: "worker",
    });
    expect(resolveSettings({ profile: "worker", environment: "staging" }, profiles)).toEqual({
      environment: "staging",
      profile: "worker",
    });
  });

  test("rejects undeclared profiles, including inherited property names", () => {
    expect(() => resolveSettings({ profile: "missing" }, profiles)).toThrow(/not declared/);
    const withInherited = parseConfig('project_id = "p"\n[profiles.constructor]\n')!.profiles;
    for (const name of ["constructor", "toString", "valueOf"]) {
      expect(() => resolveSettings({ profile: name }, withInherited)).toThrow(InvalidTargetError);
    }
    expect(() =>
      resolveSettings({ profile: "api" }, new Map<string, ProfileDeclaration>()),
    ).toThrow(/not declared/);
  });

  test("rejects a profile combined with folder or scope", () => {
    expect(() => resolveSettings({ profile: "worker", folder: "db" }, profiles)).toThrow(
      InvalidTargetError,
    );
  });
});

describe("readProfileSetting", () => {
  test("reads only an own, string profile", () => {
    expect(readProfileSetting({ profile: "api" })).toBe("api");
    expect(readProfileSetting({})).toBeUndefined();
    expect(readProfileSetting({ profile: undefined })).toBeUndefined();
    expect(readProfileSetting(Object.create({ profile: "api" }))).toBeUndefined();
  });

  test("rejects a present value that is not a string", () => {
    for (const profile of [null, 1, true, ["api"], { name: "api" }]) {
      expect(() => readProfileSetting({ profile })).toThrow(InvalidTargetError);
    }
  });
});

describe("secretNamesKey", () => {
  test("separates environments and profiles", () => {
    const keys = new Set([
      secretNamesKey("p", "development"),
      secretNamesKey("p", "development", "api"),
      secretNamesKey("p", "development", "worker"),
      secretNamesKey("p", "staging", "api"),
      secretNamesKey("p\0development", "api"),
    ]);
    expect(keys.size).toBe(5);
    expect(secretNamesKey("p", "development", undefined)).toBe(secretNamesKey("p", "development"));
  });
});
