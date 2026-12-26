import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command, CommanderError, Option } from "commander";
import { createHelpFormatter, firstRunText, formatHelpText, parseErrorMessage } from "./help";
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

  test("names an unknown command and the closest one there is", async () => {
    expect(await message("sercets")).toBe(
      'Unknown command "sercets". Did you mean `relic secrets`?',
    );
    expect(await message("deploy")).toBe(
      'Unknown command "deploy". Run `relic --help` to see the commands.',
    );
    expect(await message("telemetry", "enabel")).toBe(
      'Unknown command "enabel". Did you mean `relic telemetry enable`?',
    );
    expect(await message("telemetry", "now")).toBe(
      'Unknown command "now". Run `relic telemetry --help` to see the commands.',
    );
  });

  test("names only the arguments that are too many", async () => {
    expect(await message("login", "now")).toBe(
      'Unexpected argument "now". Run `relic login --help` for usage.',
    );
    expect(await message("login", "a", "b")).toBe(
      'Unexpected arguments "a", "b". Run `relic login --help` for usage.',
    );
    expect(await message("secrets", "get", "API_KEY", "production")).toBe(
      'Unexpected argument "production". Run `relic secrets get --help` for usage.',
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

  test("names the unknown command before an option it was given", async () => {
    expect(await message("sercets", "--json")).toBe(
      'Unknown command "sercets". Did you mean `relic secrets`?',
    );
    expect(await message("--json", "sercets")).toBe(
      'Unknown command "sercets". Did you mean `relic secrets`?',
    );
    expect(await message("secrets", "gett", "--nope")).toBe(
      'Unknown command "gett". Did you mean `relic secrets get`?',
    );
    expect(await message("secrets", "-e", "dev", "publish", "--nope")).toBe(
      'Unknown command "publish". Run `relic secrets --help` to see the commands.',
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

  test("keeps the words of commander for any other error", async () => {
    expect(await message("secrets", "set", "API_KEY", "-e", "dev", "--scope", "all")).toBe(
      "Option '--scope <scope>' argument 'all' is invalid. Allowed choices are client, server.",
    );
    expect(await message("secrets", "get", "API_KEY", "--json", "--reveal")).toBe(
      "Option '--reveal' cannot be used with option '--json'. Run `relic secrets get --help` for usage.",
    );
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

  test("greets a new installation once, on stderr, and lists every command in a group", async () => {
    const first = await relic(["--help"]);
    expect(first.exitCode).toBe(0);
    expect(first.stderr).toContain("Get started\n  relic login   Sign in to your account\n");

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

    const second = await relic(["--help"]);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(first.stdout);
  });

  test("reports a mistyped command in one line on stderr and exits with 1", async () => {
    const result = await relic(["sercets"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toEndWith(' Unknown command "sercets". Did you mean `relic secrets`?\n');
  });

  test.each([
    ["Missing option -e, --environment <name>.", ["history", "K", "--json"]],
    ["Missing option --to <version>.", ["rollback", "K", "-e", "dev", "--json", "--yes"]],
    ["Missing option --every <days>.", ["rotation", "set", "K", "--json"]],
    ["Missing option -e, --environment <name>.", ["import", "--json"]],
    ["Missing option -e, --environment <name>.", ["secrets", "--json", "--details"]],
    ["Missing argument <key>.", ["history", "-e", "dev", "--json"]],
    ["Unknown option --nope.", ["password", "unlock", "--json", "--nope"]],
    ['Unknown command "sercets".', ["sercets", "--json"]],
    ['Unknown command "invite".', ["member", "invite", "--json", "x@example.test"]],
    ['Unknown command "nope".', ["service-account", "nope", "--json"]],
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
    ["Unknown option --password.", "password unlock", ["password", "unlock", "--password=hunter2"]],
    [
      "Unknown option --password.",
      "password unlock",
      ["password", "unlock", "--password", "hunter2"],
    ],
    ["Unknown option -p.", "password unlock", ["password", "unlock", "-phunter2"]],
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
