import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTempRepo, type TempRepo } from "../guard/test-repo";
import { entryLines, parsePolicyText, reducePolicyText, unifiedDiff } from "./toml-edit";

const POLICY = `# Linked to fono
project_id = "p1"

# Unit tests
[[agent.commands]]
command = ["bun", "test", "[[agent.commands]]"] # not a header
environment = "development"
keys = ["DATABASE_URL", "REDIS_URL"]

# Migrations
[[ agent . commands ]]
command = ["bun", "migrate"]
environment = "staging"
keys = [
  "DATABASE_URL", # the main one
  # old
  "api/TOKEN",
  'LEGACY', # unused since v2
]

[[agent.commands]]
command = ["bun", """
x"""]
environment = "development"
keys = ["A"]
`;

let repo: TempRepo;
beforeAll(async () => {
  repo = await createTempRepo();
});
afterAll(() => repo.cleanup());

test("finds the line of each entry and ignores headers in strings", () => {
  expect(entryLines(POLICY)).toEqual([5, 11, 21]);
});

test("removes entries and keys, and leaves the rest as written", () => {
  const result = reducePolicyText(POLICY, {
    entries: [1],
    keys: [{ entry: 2, sources: ["LEGACY"] }],
  })!;
  expect(result).toBe(
    POLICY.replace(/# Unit tests[\s\S]*?(?=# Migrations)/, "").replace(
      "  'LEGACY', # unused since v2\n",
      "",
    ),
  );
  expect(parsePolicyText(result).rules).toHaveLength(2);
});

test("removes the first, a middle and the last key of a line", () => {
  const file = (keys: string) =>
    `project_id = "p"\n[[agent.commands]]\ncommand = ["a"]\nenvironment = "dev"\nkeys = ${keys}\n`;
  const cut = (keys: string, ...sources: string[]) =>
    reducePolicyText(file(keys), { entries: [], keys: [{ entry: 1, sources }] });
  expect(cut('["A", "B", "C"]', "A")).toBe(file('["B", "C"]'));
  expect(cut('["A", "B", "C"]', "B")).toBe(file('["A", "C"]'));
  expect(cut('["A", "B", "C"]', "C")).toBe(file('["A", "B"]'));
  expect(cut('["A", "B", "C"]', "B", "C")).toBe(file('["A"]'));
});

test("drops the blank lines left at the end", () => {
  const result = reducePolicyText(POLICY, { entries: [3], keys: [] })!;
  expect(result.endsWith("]\n")).toBe(true);
  expect(result.endsWith("\n\n")).toBe(false);
});

test("refuses what it can't edit, and to remove the whole policy", () => {
  const inline = `project_id = "p"\nagent = { commands = [{ command = ["a"], environment = "d", keys = ["A"] }, { command = ["b"], environment = "d", keys = ["A"] }] }\n`;
  expect(reducePolicyText(inline, { entries: [1], keys: [] })).toBeNull();
  // Without an entry, agents could run everything.
  expect(reducePolicyText(POLICY, { entries: [1, 2, 3], keys: [] })).toBeNull();
});

test("writes a diff that git applies", async () => {
  for (const before of [POLICY, POLICY.trimEnd(), POLICY.replaceAll("\n", "\r\n")]) {
    const after = reducePolicyText(before, {
      entries: [1],
      keys: [{ entry: 2, sources: ["LEGACY"] }],
    })!;
    expect(after).not.toBeNull();
    await repo.write("apps/web/relic.toml", before);
    await repo.write("change.diff", unifiedDiff("apps/web/relic.toml", before, after));
    await repo.git("apply", "change.diff");
    expect(await Bun.file(`${repo.dir}/apps/web/relic.toml`).text()).toBe(after);
  }
  expect(unifiedDiff("relic.toml", POLICY, POLICY)).toBe("");
});
