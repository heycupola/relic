import { getApi } from "../lib/api";
import * as ui from "../lib/ui";
import type { ApprovalRefusal } from "./approval";

export interface AgentRunRequest {
  projectId: string;
  environment: string;
  folder?: string;
  /** Absent when the request was refused before its keys were known. */
  keys?: readonly string[];
  allKeys?: boolean;
  rule?: number;
  profile?: string;
}

export type AgentDenial =
  | "declined"
  | "timeout"
  | "unavailable"
  | "policy"
  | "cancelled"
  | "failed";

export type AgentRunOutcome =
  | { type: "approved"; approval: "asked" | "session" | "off" | "pass" }
  | { type: "denied"; reason: AgentDenial }
  | {
      type: "finished";
      exitCode?: number;
      signal?: string;
      timedOut?: boolean;
      started?: boolean;
      durationMs?: number;
    };

export interface AgentRunStore {
  request(input: AgentRunRequest): Promise<string>;
  outcome(runId: string, outcome: AgentRunOutcome): Promise<void>;
}

export const agentRunStore: AgentRunStore = {
  request: (input) => getApi().recordAgentRequest(input),
  outcome: (runId, outcome) => getApi().recordAgentOutcome(runId, outcome),
};

const DENIALS: Record<ApprovalRefusal, AgentDenial> = {
  denied: "declined",
  timeout: "timeout",
  unavailable: "unavailable",
  cancelled: "cancelled",
  busy: "failed",
  invalid: "failed",
  failed: "failed",
};

export function denialReason(refusal: ApprovalRefusal): AgentDenial {
  return DENIALS[refusal];
}

const FLUSH_MS = 3_000;

/**
 * The record of one run. Entries go out in order and in the background, so a slow server delays
 * neither the approval window nor the command. The command itself is never part of an entry.
 */
export class AgentRunRecord {
  private queue: Promise<string | null>;
  private readonly store: AgentRunStore;
  private readonly warn: () => void;

  constructor(store: AgentRunStore, input: AgentRunRequest, warn = warnNotRecorded) {
    this.store = store;
    this.warn = warn;
    this.queue = store.request(input).catch(() => this.failed());
  }

  add(outcome: AgentRunOutcome): void {
    this.queue = this.queue.then(async (runId) => {
      if (runId === null) return null;
      try {
        await this.store.outcome(runId, outcome);
        return runId;
      } catch {
        return this.failed();
      }
    });
  }

  /** Waits for the entries, but not longer than a client should wait for its answer. */
  async flush(timeoutMs = FLUSH_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([this.queue, deadline]);
    clearTimeout(timer);
  }

  private failed(): null {
    this.warn();
    return null;
  }
}

function warnNotRecorded(): void {
  ui.err.warn("This agent run is missing from the project's agent record. Check your connection.");
}
