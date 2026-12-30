import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import {
  addAgentCommand,
  agentRunFailed,
  type AgentRun,
  readPolicyFile,
  repeatedKey,
  splitCommand,
} from "../src/lib/agents";
import { Relic } from "../src/lib/relic";

let folder: string;
let path: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "relic-raycast-"));
  path = join(folder, "relic.toml");
});
afterEach(() => rmSync(folder, { recursive: true }));

const ENTRY = {
  command: ["node", 'a "b"\\c.js'],
  environment: "production",
  keys: ["DATABASE_URL", "payments/STRIPE_KEY"],
  lease: "15m",
  output: "redacted-tail",
};

test("splits quoted arguments and refuses what only a shell could run", () => {
  expect(splitCommand(`  npm run "db migrate" ''`)).toEqual(["npm", "run", "db migrate", ""]);
  for (const line of ["", "''", "bun test | tee log", "echo $TOKEN", "ls *.ts", 'echo "open']) {
    expect(splitCommand(line)).toBeNull();
  }
});

test("finds relic.toml from its folder or the file", () => {
  expect(() => readPolicyFile(folder)).toThrow("There is no relic.toml here");
  writeFileSync(path, 'project_id = "p1"\n');
  expect(readPolicyFile(folder)).toEqual({ path, projectId: "p1" });
  expect(readPolicyFile(path)).toEqual({ path, projectId: "p1" });
  writeFileSync(path, "# empty\n");
  expect(() => readPolicyFile(path)).toThrow("no project_id");
});

test("does not repeat a broken line of relic.toml", () => {
  writeFileSync(path, "token = private-text\n");
  expect(() => readPolicyFile(path)).toThrow(/^relic\.toml is not valid TOML\.$/);
});

test("appends entries and leaves the rest of the file as it is", () => {
  const before = '# Our project\nproject_id = "p1"';
  writeFileSync(path, before);
  const file = readPolicyFile(folder);
  addAgentCommand(file, ENTRY);
  addAgentCommand(file, { command: ["npm", "test"], environment: "dev", keys: ["A"] });
  const after = readFileSync(path, "utf8");
  expect(after.startsWith(`${before}\n\n[[agent.commands]]\n`)).toBe(true);
  expect(parse(after)).toEqual({
    project_id: "p1",
    agent: { commands: [ENTRY, { command: ["npm", "test"], environment: "dev", keys: ["A"] }] },
  });
});

test("writes nothing that would break the policy", () => {
  for (const [rest, message] of [
    ["[agent]\ncommands = []\n", "in another form"],
    [`[[agent.commands]]\ncommand = ${JSON.stringify(ENTRY.command)}\n`, "already has an entry"],
  ] as const) {
    const before = `project_id = "p1"\n${rest}`;
    writeFileSync(path, before);
    expect(() => addAgentCommand({ path, projectId: "p1" }, ENTRY)).toThrow(message);
    expect(() => addAgentCommand({ path, projectId: "p2" }, ENTRY)).toThrow("another project");
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test("finds a key that is chosen from two folders", () => {
  expect(repeatedKey(["A", "api/B"])).toBeNull();
  expect(repeatedKey(["TOKEN", "api/token"])).toBe("token");
});

test("reads the agent record of one project", async () => {
  const run = { id: "r1", status: "finished", result: "exit 1", exitCode: 1 } as AgentRun;
  let args: string[] = [];
  const relic = new Relic(async (given) => {
    args = given;
    return { exitCode: 0, stdout: JSON.stringify({ hasMore: false, runs: [run] }), stderr: "" };
  });
  expect(await relic.agentRuns("p1")).toEqual([run]);
  expect(args).toEqual(["agent", "log", "--project=p1", "--limit=100", "--json"]);
  expect(agentRunFailed(run)).toBe(true);
  expect(agentRunFailed({ ...run, status: "denied", exitCode: null })).toBe(false);
});
