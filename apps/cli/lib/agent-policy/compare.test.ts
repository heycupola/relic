import { describe, expect, test } from "bun:test";
import { comparePolicies, type WideningKind } from "./compare";

const ENTRY = `[[agent.commands]]
command = ["bun", "test", "--token=fake-4821"]
environment = "development"
keys = ["DATABASE_URL", "api/TOKEN"]
lease = "15m"
`;
const BASE = `project_id = "p1"\n\n${ENTRY}`;
const compare = (after: string | null, before: string | null = BASE) =>
  comparePolicies(
    new Map(before === null ? [] : [["relic.toml", before]]),
    new Map(after === null ? [] : [["relic.toml", after]]),
  );
const kinds = (...args: Parameters<typeof compare>) =>
  compare(...args).widenings.map(({ kind }) => kind);

describe("comparePolicies", () => {
  test("finds each way to let an agent do more", () => {
    const cases: Array<[string, string, WideningKind[]]> = [
      ["environment", BASE.replace('"development"', '"production"'), ["environment_changed"]],
      ["key", BASE.replace('["DATABASE_URL",', '["DATABASE_URL", "STRIPE_KEY",'), ["keys_added"]],
      ["folder", BASE.replace("api/TOKEN", "web/TOKEN"), ["keys_added"]],
      ["no lease", BASE.replace('lease = "15m"\n', ""), ["lease_removed"]],
      ["longer lease", BASE.replace("15m", "2h"), ["lease_longer"]],
      ["output", `${BASE}output = "redacted-tail"\n`, ["output_added"]],
      ["project", BASE.replace("p1", "p2"), ["project_changed"]],
      ["command", BASE.replace('"test"', '"start"'), ["command_added"]],
      ["no entries", 'project_id = "p1"\n', ["policy_removed"]],
    ];
    for (const [name, after, expected] of cases) {
      expect([name, kinds(after)]).toEqual([name, expected]);
    }
    expect(kinds(null)).toEqual(["policy_removed"]);
  });

  test("stays quiet when the policy is the same or smaller", () => {
    expect(kinds(BASE)).toEqual([]);
    expect(kinds(BASE.replace(', "api/TOKEN"', ""))).toEqual([]);
    expect(kinds(BASE.replace("15m", "60s"))).toEqual([]);
    expect(kinds(BASE.replace("development", "Development"))).toEqual([]);
    expect(kinds(BASE.replace("api/TOKEN", "API/TOKEN"))).toEqual([]);
    // Agents could ask for everything before.
    expect(kinds(BASE, null)).toEqual([]);
    expect(kinds(BASE, 'project_id = "p1"\n')).toEqual([]);
  });

  test("names the line, and never the command", () => {
    const result = compare(`${BASE}\n${ENTRY.replace('"test"', '"start"')}`);
    expect(result.widenings).toMatchObject([{ file: "relic.toml", entry: 2, line: 9 }]);
    expect(JSON.stringify(result)).not.toContain("4821");
  });

  test("follows a profile to its keys", () => {
    const file = (keys: string) =>
      `project_id = "p"\n[profiles.web]\nenvironment = "dev"\n[profiles.web.keys]\n${keys}\n[[agent.commands]]\ncommand = ["a"]\nprofile = "web"\n`;
    expect(kinds(file('A = "A"\nB = "B"'), file('A = "A"'))).toEqual(["keys_added"]);
    expect(kinds(file('C = "A"'), file('A = "A"'))).toEqual([]);
  });

  test("finds a new file that hides the policy above it", () => {
    const { widenings } = comparePolicies(
      new Map([["relic.toml", BASE]]),
      new Map([
        ["relic.toml", BASE],
        ["apps/web/relic.toml", 'project_id = "p1"\n'],
      ]),
    );
    expect(widenings).toMatchObject([{ kind: "policy_removed", file: "apps/web/relic.toml" }]);
  });

  test("reports an invalid policy, and compares with nothing when it was invalid before", () => {
    const invalid = BASE.replace("lease", "leese");
    expect(compare(invalid)).toMatchObject({ widenings: [], invalid: [{ file: "relic.toml" }] });
    expect(kinds(BASE, invalid)).toEqual(["command_added"]);

    const broken = `${BASE}keys = [`;
    expect(compare(broken)).toMatchObject({ widenings: [], invalid: [{ file: "relic.toml" }] });
    expect(JSON.stringify(compare(broken))).not.toContain("4821");
    expect(kinds(BASE, broken)).toEqual(["command_added"]);
  });
});
