/** Help, the first-run text and parse errors: one layout for the root and every subcommand. */
import type { EventEmitter } from "node:events";
import type { Command, CommanderError, Help, Option } from "commander";
import pc from "picocolors";
import { GUTTER, mark, primary, secondary, width, wrap } from "./ui";

const INDENT = "  ";
const MAX_TERM = 32;
const MAX_WIDTH = 100;

type Row = [term: string, description: string];

interface Block {
  title: string;
  /** Terms with a dim description beside them. */
  rows?: Row[];
  /** Lines printed as they are. */
  lines?: string[];
  /** Keeps its own term column instead of the one the screen shares. */
  own?: boolean;
}

export interface RootHelp {
  version: string;
  description: string;
  /** Commands in the order and under the titles the root help lists them. */
  groups: Array<{ label: string; commands: string[] }>;
  examples: string[];
  docs: string;
}

/** The mark with the name, version and description beside it. */
function brand(root: Pick<RootHelp, "version" | "description">): string[] {
  return mark([`${pc.bold("relic")} ${pc.dim(root.version)}`, pc.dim(root.description)]);
}

function entry([term, description]: Row, termWidth: number, lineWidth: number): string[] {
  const column = INDENT.length + termWidth + GUTTER.length;
  const text = wrap(description, Math.max(lineWidth - column, 24)).map(secondary);
  const under = text.map((line) => " ".repeat(column) + line);
  // A term wider than its column gets a line of its own.
  if (width(term) > termWidth) return [INDENT + term, ...under];
  if (text.length === 0) return [INDENT + term];
  return [
    INDENT + term + " ".repeat(termWidth - width(term)) + GUTTER + text[0],
    ...under.slice(1),
  ];
}

function render(blocks: Block[], lineWidth: number): string[] {
  const widest = (rows: Row[]) => Math.max(0, ...rows.map(([term]) => width(term)));
  const shared = Math.min(
    MAX_TERM,
    widest(blocks.flatMap((block) => (block.own ? [] : (block.rows ?? [])))),
  );
  return blocks
    .filter((block) => block.rows?.length || block.lines?.length)
    .flatMap((block) => [
      "",
      pc.bold(block.title),
      ...(block.lines ?? []).map((line) => INDENT + line),
      ...(block.rows ?? []).flatMap((row) =>
        entry(row, block.own ? widest(block.rows!) : shared, lineWidth),
      ),
    ]);
}

/**
 * Text a command adds after its help, in the layout of the blocks above it: a short line that
 * ends in a colon is a title, and an example loses its "$".
 */
export function formatHelpText(text: string): string[] {
  const lines = text.replace(/^\n+|\s+$/g, "").split("\n");
  return lines.map((line, index) => {
    const title = /^(\S.{0,38}):$/.exec(line);
    if (title && !lines[index - 1]) return pc.bold(title[1]!);
    return primary(line.replace(/^(\s+)\$ /, "$1"));
  });
}

const added = new WeakMap<Command, string>();

/**
 * `addHelpText("after", …)` makes commander print the text itself, after the help. This takes
 * the text over, once, so that it is laid out with the rest.
 */
function addedText(command: Command): string {
  let text = added.get(command);
  if (text === undefined) {
    const chunks: string[] = [];
    const context = { error: false, command, write: (chunk: string) => chunks.push(chunk) };
    // A command is an event emitter, which its types leave out.
    const events = command as unknown as EventEmitter;
    for (const listener of events.listeners("afterHelp")) listener(context);
    events.removeAllListeners("afterHelp");
    text = chunks.join("");
    added.set(command, text);
  }
  return text;
}

function commandHelp(command: Command, helper: Help, lineWidth: number): string[] {
  const blocks: Block[] = [
    { title: "Usage", lines: [helper.commandUsage(command)] },
    {
      title: "Arguments",
      rows: helper
        .visibleArguments(command)
        .map((argument) => [helper.argumentTerm(argument), helper.argumentDescription(argument)]),
    },
    {
      title: "Options",
      rows: helper
        .visibleOptions(command)
        .map((option) => [helper.optionTerm(option), helper.optionDescription(option)]),
    },
    {
      title: "Commands",
      rows: helper
        .visibleCommands(command)
        .map((sub) => [
          helper.subcommandTerm(sub).replace(" [options]", ""),
          helper.subcommandDescription(sub),
        ]),
    },
  ];
  const extra = formatHelpText(addedText(command));
  return [
    ...wrap(helper.commandDescription(command), lineWidth),
    ...render(blocks, lineWidth),
    ...(extra.some(Boolean) ? ["", ...extra] : []),
  ];
}

