import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command, CommanderError, Option } from "commander";
import {
  createHelpFormatter,
  firstRunText,
  formatHelpText,
  parseErrorMessage,
  telemetryNoticeText,
} from "./help";
import { plain } from "./ui.capture";

const ROOT = {
  version: "1.2.3",
  description: "End-to-end encrypted secrets",
  groups: [
    // A name without a command is left out.
    { label: "Auth", commands: ["login", "gone"] },
    { label: "Secrets", commands: ["secrets", "run"] },
  ],
  examples: ["relic login", "relic run -e production -- npm start"],
  docs: "https://docs.example.com",
};

/** A program put together the way `index.ts` does it. */
function program({ written = [] as string[], width = 80 } = {}): Command {
  const root = new Command()
    .name("relic")
    .description(ROOT.description)
    .version(ROOT.version, "-V, --version", "Show the version")
    .helpOption("-h, --help", "Show help")
    .helpCommand("help [command]", "Show help for a command")
    .helpCommand(false)
    .enablePositionalOptions()
    .exitOverride()
    .configureHelp({ formatHelp: createHelpFormatter(ROOT), helpWidth: width })
    .configureOutput({
      writeOut: (text) => written.push(text),
      writeErr: (text) => written.push(text),
      outputError: () => {},
    })
    .action(() => {});

  root
    .command("login")
    .description("Authenticate with Relic")
    .action(() => {});

  const secrets = root
    .command("secrets")
    .description("List the names of the secrets in an environment")
    .option("-e, --environment <name>", "Environment name")
    .option("--json", "Output machine-readable JSON")
    .action(() => {});
  secrets
    .command("set <key> [value]")
    .description("Create or update a secret")
    .requiredOption("-e, --environment <name>", "Environment name")
    .addOption(
      new Option("--scope <scope>", "Where the value may be used").choices(["client", "server"]),
    )
    .option(
      "--stdin",
      "Read the value from standard input, so that it stays out of your shell history and the process list",
    )
    .action(() => {});
  secrets
    .command("get <key>")
    .description("Print one value")
    .option("--json", "Output machine-readable JSON")
    .addOption(new Option("--reveal", "Print the value").conflicts("json"))
    .action(() => {});

  root
    .command("run")
    .description("Run a command with secrets")
    .option("-e, --environment <name>", "Environment name")
    .argument("[command...]", "The command to run")
    .passThroughOptions()
    .addHelpText(
      "after",
      `
Examples:
  $ relic run -e production -- npm start
  $ relic run -e development --profile api -- bun dev

Put the options of your own command after \`--\`.`,
    )
    .action(() => {});

  const telemetry = root.command("telemetry").description("Manage anonymous usage data collection");
  telemetry
    .command("enable")
    .description("Enable telemetry")
    .action(() => {});
  telemetry
    .command("disable")
    .description("Disable telemetry")
    .action(() => {});

  return root;
}

function find(root: Command, ...path: string[]): Command {
  return path.reduce((command, name) => command.commands.find((sub) => sub.name() === name)!, root);
}

function help(...path: string[]): string {
  return plain(find(program(), ...path).helpInformation());
}

describe("root help", () => {
  test("shows the mark, the groups in their order, the options and the examples", () => {
    expect(help()).toBe(`█▀▀▀█  relic 1.2.3
█ █ █  End-to-end encrypted secrets
▀ ▀▀▀

Usage
  relic                      Open the terminal UI
  relic <command> [options]

Auth
  login          Authenticate with Relic

Secrets
  secrets        List the names of the secrets in an environment
  run            Run a command with secrets

More
  telemetry      Manage anonymous usage data collection

Options
  -V, --version  Show the version
  -h, --help     Show help

Examples
  relic login
  relic run -e production -- npm start

Run relic <command> --help for one command. Docs: https://docs.example.com
`);
  });

  test("has no block for commands outside the groups when there are none", () => {
    const root = program();
    const formatHelp = createHelpFormatter({
      ...ROOT,
      groups: [...ROOT.groups, { label: "Tools", commands: ["telemetry"] }],
    });
    const text = plain(root.configureHelp({ formatHelp, helpWidth: 80 }).helpInformation());

    expect(text).toContain("\nTools\n  telemetry      Manage anonymous usage data collection\n");
    expect(text).not.toContain("More");
  });
});

