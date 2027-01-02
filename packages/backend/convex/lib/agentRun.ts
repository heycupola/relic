import { type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { createError, ErrorCode } from "./errors";
import { ErrorSeverity } from "./types";

export const agentApprovalValidator = v.union(
  // The person answered this request.
  v.literal("asked"),
  // The person allowed the same request earlier in this session.
  v.literal("session"),
  // The person approved a job pass earlier, and it covers this request.
  v.literal("pass"),
  // The person started the MCP server without approval.
  v.literal("off"),
);

export const agentDenialValidator = v.union(
  v.literal("declined"),
  v.literal("timeout"),
  v.literal("unavailable"),
  v.literal("policy"),
  v.literal("cancelled"),
  v.literal("failed"),
);

/** What happened after the request. Nothing here has room for a command or a value. */
export const agentOutcomeValidator = v.union(
  v.object({ type: v.literal("approved"), approval: agentApprovalValidator }),
  v.object({ type: v.literal("denied"), reason: agentDenialValidator }),
  v.object({
    type: v.literal("finished"),
    /** Absent when a signal ended the command, or when it never started. */
    exitCode: v.optional(v.number()),
    signal: v.optional(v.string()),
    timedOut: v.optional(v.boolean()),
    /** False when the command could not start after the approval. */
    started: v.optional(v.boolean()),
    durationMs: v.optional(v.number()),
  }),
);
export type AgentOutcome = Infer<typeof agentOutcomeValidator>;

export const MAX_AGENT_KEYS = 1000;
export const MAX_AGENT_RUNS = 200;
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const PROFILE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SIGNAL_PATTERN = /^SIG[A-Z0-9]{1,16}$/;

function invalid(message: string): never {
  createError({ code: ErrorCode.INVALID_ARGUMENTS, message, severity: ErrorSeverity.Medium });
}

function isWholeNumber(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Messages never repeat the input, because a client that is wrong about a field can send a value. */
export function assertAgentRequest(args: {
  keys?: readonly string[];
  rule?: number;
  profile?: string;
}): void {
  if (args.keys && args.keys.length > MAX_AGENT_KEYS) {
    invalid(`An agent request can name at most ${MAX_AGENT_KEYS} keys`);
  }
  if (args.keys?.some((key) => !KEY_PATTERN.test(key))) invalid("Invalid key name");
  if (args.rule !== undefined && !isWholeNumber(args.rule, 1, 1000)) invalid("Invalid policy rule");
  if (args.profile !== undefined && !PROFILE_PATTERN.test(args.profile)) {
    invalid("Invalid profile name");
  }
}

export function assertAgentOutcome(outcome: AgentOutcome): void {
  if (outcome.type !== "finished") return;
  if (outcome.exitCode !== undefined && !isWholeNumber(outcome.exitCode, -(2 ** 31), 2 ** 32)) {
    invalid("Invalid exit code");
  }
  if (outcome.signal !== undefined && !SIGNAL_PATTERN.test(outcome.signal)) {
    invalid("Invalid signal");
  }
  if (outcome.durationMs !== undefined && !isWholeNumber(outcome.durationMs, 0, 86_400_000)) {
    invalid("Invalid duration");
  }
}

export type AgentRunStatus = "requested" | "approved" | "denied" | "finished";

/** One run from its request and the entries that followed it. */
export function summarizeAgentRun(request: Doc<"actionLog">, entries: Doc<"actionLog">[]) {
  const find = (action: Doc<"actionLog">["action"]) =>
    entries.find((entry) => entry.action === action);
  const approved = find("agent.approved");
  const denied = find("agent.denied");
  const finished = find("agent.finished");
  const status: AgentRunStatus = finished
    ? "finished"
    : denied
      ? "denied"
      : approved
        ? "approved"
        : "requested";
  const decision = approved ?? denied;
  const asked = request.metadata;
  const result = finished?.metadata;
  return {
    id: request._id,
    status,
    requestedAt: request.timestamp,
    decidedAt: decision?.timestamp ?? null,
    finishedAt: finished?.timestamp ?? null,
    environment: request.environmentName ?? null,
    folder: asked?.folderName ?? null,
    keys: asked?.agentKeys ?? [],
    allKeys: asked?.allKeys === true,
    rule: asked?.agentRule ?? null,
    profile: asked?.agentProfile ?? null,
    approval: approved?.metadata?.agentApproval ?? null,
    denialReason: denied?.metadata?.agentDenial ?? null,
    started: finished ? result?.agentStarted !== false : null,
    exitCode: result?.exitCode ?? null,
    signal: result?.signal ?? null,
    timedOut: result?.timedOut === true,
    durationMs: result?.durationMs ?? null,
  };
}
