import { describe, expect, test } from "bun:test";
import { parse } from "smol-toml";
import {
  agentCommandToml,
  policyKey,
  splitCommand,
  suggestionSummary,
} from "../src/core/agentPolicy";
import { parseSuggestion } from "../src/core/cli";

describe("splitCommand", () => {
  test("keeps quoted arguments together", () => {
    expect(splitCommand("  bun test ")).toEqual(["bun", "test"]);
    expect(splitCommand(`npm run "db migrate" ''`)).toEqual(["npm", "run", "db migrate", ""]);
  });

  test("refuses what only a shell could run", () => {
    for (const line of ["", "''", "bun test | tee log", "echo $TOKEN", "ls *.ts", 'echo "open']) {
      expect(splitCommand(line)).toBeNull();
    }
  });
});

test("agentCommandToml appends an entry and leaves the file as it is", () => {
  const file = '# Our project\nproject_id = "proj_1"';
  const entry = {
    command: ["node", 'a "b"\\c.js'],
    environment: "development",
    keys: ["DATABASE_URL"],
    lease: "15m",
    output: "redacted-tail",
  };
  const result = file + agentCommandToml(file, entry);
  expect(result.startsWith(`${file}\n\n[[agent.commands]]\n`)).toBe(true);
  expect(parse(result)).toEqual({ project_id: "proj_1", agent: { commands: [entry] } });
  const twice = parse(result + agentCommandToml(result, { ...entry, lease: undefined }));
  expect((twice.agent as { commands: object[] }).commands).toHaveLength(2);
});

test("policyKey names the folder of a secret", () => {
  expect(policyKey({ name: "TOKEN", folder: null })).toBe("TOKEN");
  expect(policyKey({ name: "TOKEN", folder: "api" })).toBe("api/TOKEN");
});

test("suggestionSummary gives the count behind each part", () => {
  const entry = {
    entry: 1,
    environment: "development",
    requests: 96,
    unused: false,
    unusedKeys: ["REDIS_URL"],
    profile: null,
  };
  const suggestion = { days: 30, requests: 97, entries: [entry], updated: "" };
  expect(suggestionSummary(suggestion)).toBe(
    "Agents made 97 requests in the last 30 days. Entry 1 (development): none of 96 requests named REDIS_URL.",
  );
  const unused = { ...entry, entry: 2, requests: 0, unused: true, unusedKeys: [] };
  expect(suggestionSummary({ ...suggestion, entries: [unused] })).toContain(
    "Entry 2 (development) had no requests.",
  );
  expect(suggestionSummary({ ...suggestion, entries: [] })).toContain("nothing to remove");
});

test("parseSuggestion names the version when the CLI doesn't know the command", () => {
  const stdout = JSON.stringify({ error: { code: "invalid_option", message: "Unknown command" } });
  expect(() => parseSuggestion({ stdout, stderr: "", exitCode: 1 })).toThrow("0.21.0");
});