function rootHelp(command: Command, helper: Help, root: RootHelp, lineWidth: number): string[] {
  const commands = new Map(helper.visibleCommands(command).map((sub) => [sub.name(), sub]));
  const listed = new Set(root.groups.flatMap((group) => group.commands));
  const unlisted = [...commands.keys()].filter((name) => !listed.has(name));
  // A command nobody put in a group still has to show up.
  const groups = unlisted.length
    ? [...root.groups, { label: "More", commands: unlisted }]
    : root.groups;

  const blocks: Block[] = [
    {
      title: "Usage",
      own: true,
      rows: [
        ["relic", "Open the terminal UI"],
        ["relic <command> [options]", ""],
      ],
    },
    ...groups.map((group) => ({
      title: group.label,
      rows: group.commands.flatMap((name): Row[] => {
        const sub = commands.get(name);
        return sub ? [[name, helper.subcommandDescription(sub)]] : [];
      }),
    })),
    {
      title: "Options",
      rows: helper
        .visibleOptions(command)
        .map((option): Row => [helper.optionTerm(option), helper.optionDescription(option)]),
    },
    { title: "Examples", lines: root.examples },
  ];
  const next = `Run \`relic <command> --help\` for one command. Docs: ${root.docs}`;
  return [
    ...brand(root),
    ...render(blocks, lineWidth),
    "",
    ...wrap(next, lineWidth).map(secondary),
  ];
}

/**
 * For `configureOutput`. Commander strips colors by rules of its own, and the layout has already
 * chosen between bold and backticks by the rules the rest of the output follows.
 */
export const helpColors = {
  getOutHasColors: () => pc.isColorSupported,
  getErrHasColors: () => pc.isColorSupported,
};

/** The `formatHelp` of commander for the root program. Subcommands created after it inherit it. */
export function createHelpFormatter(root: RootHelp): (command: Command, helper: Help) => string {
  return (command, helper) => {
    const lineWidth = Math.min(helper.helpWidth ?? 80, MAX_WIDTH);
    const lines = command.parent
      ? commandHelp(command, helper, lineWidth)
      : rootHelp(command, helper, root, lineWidth);
    while (lines[0] === "") lines.shift();
    return `${lines.join("\n")}\n`;
  };
}

/** What a new installation prints once, before its first command. */
export function firstRunText(root: Pick<RootHelp, "version" | "description">): string {
  const start: Block = {
    title: "Get started",
    rows: [
      ["relic login", "Sign in to your account"],
      ["relic", "Create a project"],
      ["relic init", "Link this directory"],
      ["relic --help", "See all commands"],
    ],
  };
  const telemetry =
    "Relic collects anonymous usage data. Run `relic telemetry disable` to opt out.";
  return `${[...brand(root), ...render([start], 80), "", secondary(telemetry), ""].join("\n")}\n`;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length]!;
}

function closest(word: string, candidates: string[]): string | undefined {
  const [best] = candidates
    .map((candidate) => ({ candidate, edits: distance(word, candidate) }))
    .filter(({ edits }) => edits <= Math.max(1, Math.floor(word.length * 0.4)))
    .sort((a, b) => a.edits - b.edits);
  return best?.candidate;
}

/** The option of the command that a token such as `-e`, `-edev` or `--environment=dev` names. */
function optionOf(command: Command, token: string): Option | undefined {
  const name = token.startsWith("--") ? token.split("=")[0]! : token.slice(0, 2);
  return command.options.find((option) => option.long === name || option.short === name);
}

/** Whether the token is an option of the command whose value is the next token. */
function takesNext(command: Command, token: string, next: string | undefined): boolean {
  const option = optionOf(command, token);
  if (!option || next === undefined || (token !== option.long && token !== option.short)) {
    return false;
  }
  return option.required || (option.optional && !next.startsWith("-"));
}

/** The command the arguments reach, such as `relic secrets set`, and the arguments after it. */
function reach(root: Command, argv: string[]): { command: Command; rest: string[] } {
  let command = root;
  let start = 0;
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!;
    if (token.startsWith("-")) {
      if (takesNext(command, token, argv[index + 1])) index++;
      continue;
    }
    const next = command.commands.find((sub) => sub.name() === token);
    if (!next) break;
    command = next;
    start = index + 1;
  }
  return { command, rest: argv.slice(start) };
}

/**
 * The word that was meant as a command of the group. The search ends at an option the group does
 * not have: the word after it can be its value, even a secret one, so it is not repeated. Only
 * `--json` is known to take no value anywhere.
 */
