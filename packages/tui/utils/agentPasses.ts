/** The job passes that are active on this computer, as the CLI and the terminal UI show them. */

export interface AgentPass {
  id: string;
  /** The process that holds the pass. */
  pid: number;
  projectId: string;
  /** Positions of the [[agent.commands]] entries, from 1, with what each one gets. */
  entries: { rule: number; environment: string; keys: string[] }[];
  approvedAt: number;
  endsAt: number;
  maxRuns: number;
  runsLeft: number;
  endsOnSleep: boolean;
}

/** "4 min" or "1 h 5 min", rounded up, so that an active pass never shows 0. */
export function passTimeLeft(pass: AgentPass, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((pass.endsAt - now) / 60_000));
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}

export function passRuns(pass: AgentPass): string {
  return `${pass.runsLeft} of ${pass.maxRuns}`;
}

export function passEntries(pass: AgentPass): string {
  return pass.entries.map(({ rule }) => rule).join(", ");
}

export function passEnvironments(pass: AgentPass): string {
  return [...new Set(pass.entries.map(({ environment }) => environment))].join(", ");
}

export function passKeys(pass: AgentPass): string {
  return [...new Set(pass.entries.flatMap(({ keys }) => keys))].join(", ");
}

export interface AgentPassStore {
  list(projectId: string): Promise<AgentPass[]>;
  /** False when the server that holds the pass did not answer. */
  end(id: string): Promise<boolean>;
}

let store: AgentPassStore | null = null;

/** The CLI knows where the passes are, and gives the terminal UI access to them. */
export function setAgentPassStore(next: AgentPassStore | null): void {
  store = next;
}

/** Null when the terminal UI was started without the CLI. */
export function getAgentPassStore(): AgentPassStore | null {
  return store;
}
