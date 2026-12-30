import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { capturePrinter } from "./ui.capture";
import { renderAgentsReport } from "../commands/scan";
import { findAgentFiles } from "./agent-files";

const FAKE = "fake-value-4821";
const FAKE_KEY = `-----BEGIN ${"PRIVATE"} KEY-----\n${FAKE}\n-----END ${"PRIVATE"} KEY-----\n`;

let base: string;
let root: string;
let home: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "relic-agent-files-"));
  root = join(base, "fono");
  home = join(base, "home");
  const files: Record<string, string> = {
    "fono/.env": `DATABASE_URL=${FAKE}\nREDIS_URL="${FAKE}\n${FAKE}="\n`,
    "fono/.env.example": "DATABASE_URL=\n",
    "fono/.gitignore": ".env\n",
    "fono/.npmrc":
      "registry=https://registry.npmjs.org\n//registry.npmjs.org/:_authToken=${TOKEN}\n",
    "fono/apps/api/.dev.vars": `KEY=${FAKE}\n`,
    "fono/certs/public.pem": "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n",
    "fono/certs/server.key": FAKE_KEY,
    "fono/node_modules/pkg/.env": `KEY=${FAKE}\n`,
    "fono/service-account.json": `{ "private_key": "${FAKE}" }`,
    "fono/src/index.ts": "console.log(process.env.DATABASE_URL);\n",
    "home/.aws/credentials": `[default]\naws_secret_access_key = ${FAKE}\n`,
    "home/.netrc": "machine example.com login can\n",
    "home/.ssh/config": "Host example\n",
    "home/.ssh/deploy": FAKE_KEY,
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(base, path)), { recursive: true });
    await writeFile(join(base, path), content);
  }
  await symlink(join(root, ".env"), join(root, "notes.txt"));
});

afterAll(() => rm(base, { recursive: true, force: true }));

describe("findAgentFiles", () => {
  test("lists what holds a secret, ignored files included", async () => {
    const found = await findAgentFiles(root, home);
    expect(found).toEqual({
      project: [
        { path: ".env", kind: "dotenv", variables: 2 },
        { path: "apps/api/.dev.vars", kind: "dotenv", variables: 1 },
        { path: "certs/server.key", kind: "private-key" },
        { path: "service-account.json", kind: "credentials" },
      ],
      home: [
        { path: "~/.aws/credentials", kind: "credentials" },
        { path: "~/.ssh/deploy", kind: "private-key" },
      ],
    });
  });

  test("shows no value", async () => {
    const report = { mode: "agents" as const, root, ...(await findAgentFiles(root, home)) };
    const { lines, to } = capturePrinter();
    renderAgentsReport(report, to);
    expect(lines.join("\n")).toContain("6 secret files");
    expect(`${lines.join("\n")}${JSON.stringify(report)}`).not.toContain(FAKE);
  });

  test("stops at a folder with too many files", async () => {
    expect(findAgentFiles(root, home, { entries: 3, depth: 64 })).rejects.toThrow("Too many files");
  });
});

test("the agent plugins carry the same skill as the repository", async () => {
  const repo = join(import.meta.dir, "../../..");
  const read = (path: string) => Bun.file(join(repo, path, "skills/relic/SKILL.md")).text();
  const skill = await read(".");
  expect(await read("plugins/claude-code")).toBe(skill);
  expect(await read("plugins/cursor")).toBe(skill);
});

test("the directory plugin differs from the skill only in its name and setup", async () => {
  const repo = join(import.meta.dir, "../../..");
  const read = (path: string) => Bun.file(join(repo, path)).text();
  const skill = await read("skills/relic/SKILL.md");
  const small = await read("plugins/withrelic/skills/withrelic/SKILL.md");
  const usage = (text: string) =>
    text.slice(text.indexOf("## Start with the tools the operator enabled"));
  expect(usage(small)).toBe(usage(skill));
  expect(small).toContain("/plugin install relic@relic");
  // The Claude directory flags commands that download a script and run it.
  expect(small).not.toMatch(/\|\s*(bash|sh|iex)\b/);
});