function commandWord(command: Command, rest: string[]): string | undefined {
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index]!;
    if (token === "--") return undefined;
    if (!token.startsWith("-")) return token;
    if (token !== "--json" && !optionOf(command, token)) return undefined;
    if (takesNext(command, token, rest[index + 1])) index++;
  }
  return undefined;
}

function pathOf(command: Command): string {
  return command.parent ? `${pathOf(command.parent)} ${command.name()}` : command.name();
}

function printsJson(command: Command): boolean {
  return (
    command.options.some((option) => option.long === "--json") || command.commands.some(printsJson)
  );
}

/**
 * Whether the arguments before `--` ask for JSON from a command that can print it, or from a group
 * with such a command at any depth: a mistyped command reaches only its group.
 */
export function wantsJson(root: Command, argv: string[]): boolean {
  const end = argv.indexOf("--");
  const own = end === -1 ? argv : argv.slice(0, end);
  return own.includes("--json") && printsJson(reach(root, own).command);
}

function isUnderPassword(command: Command): boolean {
  if (command.name() === "password") return true;
  return command.parent ? isUnderPassword(command.parent) : false;
}

/**
 * A parse error of commander as one message: what is wrong, then the one next step. `ui` puts the
 * first sentence on the status line and the rest under it.
 */
export function parseErrorMessage(error: CommanderError, root: Command, argv: string[]): string {
  const text = error.message.replace(/^error:\s*/i, "");
  const [first = ""] = text.split("\n");
  const quoted = /'(.+?)'/.exec(first)?.[1] ?? "";
  const { command, rest } = reach(root, argv);
  const path = pathOf(command);
  const usage = `Run \`${path} --help\` for usage.`;

  const similarCommand = (name: string) =>
    closest(
      name,
      command.commands.map((sub) => sub.name()),
    );

  // What was typed here can be a password, so it is not repeated.
  if (isUnderPassword(command)) {
    const advice = `A password is never taken as an argument: use the prompt or stdin. ${usage}`;
    switch (error.code) {
      case "commander.unknownCommand": {
        const similar = similarCommand(quoted);
        if (similar) return `Unknown command. Did you mean \`${path} ${similar}\`?`;
        return `Unexpected argument. ${advice}`;
      }
      case "commander.excessArguments":
        return `Unexpected argument. ${advice}`;
      case "commander.unknownOption": {
        // `-psecret` holds its value without a `=`.
        const name = quoted.startsWith("--") ? quoted.split("=")[0]! : quoted.slice(0, 2);
        return `Unknown option ${name}. ${advice}`;
      }
    }
  }

  const unknownCommand = (name: string) => {
    const similar = similarCommand(name);
    // One next step: the command that was probably meant, or else where the commands are listed.
    const next = similar
      ? `Did you mean \`${path} ${similar}\`?`
      : `Run \`${path} --help\` to see the commands.`;
    return `Unknown command "${name}". ${next}`;
  };

  switch (error.code) {
    case "commander.unknownCommand":
      return unknownCommand(quoted);
    case "commander.excessArguments": {
      const got = /Expected (\d+) arguments? but got \d+: (.+?)\.?$/.exec(first);
      const extra = got ? got[2]!.split(", ").slice(Number(got[1])) : [];
      if (extra.length === 0) break;
      // A group of commands takes no arguments of its own, so the word was meant as a command.
      if (command.commands.length > 0) return unknownCommand(extra[0]!);
      const list = extra.map((argument) => `"${argument}"`).join(", ");
      return `Unexpected argument${extra.length > 1 ? "s" : ""} ${list}. ${usage}`;
    }
    case "commander.missingArgument":
      return `Missing argument <${quoted}>. ${usage}`;
    case "commander.missingMandatoryOptionValue":
      return `Missing option ${quoted}. ${usage}`;
    case "commander.optionMissingArgument":
      return `Option ${quoted} needs a value. ${usage}`;
    case "commander.unknownOption": {
      // Commander checks the options first, also when the mistake is the name of the command.
      if (command.commands.length > 0 && command.registeredArguments.length === 0) {
        const word = commandWord(command, rest);
        if (word !== undefined) return unknownCommand(word);
      }
      if (argv.includes("run")) {
        return `Unknown option ${quoted}. If it is for your command, put it after \`--\`: \`relic run -e <environment> -- <command> ${quoted}\``;
      }
      const similar = /\(Did you mean (.+?)\?\)/.exec(text)?.[1];
      return `Unknown option ${quoted}. ${similar ? `Did you mean \`${similar}\`?` : usage}`;
    }
  }

  const message = first.charAt(0).toUpperCase() + first.slice(1);
  return /\.\s+\S/.test(message) ? message : `${message.replace(/\.$/, "")}. ${usage}`;
}
