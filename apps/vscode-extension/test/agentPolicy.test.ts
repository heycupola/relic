import { describe, expect, test } from "bun:test";
import { parse } from "smol-toml";
import { agentCommandToml, policyKey, splitCommand } from "../src/core/agentPolicy";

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
