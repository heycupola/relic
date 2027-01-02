import { createLogger, trackEvent } from "@repo/logger";
import {
  hasSuggestion,
  type PolicySuggestionResult,
  requestCount,
  suggestionText,
} from "@repo/tui/utils/policySuggestion";
import pc from "picocolors";
import { readPolicyHistory, repoPath } from "../lib/agent-policy/history";
import {
  type AgentRequest,
  historyStart,
  MIN_REQUESTS,
  type PolicySuggestion,
  suggestPolicy,
  windowStart,
  WINDOW_DAYS,
} from "../lib/agent-policy/suggest";
import { reducePolicyText, unifiedDiff } from "../lib/agent-policy/toml-edit";
import { getApi } from "../lib/api";
import { hasActiveSession, NOT_LOGGED_IN_MESSAGE, parseConvexError } from "../lib/cli";
import { type ConfigResult, findConfig } from "../lib/config";
import { toFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { AgentPolicyError, parseAgentPolicy } from "../mcp/policy";

const log = createLogger("cli");

export interface AgentSuggestOptions {
  diff?: boolean;
  json?: boolean;
}

export interface AgentSuggestDeps {
  loadConfig: () => Promise<ConfigResult | null>;
  /** Requests of the project since a point in time. Needs a login. */
  listRequests: (projectId: string, since: number) => Promise<AgentRequest[]>;
  now: () => number;
}

const defaultDeps: AgentSuggestDeps = {
  loadConfig: findConfig,
  listRequests: async (projectId, since) => {
    if (!(await hasActiveSession())) throw new Error(NOT_LOGGED_IN_MESSAGE);
    return getApi().listAgentRequests(projectId, since);
  },
  now: Date.now,
};

export class SuggestError extends Error {
  override name = "SuggestError";
  readonly code = "no_config";
}

export interface SuggestResult {
  projectId: string;
  file: string;
  suggestion: PolicySuggestion;
  /** Empty when there is nothing to change. Null when the file can't be edited safely. */
  diff: string | null;
  /** The whole file with the suggestion, for editors. Null when there is no diff. */
  updated: string | null;
}

export async function buildSuggestion(deps: AgentSuggestDeps = defaultDeps) {
  const found = await deps.loadConfig();
  if (!found) {
    throw new SuggestError("No valid relic.toml found here. Run `relic init` to create one.");
  }
  const policy = parseAgentPolicy(found.config);
  if (policy.rules.length === 0 || policy.projectId === null) {
    throw new SuggestError(
      "relic.toml has no [[agent.commands]] entries, so there is nothing to make smaller. " +
        "See https://docs.withrelic.com/development/mcp for how to add one.",
    );
  }
  const now = deps.now();
  const text = await Bun.file(found.configPath).text();
  const [versions, requests, file] = await Promise.all([
    readPolicyHistory(found.configPath, text, historyStart(now)),
    deps.listRequests(policy.projectId, windowStart(now)),
    repoPath(found.configPath),
  ]);
  const suggestion = suggestPolicy(policy, versions, requests, now);
  const { entries, keys } = suggestion.reduction;
  const smaller =
    entries.length + keys.length === 0 ? text : reducePolicyText(text, suggestion.reduction);
  const diff = smaller === null ? null : unifiedDiff(file, text, smaller);
  return {
    projectId: policy.projectId,
    file,
    suggestion,
    diff,
    updated: diff ? smaller : null,
  } satisfies SuggestResult;
}

export function toSuggestJson({ projectId, file, suggestion, diff, updated }: SuggestResult) {
  const { since, requests, entries, unusedEnvironments } = suggestion;
  return {
    projectId,
    file,
    days: WINDOW_DAYS,
    minimumRequests: MIN_REQUESTS,
    since,
    requests,
    entries,
    unusedEnvironments,
    diff,
    updated,
  };
}

export function renderSuggestion({ suggestion, diff }: SuggestResult): string[] {
  const { entries, unusedEnvironments } = suggestion;
  const lines = ui.formatTable(
    [
      { header: "ENTRY", align: "right" },
      { header: "ENVIRONMENT" },
      { header: "REQUESTS", align: "right" },
      {
        header: "SUGGESTION",
        style: (cell, row) => (hasSuggestion(entries[row]!) ? cell : pc.dim(cell)),
      },
    ],
    entries.map((entry) => [
      String(entry.entry),
      entry.environment,
      requestCount(entry),
      suggestionText(entry),
    ]),
  );
  if (entries.some(({ uncertain }) => uncertain > 0)) {
    lines.push("", pc.dim("(+n?) can belong to another entry. Relic counts them as use."));
  }
  if (unusedEnvironments.length > 0) {
    lines.push("", `No agent used ${unusedEnvironments.join(", ")}.`);
  }
  if (diff) {
    const color = (line: string) =>
      line.startsWith("+") ? pc.green(line) : line.startsWith("-") ? pc.red(line) : line;
    lines.push(
      "",
      ...diff
        .trimEnd()
        .split("\n")
        .map((line) => color(ui.toTerminalText(line))),
    );
  }
  return lines;
}

export async function agentSuggest(
  options: AgentSuggestOptions,
  _command?: unknown,
  deps: AgentSuggestDeps = defaultDeps,
): Promise<void> {
  const quiet = !!options.json || !!options.diff;
  const spinner = ora({ text: "Comparing the agent policy...", isSilent: quiet }).start();
  try {
    const result = await buildSuggestion(deps);
    spinner.stop();
    trackEvent("cli_command_executed", { command: "agent_suggest" });
    if (options.json) return printJson(toSuggestJson(result));
    if (result.diff === null) {
      ui.err.warn(
        "Relic can't write this relic.toml as a diff. Use one [[agent.commands]] table for each entry, or make the changes by hand.",
      );
    }
    if (options.diff) {
      if (result.diff) process.stdout.write(result.diff);
      return;
    }
    for (const line of renderSuggestion(result)) ui.out.line(line);
    ui.out.blank();
    ui.out.hint(
      `Agents made ${ui.plural(result.suggestion.requests, "request")} in the last ${WINDOW_DAYS} days. ` +
        "Relic sees which keys a command was given, not which ones it read.",
    );
    if (result.diff) {
      ui.out.hint(
        "Nothing was changed. To apply it, run `relic agent suggest --diff | git apply`.",
      );
    }
  } catch (err) {
    log.error("Agent suggest failed", err);
    const message = err instanceof AgentPolicyError ? err.message : parseConvexError(err).message;
    if (options.json) printJsonError(toFailure(err));
    spinner.stop();
    ui.err.fail(message);
    await exitWithTelemetry(1);
  }
}

/** The suggestion for the terminal UI. It can show another project than the one linked here. */
export async function suggestForTui(
  projectId: string,
  deps: AgentSuggestDeps = defaultDeps,
): Promise<PolicySuggestionResult> {
  const found = await deps.loadConfig();
  if (found?.config.project_id !== projectId) {
    return { problem: "Start relic in a folder linked to this project to compare its policy." };
  }
  try {
    return {
      entries: (await buildSuggestion({ ...deps, loadConfig: async () => found })).suggestion
        .entries,
    };
  } catch (err) {
    // These two never repeat a value from the file. Other errors are for the log.
    if (err instanceof AgentPolicyError) return { problem: err.message };
    if (err instanceof SuggestError) {
      return { problem: "relic.toml has no agent policy, so there is nothing to make smaller." };
    }
    throw err;
  }
}