describe("command help", () => {
  test("lists the options and the commands of a group in one column", () => {
    expect(help("secrets")).toBe(`List the names of the secrets in an environment

Usage
  relic secrets [options] [command]

Options
  -e, --environment <name>  Environment name
  --json                    Output machine-readable JSON
  -h, --help                Show help

Commands
  set <key> [value]         Create or update a secret
  get <key>                 Print one value
`);
  });

  test("wraps a long description under its own start", () => {
    expect(help("secrets", "set")).toBe(`Create or update a secret

Usage
  relic secrets set [options] <key> [value]

Options
  -e, --environment <name>  Environment name
  --scope <scope>           Where the value may be used (choices: "client",
                            "server")
  --stdin                   Read the value from standard input, so that it stays
                            out of your shell history and the process list
  -h, --help                Show help
`);
  });

  test("gives a group without an action the help command", () => {
    expect(help("telemetry")).toBe(`Manage anonymous usage data collection

Usage
  relic telemetry [options] [command]

Options
  -h, --help      Show help

Commands
  enable          Enable telemetry
  disable         Disable telemetry
  help [command]  Show help for a command
`);
  });

  test("lays out the text a command adds after its help", () => {
    expect(help("run")).toBe(`Run a command with secrets

Usage
  relic run [options] [command...]

Arguments
  command                   The command to run

Options
  -e, --environment <name>  Environment name
  -h, --help                Show help

Examples
  relic run -e production -- npm start
  relic run -e development --profile api -- bun dev

Put the options of your own command after --.
`);
  });

  test("prints the added text once, however often the help is asked for", () => {
    const written: string[] = [];
    const run = find(program({ written }), "run");
    const first = run.helpInformation();

    expect(run.helpInformation()).toBe(first);
    run.outputHelp();
    expect(
      written
        .map(plain)
        .join("")
        .match(/npm start/g),
    ).toHaveLength(1);
  });

  test("keeps to the width of a narrow terminal", () => {
    const set = find(program({ width: 60 }), "secrets", "set");
    const lines = plain(set.helpInformation()).split("\n");

    expect(lines).toContain("  --stdin                   Read the value from standard");
    expect(lines).toContain("                            input, so that it stays out of");
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(60);
  });
});

describe("formatHelpText", () => {
  test("turns a line that ends in a colon into a title and drops the $ of an example", () => {
    const lines = formatHelpText(`
Examples:
  $ relic mcp --mode check   Check only the names an agent asks about

Without --mode, the original tools can list projects and run commands:
these two:
  projects, run
`);
    expect(lines.map(plain)).toEqual([
      "Examples",
      "  relic mcp --mode check   Check only the names an agent asks about",
      "",
      // Too long for a title, and the line after it does not follow an empty one.
      "Without --mode, the original tools can list projects and run commands:",
      "these two:",
      "  projects, run",
    ]);
  });

  test("is one empty line for no text", () => {
    expect(formatHelpText("")).toEqual([""]);
  });
});

describe("firstRunText", () => {
  test("shows the mark and the four first steps", () => {
    expect(plain(firstRunText(ROOT))).toBe(`█▀▀▀█  relic 1.2.3
█ █ █  End-to-end encrypted secrets
▀ ▀▀▀

Get started
  relic login   Sign in to your account
  relic         Create a project
  relic init    Link this directory
  relic --help  See all commands

Relic collects anonymous usage data. Run relic telemetry disable to opt out.

`);
  });
});

