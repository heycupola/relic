import { basename } from "node:path";
import { createLogger, trackEvent } from "@repo/logger";
import {
  agentRunFailed,
  agentRunKeys,
  type AgentRunList,
  agentRunLocation,
  agentRunResult,
} from "@repo/tui/utils/agentRuns";
import type { Command } from "commander";
import pc from "picocolors";
import { agentEnd, agentPasses } from "./agent-pass";
import { agentReceipts, agentVerify } from "./agent-receipt";
import { agentSuggest } from "./agent-suggest";
import { type AgentRefusal, checkToolCall } from "../lib/agent-guard";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { toFailure } from "../lib/failure";
import { formatRelativeTime } from "../lib/history";
import { printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");
const DEFAULT_RUNS = 20;
const MAX_RUNS = 200;
/** With more secret files than this, a list of options to leave them out is no help. */
const SHOWN_FILES = 20;

/** What a PreToolUse hook prints to refuse a call. Printing nothing lets the call go on. */
export interface HookDenial {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "deny";
    permissionDecisionReason: string;
  };
}

/** Tells the agent what was stopped and what to do instead. Only file names, never a path or value. */
function refusalReason(refusal: AgentRefusal): string {
  if (refusal.kind === "too-many-files") {
    return (
      "Relic stopped this search because the folder has too many files to check for secrets. " +
      "Search a smaller folder, such as the source folder of the project."
    );
  }
  if (refusal.kind === "person") {
    const what = refusal.command === "relic" ? "Relic's terminal UI" : `\`${refusal.command}\``;
    return (
      `Relic stopped this call because a person has to run ${what}. ` +
      "Do not run it another way. Ask the user to run it in their own terminal."
    );
  }
  if (refusal.kind === "values") {
    return (
      `Relic stopped this call because \`${refusal.command}\` hands out secret values without an approval or the agent policy. ` +
      "Do not run it another way. Use Relic's run-with-secrets if you have that tool, " +
      "or ask the user to run the command in their own terminal."
    );
  }
  if (refusal.kind === "unclear") {
    return (
      "Relic stopped this call because it can't tell which Relic command it runs. " +
      "Write the name of the command out instead of using a variable."
    );
  }
  if (refusal.kind === "file") {
    return (
      `Relic stopped this call because ${JSON.stringify(basename(refusal.file))} can hold secrets in plain text. ` +
      "Do not read it another way. Use Relic's check-keys to check which names exist, " +
      "or ask the user to run the command in their own terminal."
    );
  }
  const { files, exclude } = refusal;
  const shown = files.slice(0, SHOWN_FILES).map((file) => JSON.stringify(file));
  const more = files.length > SHOWN_FILES ? ` and ${files.length - SHOWN_FILES} more` : "";
  return (
    `Relic stopped this search because it would read files that can hold secrets in plain text: ${shown.join(", ")}${more}. ` +
    (files.length > SHOWN_FILES
      ? "Search a folder without them."
      : `Leave them out with ${exclude}, or search a folder without them.`)
  );
}

/** Decides about one PreToolUse event. Throws when the event is not in the format it knows. */
export async function guardToolCall(raw: string): Promise<HookDenial | null> {
  const event: unknown = JSON.parse(raw);
  if (typeof event !== "object" || event === null) throw new Error("Expected a JSON object");
  const { tool_name: tool, tool_input: input, cwd } = event as Record<string, unknown>;
  if (typeof tool !== "string" || typeof input !== "object" || input === null) {
    throw new Error("Expected tool_name and tool_input");
  }
  const refusal = await checkToolCall({
    tool,
    input: input as Record<string, unknown>,
    cwd: typeof cwd === "string" ? cwd : process.cwd(),
  });
  if (!refusal) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: refusalReason(refusal),
    },
  };
}

export interface AgentLogOptions {
  project?: string;
  limit?: string;
  json?: boolean;
}

export function toAgentLogJson(projectId: string, list: AgentRunList, now = Date.now()) {
  return {
    projectId,
    projectName: list.projectName,
    hasMore: list.hasMore,
    runs: list.runs.map((run) => ({ ...run, result: agentRunResult(run, now) })),
  };
}

export function renderAgentLog(list: AgentRunList, now = Date.now()): string[] {
  return ui.formatTable(
    [
      { header: "WHEN", style: pc.dim },
      {
        header: "RESULT",
        style: (cell, row) => (agentRunFailed(list.runs[row]!) ? pc.yellow(cell) : cell),
      },
      { header: "ENVIRONMENT" },
      { header: "RULE", style: pc.dim },
      { header: "BY", style: pc.dim },
      { header: "KEYS" },
    ],
    list.runs.map((run) => [
      formatRelativeTime(run.requestedAt, now),
      agentRunResult(run, now),
      agentRunLocation(run),
      run.rule === null ? "-" : String(run.rule),
      run.userEmail ?? "unknown",
      agentRunKeys(run),
    ]),
  );
}

