import { describe, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { PasswordPrompt } from "@repo/auth";
import { Command } from "commander";
import {
  canAskForPassword,
  type PasswordPromptConditions,
  promptForPassword,
  registerPasswordPrompt,
} from "./password-prompt";

const PERSON: PasswordPromptConditions = {
  command: "run",
  json: false,
  stdinIsTTY: true,
  stderrIsTTY: true,
  ci: false,
};

describe("canAskForPassword", () => {
  test("asks a person who runs a command in a terminal", () => {
    expect(canAskForPassword(PERSON)).toBe(true);
  });

  test.each([
    ["the terminal UI, which has its own screen", { command: null }],
    ["the MCP server", { command: "mcp" }],
    ["--json", { json: true }],
    ["piped input", { stdinIsTTY: false }],
    ["a redirected stderr", { stderrIsTTY: false }],
    ["CI", { ci: true }],
  ] as const)("doesn't ask with %s", (_name, change) => {
    expect(canAskForPassword({ ...PERSON, ...change })).toBe(false);
  });
});

describe("registerPasswordPrompt", () => {
  async function registered(
    argv: string[],
    { terminals = [0, 2], ci = false }: { terminals?: number[]; ci?: boolean } = {},
  ) {
    const setPasswordPrompt = mock((_prompt: PasswordPrompt | null) => {});
    const program = new Command()
      .name("relic")
      .enablePositionalOptions()
      .action(() => {});
    program
      .command("run")
      .argument("[command...]")
      .passThroughOptions()
      .action(() => {});
    program.command("mcp").action(() => {});
    program
      .command("secrets")
      .command("get")
      .option("--json")
      .action(() => {});
    registerPasswordPrompt(program, {
      isatty: (fd) => terminals.includes(fd),
      isCi: () => ci,
      setPasswordPrompt,
    });
    await program.parseAsync(argv, { from: "user" });
    return setPasswordPrompt.mock.calls.map(([prompt]) => prompt);
  }

  test("registers the prompt for a command, and for one in a group", async () => {
    expect(await registered(["run", "true"])).toEqual([promptForPassword]);
    expect(await registered(["secrets", "get"])).toEqual([promptForPassword]);
  });

  test("leaves the options of the command that `relic run` starts alone", async () => {
    expect(await registered(["run", "tool", "--json"])).toEqual([promptForPassword]);
  });

  test("registers nothing where nobody can be asked", async () => {
    expect(await registered([])).toEqual([]);
    expect(await registered(["mcp"])).toEqual([]);
    expect(await registered(["secrets", "get", "--json"])).toEqual([]);
    expect(await registered(["run", "true"], { terminals: [2] })).toEqual([]);
    expect(await registered(["run", "true"], { terminals: [0] })).toEqual([]);
    expect(await registered(["run", "true"], { ci: true })).toEqual([]);
  });
});

const script = `
  import { promptForPassword } from ${JSON.stringify(join(import.meta.dir, "password-prompt.ts"))};
  import dots from ${JSON.stringify(join(import.meta.dir, "spinner.ts"))};
  const spinner = dots("Verifying password...").start();
  const password = await promptForPassword({ legacyFile: "/synthetic/password" });
  const isSpinning = spinner.isSpinning;
  spinner.stop();
  console.log(JSON.stringify({ length: password?.length ?? null, isSpinning }));
  process.exit(0);
`;

describe.skipIf(process.platform === "win32")("promptForPassword", () => {
  test.each([
    ["hides what is typed", "hunter2\r", 7],
    ["answers null for a cancel", "\u0003", null],
  ])("%s, with the spinner stopped meanwhile", async (_name, keys, length) => {
    const env: Record<string, string | undefined> = { ...process.env, TERM: "xterm-256color" };
    for (const name of ["CI", "NO_COLOR"]) delete env[name];

    let output = "";
    let isAnswered = false;
    const decoder = new TextDecoder();
    const child = Bun.spawn([process.execPath, "-e", script], {
      env,
      timeout: 4000,
      terminal: {
        cols: 80,
        rows: 24,
        data(terminal, chunk) {
          output += decoder.decode(chunk, { stream: true });
          if (isAnswered || !output.includes("Master password\r\n")) return;
          isAnswered = true;
          terminal.write(keys);
        },
      },
    });
    expect(await child.exited).toBe(0);
    // What the terminal still holds can arrive after the exit.
    for (let wait = 0; wait < 100 && !output.includes("}\r\n"); wait++) await Bun.sleep(10);
    child.terminal?.close();

    const text = stripVTControlCharacters(output);
    expect(text).toContain("/synthetic/password still holds a master password in plain text");
    expect(text).toContain("It is deleted when you type that password here.");
    expect(text).toContain(JSON.stringify({ length, isSpinning: true }));
    expect(text).not.toContain("hunter2");
    const asked = text.indexOf("still holds");
    const answered = text.lastIndexOf("Master password");
    expect(text.slice(asked, answered)).not.toContain("Verifying password...");
  });
});
