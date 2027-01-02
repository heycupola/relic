import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { AgentPass } from "@repo/tui/utils/agentPasses";
import {
  isEndRequested,
  isPassId,
  listPasses,
  removePassStatus,
  writePassStatus,
} from "../lib/agent-pass";
import { agentEnd, agentPasses, renderPasses } from "./agent-pass";

const NOW = Date.now();
const pass: AgentPass = {
  id: "pass_0123456789abcdef",
  pid: process.pid,
  projectId: "proj_1",
  entries: [
    { rule: 2, environment: "development", keys: ["DATABASE_URL"] },
    { rule: 4, environment: "staging", keys: ["stripe/SECRET_KEY", "DATABASE_URL"] },
  ],
  approvedAt: NOW,
  endsAt: NOW + 30 * 60_000,
  maxRuns: 10,
  runsLeft: 9,
  endsOnSleep: true,
};

let directory: string;
let printed: string[];
let log: ReturnType<typeof spyOn>;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "relic-pass-command-"));
  printed = [];
  log = spyOn(console, "log").mockImplementation((text: string) => void printed.push(text));
});
afterEach(() => {
  log.mockRestore();
  rmSync(directory, { recursive: true, force: true });
});

describe("relic agent passes", () => {
  test("shows what is left and what each pass gives", () => {
    const text = stripVTControlCharacters(renderPasses([pass], NOW).join("\n"));
    expect(text).toMatch(/PASS +TIME LEFT +RUNS LEFT +ENTRIES +ENVIRONMENT +KEYS/);
    expect(text).toMatch(
      /pass_0123456789abcdef +30 min +9 of 10 +2, 4 +development, staging +DATABASE_URL, stripe\/SECRET_KEY/,
    );
  });

  test("prints JSON without the process ID", async () => {
    await writePassStatus(pass, directory);
    await agentPasses({ json: true }, undefined, directory);
    const { pid: _pid, ...shown } = pass;
    expect(JSON.parse(printed.join("\n"))).toEqual({ passes: [shown] });
  });
});

describe("relic agent end", () => {
  test("ends all passes, or none when there is none", async () => {
    await agentEnd(undefined, { json: true }, undefined, directory);
    expect(JSON.parse(printed.splice(0).join("\n"))).toEqual({ ended: [] });

    await writePassStatus(pass, directory);
    // The server that holds the pass.
    const server = setInterval(async () => {
      if (await isEndRequested(pass.id, directory)) await removePassStatus(pass.id, directory);
    }, 20);
    await agentEnd(undefined, { json: true }, undefined, directory);
    clearInterval(server);
    expect(JSON.parse(printed.join("\n"))).toEqual({ ended: [pass.id] });
    expect(await listPasses(directory)).toEqual([]);
  });

  test("a name can't leave the folder of the passes", () => {
    for (const name of [
      "../session",
      "pass_",
      "pass_0123456789abcdeg",
      "pass_0123456789abcdef/../x",
    ]) {
      expect(isPassId(name)).toBe(false);
    }
  });
});