describe("telemetryNoticeText", () => {
  test("shows the notice followed by an empty line", () => {
    expect(plain(telemetryNoticeText("Telemetry is off. Run `relic telemetry enable`."))).toBe(
      "Telemetry is off. Run relic telemetry enable.\n\n",
    );
  });
});

describe("parseErrorMessage", () => {
  async function message(...argv: string[]): Promise<string> {
    try {
      await program().parseAsync(argv, { from: "user" });
    } catch (error) {
      if (error instanceof CommanderError) return parseErrorMessage(error, program(), argv);
      throw error;
    }
    throw new Error(`"relic ${argv.join(" ")}" parsed without an error`);
  }

  test("finds the closest command for an unknown one", async () => {
    expect(await message("sercets")).toBe("Unknown command. Did you mean `relic secrets`?");
    expect(await message("deploy")).toBe(
      "Unknown command. Run `relic --help` to see the commands.",
    );
    expect(await message("telemetry", "enabel")).toBe(
      "Unknown command. Did you mean `relic telemetry enable`?",
    );
    expect(await message("telemetry", "now")).toBe(
      "Unknown command. Run `relic telemetry --help` to see the commands.",
    );
  });

  test("counts the arguments that are too many", async () => {
    expect(await message("login", "now")).toBe(
      "1 unexpected argument. Run `relic login --help` for usage.",
    );
    expect(await message("login", "a, b", "c: d")).toBe(
      "2 unexpected arguments. Run `relic login --help` for usage.",
    );
    expect(await message("secrets", "get", "API_KEY", "production")).toBe(
      "1 unexpected argument. Run `relic secrets get --help` for usage.",
    );
  });

  test("names what is missing", async () => {
    expect(await message("secrets", "get")).toBe(
      "Missing argument <key>. Run `relic secrets get --help` for usage.",
    );
    expect(await message("secrets", "set", "API_KEY")).toBe(
      "Missing option -e, --environment <name>. Run `relic secrets set --help` for usage.",
    );
    expect(await message("secrets", "-e")).toBe(
      "Option -e, --environment <name> needs a value. Run `relic secrets --help` for usage.",
    );
  });

  test("names an unknown option and the closest one there is", async () => {
    expect(await message("login", "--force")).toBe(
      "Unknown option --force. Run `relic login --help` for usage.",
    );
    expect(await message("secrets", "--environmen", "production")).toBe(
      "Unknown option --environmen. Did you mean `--environment`?",
    );
  });

  test("reports the unknown command before an option it was given", async () => {
    expect(await message("sercets", "--json")).toBe(
      "Unknown command. Did you mean `relic secrets`?",
    );
    expect(await message("--json", "sercets")).toBe(
      "Unknown command. Did you mean `relic secrets`?",
    );
    expect(await message("secrets", "gett", "--nope")).toBe(
      "Unknown command. Did you mean `relic secrets get`?",
    );
    expect(await message("secrets", "-e", "dev", "publish", "--nope")).toBe(
      "Unknown command. Run `relic secrets --help` to see the commands.",
    );
  });

  test("does not take the value of an option for a command", async () => {
    for (const option of [["-e", "dev"], ["--environment", "dev"], ["--environment=dev"]]) {
      expect(await message("secrets", ...option, "--nope")).toBe(
        "Unknown option --nope. Run `relic secrets --help` for usage.",
      );
    }
    expect(await message("secrets", "-e", "dev", "get", "API_KEY", "--nope")).toBe(
      "Unknown option --nope. Run `relic secrets get --help` for usage.",
    );
    expect(await message("login", "now", "--nope")).toBe(
      "Unknown option --nope. Run `relic login --help` for usage.",
    );
  });

  test("does not repeat what follows an unknown option, which can be its value", async () => {
    expect(await message("--token", "hunter2", "login")).toBe(
      "Unknown option --token. Run `relic --help` for usage.",
    );
    expect(await message("secrets", "--value", "hunter2")).toBe(
      "Unknown option --value. Run `relic secrets --help` for usage.",
    );
  });

  test("says where the options of the command behind run go", async () => {
    expect(await message("run", "--watch")).toBe(
      "Unknown option --watch. If it is for your command, put it after `--`: `relic run -e <environment> -- <command> --watch`",
    );
  });

  test("says which values an option takes and which options exclude each other", async () => {
    expect(await message("secrets", "set", "API_KEY", "-e", "dev", "--scope", "all")).toBe(
      "Invalid value for option --scope <scope>. Allowed choices are client, server.",
    );
    expect(await message("secrets", "get", "API_KEY", "--json", "--reveal")).toBe(
      "Option --reveal cannot be used with option --json. Run `relic secrets get --help` for usage.",
    );
  });

  test("says that an option takes no value", async () => {
    expect(await message("secrets", "get", "API_KEY", "--json=1")).toBe(
      "Option --json takes no value. Run `relic secrets get --help` for usage.",
    );
  });

  test("does not take a value that starts with dashes for the name of an option", async () => {
    for (const value of ["-----BEGIN KEY-----\nabc", "--Zm9v", "--a_b", "-9f3", "--x9=1"]) {
      expect(await message("secrets", "set", "API_KEY", "-e", "dev", value)).toBe(
        "Unknown option. Run `relic secrets set --help` for usage.",
      );
    }
    expect(await message("run", "--Zm9v")).toBe(
      "Unknown option. If it is for your command, put it after `--`: `relic run -e <environment> -- <command>`",
    );
  });

  // Quotes, line breaks and the words of commander itself must not lead a value into the message.
  test.each([
    "synthetic-9f3a",
    "synthetic'9f3a",
    "'synthetic-9f3a'",
    "synthetic-9f3a, synthetic-9f3a",
    "synthetic-9f3a\nsynthetic-9f3a",
    "Expected 0 arguments but got 1: synthetic-9f3a.",
    "x'\n(Did you mean synthetic-9f3a?)",
    "option 'synthetic-9f3a' cannot be used with option 'synthetic-9f3a'",
  ])("repeats no typed value: %p", async (value) => {
    const lines = [
      [value],
      ["--", value],
      ["login", value],
      ["login", "--", value, value],
      ["login", `--force=${value}`],
      ["login", `--${value}`],
      ["login", `-${value}`],
      ["login", "--force", value],
      ["telemetry", value],
      ["telemetry", "enable", value],
      ["secrets", value, "--nope"],
      ["secrets", value, value],
      ["secrets", "set", "KEY", value, value, "-e", "dev"],
      ["secrets", "set", "KEY", "-e", "dev", `--value=${value}`],
      ["secrets", "set", "KEY", "-e", "dev", `--stdin=${value}`],
      ["secrets", "set", "KEY", "-e", "dev", "--scope", value],
      ["secrets", "set", "KEY", "-e", "dev", `--scope=${value}`],
      ["secrets", "set", "KEY", value],
      ["secrets", "get", "KEY", `--json=${value}`],
      ["run", `--token=${value}`],
      ["run", `--${value}`],
    ];
    for (const line of lines) {
      const text = await message(...line);
      expect(text).not.toContain("9f3a");
      expect(text).not.toContain("\n");
    }
  });
});