export async function agentLog(options: AgentLogOptions): Promise<void> {
  const limit = options.limit === undefined ? DEFAULT_RUNS : Number(options.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RUNS) {
    const message = `--limit must be a whole number from 1 to ${MAX_RUNS}`;
    if (options.json) printJsonError("invalid_option", message);
    else ui.err.fail(message);
    return exitWithTelemetry(1);
  }

  const spinner = ora({ text: "Loading agent runs...", isSilent: !!options.json }).start();
  try {
    if (!(await hasActiveSession())) throw new Error(NOT_LOGGED_IN_MESSAGE);
    const projectId = await resolveProjectIdWithConfig(options.project);
    if (!projectId) {
      spinner.stop();
      if (options.json) printJsonError("no_config", PROJECT_ID_REQUIRED_MESSAGE);
      else ui.err.fail(PROJECT_ID_REQUIRED_MESSAGE);
      return await exitWithTelemetry(1);
    }
    const list = await getApi().listAgentRuns({ projectId, limit });
    spinner.stop();
    trackEvent("cli_command_executed", { command: "agent_log", count: list.runs.length });

    if (options.json) {
      printJson(toAgentLogJson(projectId, list));
      return;
    }
    if (list.runs.length === 0) {
      ui.out.note("No agent has asked to run a command in this project yet.");
      return;
    }
    for (const line of renderAgentLog(list)) ui.out.line(line);
    if (list.hasMore && limit < MAX_RUNS) {
      ui.out.blank();
      ui.out.hint(`Show more with \`relic agent log --limit ${Math.min(limit * 5, MAX_RUNS)}\``);
    }
  } catch (err) {
    log.error("Agent log failed", err);
    if (options.json) printJsonError(toFailure(err));
    spinner.fail(parseConvexError(err).message);
    await exitWithTelemetry(1);
  }
}

export function registerAgentCommands(program: Command): void {
  const agent = program.command("agent").description("See and limit what coding agents do");

  agent
    .command("log")
    .description("List what agents asked to run in this project, and what came of it")
    .option("-p, --project <id>", "Project ID (overrides relic.toml)")
    .option("--limit <n>", `Newest runs to show, up to ${MAX_RUNS} (default: ${DEFAULT_RUNS})`)
    .option("--json", "Print machine-readable JSON")
    .addHelpText(
      "after",
      `
Shows key names, the policy entry and the result. Commands are not recorded,
because their arguments can contain secrets.

Examples:
  relic agent log
  relic agent log --limit 100 --json`,
    )
    .action(agentLog);

  agent
    .command("suggest")
    .description("Propose a smaller agent policy from what agents asked for in 30 days")
    .option("--diff", "Print only the diff, for `git apply`")
    .option("--json", "Print machine-readable JSON")
    .addHelpText(
      "after",
      `
Compares [[agent.commands]] in relic.toml with the record of agent runs. It
changes nothing by itself, and suggests nothing from fewer than 20 requests or
for an entry that changed in the last 30 days.

Relic sees which keys a command was given, not which ones it read.

Examples:
  relic agent suggest
  relic agent suggest --diff | git apply`,
    )
    .action(agentSuggest);

  agent
    .command("passes")
    .description("List the job passes that agents have on this computer")
    .option("--json", "Print machine-readable JSON")
    .addHelpText(
      "after",
      `
A job pass lets an agent run a few commands several times after one approval.
Shows the entries of [[agent.commands]] that a pass covers, and never the
command, because its arguments can contain secrets.

Examples:
  relic agent passes
  relic agent passes --json`,
    )
    .action(agentPasses);

  agent
    .command("end [pass]")
    .description("End the job passes on this computer, and stop their commands")
    .option("--json", "Print machine-readable JSON")
    .addHelpText(
      "after",
      `
Without a pass, it ends all of them. Commands that still run under a pass are
stopped, and their database leases end.

Examples:
  relic agent end
  relic agent end pass_0123456789abcdef`,
    )
    .action(agentEnd);

  agent
    .command("receipts [pass]")
    .description("List the signed receipts of the job passes on this computer")
    .option("--json", "Export the receipts as JSON")
    .addHelpText(
      "after",
      `
Relic writes one receipt when you approve a job pass and one when it ends. A
receipt has the policy entries, the key names and the result of each run, and
never a command or a value.

Examples:
  relic agent receipts
  relic agent receipts pass_0123456789abcdef
  relic agent receipts --json > receipts.json`,
    )
    .action(agentReceipts);

  agent
    .command("verify [file]")
    .description("Check the signatures and the order of job pass receipts, without a network")
    .option("--key <fingerprint...>", "Fingerprint of a computer whose receipts you trust")
    .option("--json", "Print machine-readable JSON")
    .addHelpText(
      "after",
      `
Without a file, it checks the receipts on this computer. With one, it checks an
export of \`relic agent receipts --json\`. For an export of another computer, ask
its owner for the fingerprint that \`relic agent verify\` shows there.

Exits with 1 when a receipt was changed, moved or removed from the middle, or
when its key is unknown.

Examples:
  relic agent verify
  relic agent verify receipts.json --key SHA256:...`,
    )
    .action(agentVerify);

  agent
    .command("guard")
    .description("Claude Code hook: refuse a tool call that reads secrets")
    .addHelpText(
      "after",
      `
Reads one PreToolUse event as JSON from stdin. The Relic plugin for Claude Code
runs it for you: https://docs.withrelic.com/guides/coding-agents

It stops the reads of .env and key files that it knows, searches of a folder
that would reach such a file, and Relic commands that hand out values, such as
relic run and relic export. A script can still open the file, so delete it once its values are in
Relic.`,
    )
    .action(async () => {
      try {
        const denial = await guardToolCall(await Bun.stdin.text());
        if (denial) console.log(JSON.stringify(denial));
      } catch {
        // Claude Code shows this and lets the call go on. The event itself can hold a secret.
        console.error("Relic could not read this hook event, so the call was not checked.");
        process.exitCode = 1;
      }
    });
}
