import { createLogger, trackEvent } from "@repo/logger";
import {
  type AgentPass,
  type AgentPassStore,
  passEntries,
  passEnvironments,
  passKeys,
  passRuns,
  passTimeLeft,
} from "@repo/tui/utils/agentPasses";
import pc from "picocolors";
import { endPasses, isPassId, listPasses, passDirectory } from "../lib/agent-pass";
import { printJson, printJsonError } from "../lib/json";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");

export interface AgentPassOptions {
  json?: boolean;
}

/** Without the process ID, which means nothing to a reader. */
export function toPassesJson(passes: readonly AgentPass[]) {
  return { passes: passes.map(({ pid: _pid, ...pass }) => pass) };
}

export function renderPasses(passes: readonly AgentPass[], now = Date.now()): string[] {
  return ui.formatTable(
    [
      { header: "PASS" },
      { header: "TIME LEFT" },
      { header: "RUNS LEFT" },
      { header: "ENTRIES", style: pc.dim },
      { header: "ENVIRONMENT" },
      { header: "KEYS" },
    ],
    passes.map((pass) => [
      pass.id,
      passTimeLeft(pass, now),
      passRuns(pass),
      passEntries(pass),
      passEnvironments(pass),
      passKeys(pass),
    ]),
  );
}

export async function agentPasses(
  options: AgentPassOptions,
  _command?: unknown,
  directory = passDirectory(),
): Promise<void> {
  const passes = await listPasses(directory);
  trackEvent("cli_command_executed", { command: "agent_passes", count: passes.length });
  if (options.json) return printJson(toPassesJson(passes));
  if (passes.length === 0) return ui.out.note("No agent has a job pass now.");
  for (const line of renderPasses(passes)) ui.out.line(ui.toTerminalText(line));
  ui.out.blank();
  ui.out.hint("End them with `relic agent end`, or one with `relic agent end <pass>`.");
}

export async function agentEnd(
  id: string | undefined,
  options: AgentPassOptions,
  _command?: unknown,
  directory = passDirectory(),
): Promise<void> {
  const fail = (code: "invalid_option" | "item_not_found" | "failed", message: string) => {
    if (options.json) printJsonError(code, message);
    else ui.err.fail(message);
    return exitWithTelemetry(1);
  };
  if (id !== undefined && !isPassId(id)) {
    return fail("invalid_option", "That is not a pass. List them with `relic agent passes`.");
  }
  try {
    const active = (await listPasses(directory)).map((pass) => pass.id);
    if (id !== undefined && !active.includes(id)) {
      return await fail("item_not_found", "This pass is not active.");
    }
    const results = await endPasses(id === undefined ? active : [id], directory);
    trackEvent("cli_command_executed", { command: "agent_end", count: results.length });
    const open = results.filter(({ ended }) => !ended);
    if (open.length > 0) {
      return await fail(
        "failed",
        `${ui.plural(open.length, "pass", "passes")} did not end: ${open.map((pass) => pass.id).join(", ")}. Close the agent to end it.`,
      );
    }
    if (options.json) return printJson({ ended: results.map((pass) => pass.id) });
    if (results.length === 0) return ui.out.note("No agent has a job pass now.");
    ui.out.ok(`Ended ${ui.plural(results.length, "pass", "passes")}. Their commands were stopped.`);
  } catch (err) {
    log.error("Agent end failed", err);
    await fail("failed", "Could not end the job passes. Close the agent to end them.");
  }
}

/** The same passes for the terminal UI, which shows one project. */
export const passStoreForTui: AgentPassStore = {
  async list(projectId) {
    return (await listPasses()).filter((pass) => pass.projectId === projectId);
  },
  async end(id) {
    return (await endPasses([id])).every(({ ended }) => ended);
  },
};
