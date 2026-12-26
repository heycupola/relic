import { describe, expect, test } from "bun:test";
import type { CollectedKeys } from "./check";
import { loadProfileSecrets } from "./delivery";
import {
  buildDevReport,
  type DevReport,
  planDev,
  renderDevReport,
  sourceFolders,
  toRunProfile,
} from "./dev";
import type { ResolvedProfile } from "./profiles";
import { capturePrinter } from "./ui.capture";

function render(report: DevReport): string[] {
  const { lines, to } = capturePrinter();
  renderDevReport(report, to);
  return lines;
}

function collected(...names: string[]): CollectedKeys {
  return {
    keys: new Map(names.map((name, i) => [name, [{ file: ".env.example", line: i + 1 }]])),
    sources: [{ type: "file", path: ".env.example", keys: names.length }],
  };
}

const base = { projectId: "proj_1", environment: "development", isIgnored: () => false };

const profile: ResolvedProfile = {
  name: "api",
  environment: "development",
  bindings: [
    { key: "URL", folder: "database", as: "DATABASE_URL" },
    { key: "STRIPE_SECRET_KEY", as: "STRIPE_SECRET_KEY" },
    { key: "UNUSED", folder: "other", as: "NOT_REQUIRED" },
  ],
};

describe("planDev", () => {
  test("maps required names to one location without a profile", () => {
    const plan = planDev({ ...base, collected: collected("B_KEY", "A_KEY"), folder: "api" });
    expect(plan.required.map((r) => [r.name, r.key, r.folder])).toEqual([
      ["A_KEY", "A_KEY", "api"],
      ["B_KEY", "B_KEY", "api"],
    ]);
    expect(sourceFolders(plan)).toEqual(["api"]);
  });

  test("resolves aliases through the profile and only keeps required outputs", () => {
    const plan = planDev({
      ...base,
      collected: collected("DATABASE_URL", "STRIPE_SECRET_KEY", "REDIS_URL"),
      profile,
    });
    expect(plan.required.map((r) => [r.name, r.key, r.folder])).toEqual([
      ["DATABASE_URL", "URL", "database"],
      ["STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY", undefined],
    ]);
    expect(plan.unmapped).toEqual(["REDIS_URL"]);
    expect(sourceFolders(plan)).toEqual(["database", undefined]);
  });

  test("drops ignored and reserved names", () => {
    const plan = planDev({
      ...base,
      collected: collected("NODE_OPTIONS", "RELIC_API_KEY", "SKIP_ME", "KEEP"),
      isIgnored: (key) => key.startsWith("SKIP"),
    });
    expect(plan.required.map((r) => r.name)).toEqual(["KEEP"]);
    expect(plan.reserved).toEqual(["NODE_OPTIONS", "RELIC_API_KEY"]);
    expect(plan.ignored).toEqual(["SKIP_ME"]);
  });

  test("requires a non-empty key set", () => {
    expect(() => planDev({ ...base, collected: { keys: new Map(), sources: [] } })).toThrow(
      "No required keys found",
    );
    expect(() => planDev({ ...base, collected: collected("PATH") })).toThrow(
      "No required keys left",
    );
  });
});

describe("toRunProfile", () => {
  test("projects exactly the required keys", () => {
    const plan = planDev({ ...base, collected: collected("DATABASE_URL"), profile });
    expect(toRunProfile(plan)).toEqual({
      name: "api",
      environment: "development",
      bindings: [{ key: "URL", folder: "database", as: "DATABASE_URL" }],
    });
    const root = planDev({ ...base, collected: collected("A_KEY") });
    expect(toRunProfile(root).bindings).toEqual([{ key: "A_KEY", as: "A_KEY" }]);
  });

  test("delivers the selection, never the rest of a folder", async () => {
    const plan = planDev({ ...base, collected: collected("DATABASE_URL"), profile });
    const selections: Array<[string | undefined, string[]]> = [];
    const result = await loadProfileSecrets(toRunProfile(plan), async (source, selection) => {
      selections.push([source.folder, [...(selection?.keys ?? [])]]);
      return { secrets: { URL: "synthetic-url", EXTRA: "synthetic-extra" }, count: 2 };
    });
    expect(selections).toEqual([["database", ["URL"]]]);
    expect(result.secrets).toEqual({ DATABASE_URL: "synthetic-url" });
  });
});

describe("buildDevReport", () => {
  test("reports missing and unmapped names per source folder", () => {
    const plan = planDev({
      ...base,
      collected: collected("DATABASE_URL", "STRIPE_SECRET_KEY", "REDIS_URL"),
      profile,
    });
    const report = buildDevReport(
      plan,
      new Map([
        ["database", new Set(["URL"])],
        [undefined, new Set(["OTHER"])],
      ]),
    );
    expect(report.ok).toBe(false);
    expect(report.present).toBe(1);
    expect(report.required).toBe(3);
    expect(report.missing).toEqual([
      {
        name: "STRIPE_SECRET_KEY",
        source: "STRIPE_SECRET_KEY",
        reason: "absent",
        locations: [".env.example:2"],
      },
      { name: "REDIS_URL", source: null, reason: "unmapped", locations: [] },
    ]);
    expect(render(report)).toEqual([
      "KEY                STATUS              SOURCE             REQUIRED BY",
      "STRIPE_SECRET_KEY  missing             STRIPE_SECRET_KEY  .env.example:2",
      "REDIS_URL          not in profile api  -",
      "",
      expect.stringMatching(/^\S "development": 1\/3 required keys present$/),
      "  Profile api (output names)",
      "  Required keys from .env.example",
      "",
      "Ask a project owner to add the missing keys. If you are not a member yet, run relic dev --request.",
      "Map the names in [profiles.api.keys] in relic.toml.",
    ]);
  });

  test("is ready when every source key exists", () => {
    const plan = planDev({ ...base, collected: collected("A_KEY") });
    const report = buildDevReport(plan, new Map([[undefined, new Set(["A_KEY", "B_KEY"])]]));
    expect(report.ok).toBe(true);
    expect(render(report)).toEqual([
      expect.stringMatching(/^\S "development": 1\/1 required keys present$/),
      "  Required keys from .env.example",
      "",
      "Run relic dev -- <command> to start a command with these keys.",
    ]);
  });
});
