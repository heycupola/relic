import type { api } from "@repo/backend";
import type { FunctionReturnType } from "convex/server";

export type AgentRunList = FunctionReturnType<typeof api.agentRun.listAgentRuns>;
export type AgentRun = AgentRunList["runs"][number];

/** Longer than an approval can wait and a command can run, so an older open run has no result. */
const OPEN_RUN_MS = 30 * 60_000;

const DENIALS: Record<NonNullable<AgentRun["denialReason"]>, string> = {
  declined: "declined",
  timeout: "not answered",
  unavailable: "no prompt",
  policy: "refused",
  cancelled: "cancelled",
  failed: "failed",
};

/** What came of a run, in a word or two. The CLI and the terminal UI say it the same way. */
export function agentRunResult(run: AgentRun, now = Date.now()): string {
  const isOpen = now - run.requestedAt < OPEN_RUN_MS;
  switch (run.status) {
    case "requested":
      return isOpen ? "waiting" : "unknown";
    case "approved":
      return isOpen ? "running" : "unknown";
    case "denied":
      return DENIALS[run.denialReason ?? "failed"];
    case "finished":
      if (run.started === false) return "not started";
      if (run.timedOut) return "time limit";
      if (run.signal) return run.signal;
      return run.exitCode === null ? "unknown" : `exit ${run.exitCode}`;
  }
}

/** Whether a run ended the way it should not have. A refusal is a normal answer. */
export function agentRunFailed(run: AgentRun): boolean {
  return run.status === "finished" && run.exitCode !== 0;
}

export function agentRunKeys(run: AgentRun): string {
  if (run.allKeys) return "all keys";
  return run.keys.length > 0 ? run.keys.join(", ") : "-";
}

export function agentRunLocation(run: AgentRun): string {
  if (!run.environment) return "-";
  return run.folder ? `${run.environment}/${run.folder}` : run.environment;
}
