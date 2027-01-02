import { describe, expect, test } from "bun:test";
import type { PolicyVersion } from "./history";
import { type AgentRequest, suggestPolicy } from "./suggest";
import { parsePolicyText } from "./toml-edit";

const DAY = 24 * 60 * 60_000;
const NOW = 1_800_000_000_000;

const entry = (name: string, environment = "development", keys = ["A", "B"]) =>
  `[[agent.commands]]\ncommand = ["bun", "${name}"]\nenvironment = "${environment}"\nkeys = ${JSON.stringify(keys)}\n`;
const policy = (...entries: string[]) => parsePolicyText(`project_id = "p"\n${entries.join("\n")}`);
const since = (days: number, value: PolicyVersion["policy"]): PolicyVersion => ({
  from: NOW - days * DAY,
  policy: value,
});
const requests = (count: number, over: Partial<AgentRequest> = {}): AgentRequest[] =>
  Array.from({ length: count }, () => ({
    requestedAt: NOW - 2 * DAY,
    environment: "development",
    keys: ["A"],
    rule: 1,
    ...over,
  }));

describe("suggestPolicy", () => {
  const two = policy(entry("test"), entry("seed", "staging"));

  test("suggests an entry and keys that nobody asked for, with the counts", () => {
    const result = suggestPolicy(two, [since(90, two)], requests(25), NOW);
    expect(result.entries).toMatchObject([
      { entry: 1, requests: 25, unused: false, unusedKeys: ["B"] },
      { entry: 2, requests: 0, unused: true },
    ]);
    expect(result.unusedEnvironments).toEqual(["staging"]);
    expect(result.reduction).toEqual({ entries: [2], keys: [{ entry: 1, sources: ["B"] }] });
  });

  test("suggests nothing from too few requests, or from none", () => {
    for (const count of [0, 19]) {
      const result = suggestPolicy(two, [since(90, two)], requests(count), NOW);
      expect(result.reduction).toEqual({ entries: [], keys: [] });
      expect(result.entries.map(({ reason }) => reason)).toEqual(["few_requests", "few_requests"]);
    }
  });

  test("ignores requests before the window", () => {
    const old = requests(50, { requestedAt: NOW - 31 * DAY });
    expect(suggestPolicy(two, [since(90, two)], old, NOW)).toMatchObject({ requests: 0 });
  });

  test("keeps an entry, or a key, that is younger than the window", () => {
    const one = policy(entry("test", "development", ["A"]));
    const result = suggestPolicy(two, [since(90, one), since(10, two)], requests(25), NOW);
    expect(result.reduction).toEqual({ entries: [], keys: [] });
    expect(result.entries[1]!.reason).toBe("changed");
  });

  test("keeps everything when the history is shorter than the window", () => {
    const result = suggestPolicy(two, [since(5, two)], requests(25), NOW);
    expect(result.entries.map(({ reason }) => reason)).toEqual(["changed", "changed"]);
  });

  test("follows an entry whose position changed", () => {
    const before = policy(entry("seed"), entry("test"));
    const after = policy(entry("test"), entry("seed"));
    const versions = [since(90, before), since(12, after)];
    // Position 1 was "seed" 25 days ago. Read with the file of today, it would be "test".
    const result = suggestPolicy(
      after,
      versions,
      requests(25, { requestedAt: NOW - 25 * DAY, keys: ["A", "B"] }),
      NOW,
    );
    expect(result.entries).toMatchObject([
      { entry: 1, requests: 0, unused: true },
      { entry: 2, requests: 25, unused: false },
    ]);
  });

  test("counts a request near a change for both entries", () => {
    const before = policy(entry("seed"), entry("test"));
    const after = policy(entry("test"), entry("seed"));
    const versions = [since(90, before), since(3, after)];
    const result = suggestPolicy(after, versions, requests(25), NOW);
    expect(result.entries).toMatchObject([{ uncertain: 25 }, { uncertain: 25 }]);
    expect(result.reduction).toEqual({ entries: [], keys: [] });
  });

  test("counts a request that no version explains for its environment", () => {
    const stray = [...requests(25), ...requests(1, { rule: 9, environment: "Staging" })];
    const result = suggestPolicy(two, [since(90, two)], stray, NOW);
    expect(result.entries[1]).toMatchObject({ unused: false, uncertain: 1 });
  });

  test("a run that got every key uses every key", () => {
    const all = [...requests(25), ...requests(1, { keys: ["A", "B"] })];
    expect(suggestPolicy(two, [since(90, two)], all, NOW).entries[0]!.unusedKeys).toEqual([]);
    const unknown = [...requests(25), ...requests(1, { keys: null })];
    expect(suggestPolicy(two, [since(90, two)], unknown, NOW).entries[0]!.unusedKeys).toEqual([]);
  });

  test("never proposes to remove every key", () => {
    const other = requests(25, { keys: ["C"] });
    expect(suggestPolicy(two, [since(90, two)], other, NOW).entries[0]!.reason).toBe("in_use");
  });

  test("reports the keys of a profile without a change", () => {
    const profiled = parsePolicyText(
      `project_id = "p"\n[profiles.web]\nenvironment = "development"\n[profiles.web.keys]\nA = "A"\nX = "api/B"\n[[agent.commands]]\ncommand = ["a"]\nprofile = "web"\n`,
    );
    const result = suggestPolicy(profiled, [since(90, profiled)], requests(25), NOW);
    expect(result.entries[0]).toMatchObject({ profile: "web", unusedKeys: ["api/B"] });
    expect(result.reduction.keys).toEqual([]);
  });
});