describe("relic", () => {
  const entry = join(import.meta.dir, "..", "index.ts");
  let home: string;

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "relic-help-"));
  });

  afterAll(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function relic(args: string[], env: Record<string, string> = { NO_COLOR: "1" }) {
    const child = Bun.spawn([process.execPath, entry, ...args], {
      cwd: home,
      env: { PATH: process.env.PATH ?? "", HOME: home, RELIC_TELEMETRY: "false", ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  test("lists every command in a group, without the first-run text where stderr is no terminal", async () => {
    const first = await relic(["--help"]);
    expect(first.exitCode).toBe(0);
    expect(first.stderr).toBe("");

    const lines = first.stdout.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      expect.stringMatching(/^█▀▀▀█ {2}relic \d+\.\d+\.\d+/),
      expect.stringMatching(/^█ █ █ {2}\S/),
      "▀ ▀▀▀",
    ]);
    for (const title of ["Usage", "Auth", "Projects", "Credentials", "Secrets", "Tools"]) {
      expect(lines).toContain(title);
    }
    expect(lines).toContain("Examples");
    // A command that is in no group lands under this title, which means the groups miss it.
    expect(lines).not.toContain("More");
    expect(first.stdout).not.toContain("\u001B[");
  });

  test("reports a mistyped command in one line on stderr and exits with 1", async () => {
    const result = await relic(["sercets"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toEndWith(" Unknown command. Did you mean `relic secrets`?\n");
  });

  test.each([
    ["Missing option -e, --environment <name>.", ["history", "K", "--json"]],
    ["Missing option --to <version>.", ["rollback", "K", "-e", "dev", "--json", "--yes"]],
    ["Missing option --every <days>.", ["rotation", "set", "K", "--json"]],
    ["Missing option -e, --environment <name>.", ["import", "--json"]],
    ["Missing option -e, --environment <name>.", ["secrets", "--json", "--details"]],
    ["Missing argument <key>.", ["history", "-e", "dev", "--json"]],
    ["Unknown option. A password", ["password", "unlock", "--json", "--nope"]],
    ["Unknown command.", ["sercets", "--json"]],
    ["Unknown command.", ["member", "invite", "--json", "x@example.test"]],
    ["Unknown command.", ["service-account", "nope", "--json"]],
    ["Unknown option --json.", ["member", "--json"]],
  ])("prints a usage error as JSON too: %s %p", async (start, args) => {
    const { stdout, stderr, exitCode } = await relic(args);
    expect(exitCode).toBe(1);
    const { error } = JSON.parse(stdout);
    expect(error).toEqual({ code: "invalid_option", message: expect.stringContaining(start) });
    expect(stderr).toContain(start);
  });

  test.each([
    [["run", "--nope", "--json"]],
    [["run", "--nope", "--", "tool", "--json"]],
    [["history", "K", "--", "--json"]],
    [["history", "K"]],
    [["secrets"]],
    [["init", "--json"]],
  ])("prints a usage error only as text: %p", async (args) => {
    const { stdout, stderr, exitCode } = await relic(args);
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).not.toBe("");
  });

  const ADVICE = "A password is never taken as an argument: use the prompt or stdin.";
  test.each([
    ["Unexpected argument.", "password unlock", ["password", "unlock", "hunter2"]],
    ["Unexpected argument.", "password change", ["password", "change", "hunter2", "hunter2b"]],
    ["Unexpected argument.", "password", ["password", "hunter2"]],
    ["Unknown option.", "password unlock", ["password", "unlock", "--password=hunter2"]],
    ["Unknown option.", "password unlock", ["password", "unlock", "--password", "hunter2"]],
    ["Unknown option.", "password unlock", ["password", "unlock", "-phunter2"]],
    // A password can look like an option, so here not even the name of an option is repeated.
    ["Unknown option.", "password unlock", ["password", "unlock", "--hunter2"]],
    ["Unknown option.", "password set", ["password", "set", "--hunter2-and-more"]],
    ["Unknown option.", "password", ["password", "-hunter2"]],
  ])("never repeats a password typed as an argument: %s %s %p", async (start, path, args) => {
    const message = `${start} ${ADVICE} Run \`relic ${path} --help\` for usage.`;
    const text = await relic(args);
    expect(text.exitCode).toBe(1);
    expect(text.stdout).toBe("");
    expect(text.stderr).toContain(start);
    expect(text.stderr).toContain(ADVICE);

    const json = await relic([...args, "--json"]);
    expect(json.exitCode).toBe(1);
    expect(JSON.parse(json.stdout)).toEqual({ error: { code: "invalid_option", message } });
    for (const output of [text.stderr, json.stdout, json.stderr]) {
      expect(output).not.toContain("hunter2");
    }
  });

  const VALUE = "synthetic-9f3a";
  test.each([
    [["secrets", "set", "--json", "-e", "dev", "--", "KEY", VALUE]],
    [["secrets", "set", "KEY", VALUE, "-e", "dev", "--json"]],
    [["secrets", "set", "KEY", "-e", "dev", "--json", `--value=${VALUE}`]],
    [["secrets", "set", "KEY", "-e", "dev", "--json", `--${VALUE}`]],
    [["secrets", "set", "KEY", "-e", "dev", "--json", `--create-only=${VALUE}`]],
    [["secrets", VALUE, "--json"]],
    [["vault", "update", "--json", "--", "id", VALUE]],
    [["vault", VALUE, "--json"]],
    [["service-account", "create", "-n", "ci", VALUE, "--json"]],
    [["login", VALUE]],
    [["connect", "id", VALUE]],
    [["connect", `--token=${VALUE}`]],
    [["member", "help", VALUE]],
    [["mcp", "--mode", VALUE]],
    [["mcp", `--approval=${VALUE}`]],
    [["theme", "--mode", VALUE]],
    [["run", `--token=${VALUE}`, "--", "true"]],
    [[VALUE, "--json"]],
    [["--", VALUE]],
  ])("repeats no typed value on any stream or in a file: %p", async (args) => {
    const { stdout, stderr, exitCode } = await relic(args);
    expect(exitCode).toBe(1);
    expect(stdout).not.toContain("9f3a");
    expect(stderr).not.toContain("9f3a");
    if (args.includes("--json")) {
      expect(JSON.parse(stdout)).toEqual({
        error: { code: "invalid_option", message: expect.any(String) },
      });
    }
    for (const file of await readdir(home, { recursive: true, withFileTypes: true })) {
      // Bun keeps its own cache of the sources in the home folder.
      if (!file.isFile() || file.parentPath.includes(".bun")) continue;
      expect(await readFile(join(file.parentPath, file.name), "utf-8")).not.toContain(VALUE);
    }
  });

  test("never repeats a recovery code typed as an argument", async () => {
    for (const args of [
      ["recovery", "check", "HUNTER2"],
      ["recovery", "check", "--HUNTER2"],
      ["recovery", "HUNTER2"],
    ]) {
      const { stderr, stdout } = await relic(args);
      expect(stderr).toContain("A recovery code is never taken as an argument");
      expect(stderr + stdout).not.toContain("HUNTER2");
    }
  });

  test("never repeats a recovery code typed as an argument of unlock", async () => {
    for (const args of [["7K2M-SECRET"], ["--7K2M-SECRET"], ["--recovery-code", "7K2M-SECRET"]]) {
      const { stdout, stderr, exitCode } = await relic(["unlock", ...args]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("A recovery code is never taken as an argument");
      expect(stdout + stderr).not.toContain("7K2M");
    }
  });

  test("still suggests the password command that was meant", async () => {
    const { stderr } = await relic(["password", "unlok"]);
    expect(stderr).toContain("Unknown command. Did you mean `relic password unlock`?");
  });

  test("styles the help of a command where there is color", async () => {
    const { stdout, exitCode } = await relic(["telemetry", "--help"], { FORCE_COLOR: "1" });
    expect(exitCode).toBe(0);
    expect(stdout).toBe(
      [
        "Manage anonymous usage data collection",
        "",
        "\u001B[1mUsage\u001B[22m",
        "  relic telemetry [options] [command]",
        "",
        "\u001B[1mOptions\u001B[22m",
        "  -h, --help      \u001B[2mShow help\u001B[22m",
        "",
        "\u001B[1mCommands\u001B[22m",
        "  status          \u001B[2mShow telemetry status\u001B[22m",
        "  enable          \u001B[2mEnable telemetry\u001B[22m",
        "  disable         \u001B[2mDisable telemetry\u001B[22m",
        "  help [command]  \u001B[2mShow help for a command\u001B[22m",
        "",
      ].join("\n"),
    );
  });
});
