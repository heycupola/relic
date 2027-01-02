import { afterEach, beforeEach, expect, test } from "bun:test";
import { loadConfig } from "../lib/config";
import { createTempRepo, type TempRepo } from "../lib/guard/test-repo";
import {
  type AgentSuggestDeps,
  buildSuggestion,
  renderSuggestion,
  suggestForTui,
  toSuggestJson,
} from "./agent-suggest";

const DAY = 24 * 60 * 60_000;
const ENTRY = (name: string, keys = '["A", "B"]') =>
  `[[agent.commands]]\ncommand = ["bun", "${name}", "--token=fake-4821"]\nenvironment = "development"\nkeys = ${keys}\n`;
const FILE = `project_id = "p"\n\n${ENTRY("test")}\n${ENTRY("seed")}`;

let repo: TempRepo;
beforeEach(async () => {
  repo = await createTempRepo();
  await repo.write("apps/web/relic.toml", FILE);
  await repo.commit("policy");
});
afterEach(() => repo.cleanup());

// The commit is from now, so the tests look at it from 60 days later.
const deps = (count: number): AgentSuggestDeps => {
  const now = Date.now() + 60 * DAY;
  return {
    now: () => now,
    loadConfig: () => loadConfig(`${repo.dir}/apps/web`),
    listRequests: async (projectId, since) => {
      expect([projectId, since]).toEqual(["p", now - 30 * DAY]);
      return Array.from({ length: count }, () => ({
        requestedAt: now - DAY,
        environment: "development",
        keys: ["A"],
        rule: 1,
      }));
    },
  };
};

test("writes a diff that git applies, and changes nothing itself", async () => {
  const result = await buildSuggestion(deps(40));
  const path = `${repo.dir}/apps/web/relic.toml`;
  expect(await Bun.file(path).text()).toBe(FILE);
  await repo.write("change.diff", result.diff!);
  await repo.git("apply", "change.diff");
  expect(await Bun.file(path).text()).toBe(`project_id = "p"\n\n${ENTRY("test", '["A"]')}`);

  expect(result.updated).toBe(await Bun.file(path).text());

  const text = renderSuggestion(result).join("\n");
  expect(text).toContain("remove B");
  expect(text).toContain("remove the entry");
  // Only the diff repeats the file, so scripts can leave the commands out.
  expect(JSON.stringify({ ...toSuggestJson(result), diff: null, updated: null })).not.toContain(
    "4821",
  );
});

test("has no diff without enough requests", async () => {
  expect(await buildSuggestion(deps(5))).toMatchObject({ diff: "", updated: null });
});

test("treats a change that is not committed as new", async () => {
  const path = `${repo.dir}/apps/web/relic.toml`;
  await repo.write("apps/web/relic.toml", `${FILE}\n${ENTRY("start")}`);
  const later = (Date.now() + 50 * DAY) / 1000;
  const { utimes } = await import("node:fs/promises");
  await utimes(path, later, later);
  const { suggestion } = await buildSuggestion(deps(40));
  expect(suggestion.entries.map(({ reason }) => reason)).toEqual([null, null, "changed"]);
});

test("explains a file without a policy", async () => {
  await repo.write("apps/web/relic.toml", 'project_id = "p"\n');
  await expect(buildSuggestion(deps(40))).rejects.toThrow("no [[agent.commands]] entries");
});

test("gives the terminal UI only the policy of the project it shows", async () => {
  expect(await suggestForTui("p", deps(40))).toMatchObject({
    entries: [{ unusedKeys: ["B"] }, { unused: true }],
  });
  expect(await suggestForTui("other", deps(40))).toMatchObject({
    problem: expect.stringContaining("linked"),
  });
  await repo.write("apps/web/relic.toml", 'project_id = "p"\n');
  expect(await suggestForTui("p", deps(40))).toMatchObject({
    problem: expect.stringContaining("no agent policy"),
  });
});
