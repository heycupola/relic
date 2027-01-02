import { randomBytes } from "node:crypto";
import {
  hasPassStatus,
  isEndRequested,
  type PassStatus,
  passDirectory,
  removePassStatus,
  writePassStatus,
} from "../lib/agent-pass";
import type { ReceiptPass, ReceiptRun } from "../lib/agent-receipt/receipt";
import type { ReceiptStore } from "../lib/agent-receipt/store";
import { bindingSource, type ProfileBinding } from "../lib/profiles";
import * as ui from "../lib/ui";
import type {
  AgentCommandRule,
  AgentPolicy,
  AgentPolicySelection,
  AgentRunSettings,
} from "./policy";
import { detectEnvDumpCommand } from "./run-command";

export const MAX_PASS_COMMANDS = 10;
export const MAX_PASS_MINUTES = 8 * 60;
export const MAX_PASS_RUNS = 200;

/** One command of a pass, with the part of its policy entry that the pass gives. */
export interface PassEntry extends Readonly<AgentRunSettings> {
  readonly rule: number;
  readonly command: readonly string[];
  readonly environment: string;
  /** `KEY` or `folder/KEY`, as in the policy. */
  readonly keys: readonly string[];
  readonly selection: AgentPolicySelection;
  /** The whole policy entry at the time of the approval. Another one isn't covered. */
  readonly fingerprint: string;
}

/** What the person sees and approves. Frozen: no code path changes an approved pass. */
export interface PassTerms {
  readonly projectId: string;
  /** Absolute, symlink-resolved directory the commands run in. */
  readonly cwd: string;
  readonly entries: readonly PassEntry[];
  readonly minutes: number;
  readonly runs: number;
  readonly endsOnSleep: boolean;
  /** Reviewed runs return the exit status only. */
  readonly reviewed: boolean;
  /** The commit that has this agent policy. Null when none has it. Only for the receipt. */
  readonly policyCommit: string | null;
}

export interface PassRequest {
  commands: readonly { command: readonly string[]; keys?: readonly string[] }[];
  minutes: number;
  runs: number;
  endsOnSleep?: boolean;
}

/** Fixed texts for the agent. They never repeat what was asked for. */
export class PassRequestError extends Error {
  override name = "PassRequestError";
}

const bindingsOf = (selection: AgentPolicySelection): readonly ProfileBinding[] =>
  selection.kind === "keys" ? selection.bindings : selection.profile.bindings;

const sameCommand = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((arg, index) => arg === b[index]);

function fingerprintOf(rule: AgentCommandRule): string {
  const bindings = bindingsOf(rule.selection).map(({ key, folder, as }) => [
    folder ?? null,
    key,
    as,
  ]);
  return JSON.stringify([
    rule.command,
    rule.environment.toLowerCase(),
    bindings,
    rule.lease ?? null,
    rule.output ?? null,
  ]);
}

/** The part of a policy selection with these sources, and never more than the selection has. */
function narrow(selection: AgentPolicySelection, keys: ReadonlySet<string>): AgentPolicySelection {
  const bindings = bindingsOf(selection).filter((binding) => keys.has(bindingSource(binding)));
  return selection.kind === "keys"
    ? { kind: "keys", bindings }
    : { kind: "profile", profile: { ...selection.profile, bindings } };
}

/** Fits a request into the policy. Anything that the policy doesn't allow is refused. */
export function resolvePassTerms(
  request: PassRequest,
  policy: AgentPolicy,
  where: {
    projectId: string;
    cwd: string;
    reviewed: boolean;
    environment?: string;
    policyCommit?: string | null;
  },
): PassTerms {
  if (policy.rules.length === 0) {
    throw new PassRequestError(
      "A job pass can only be narrower than the agent policy, and relic.toml has none. " +
        "Ask the user to add [[agent.commands]] entries, or request each run on its own.",
    );
  }
  if (policy.projectId !== where.projectId) {
    throw new PassRequestError("The agent policy in relic.toml belongs to another project.");
  }
  const isWhole = (value: number, max: number) =>
    Number.isInteger(value) && value >= 1 && value <= max;
  if (!isWhole(request.minutes, MAX_PASS_MINUTES) || !isWhole(request.runs, MAX_PASS_RUNS)) {
    throw new PassRequestError(
      `A job pass lasts 1 to ${MAX_PASS_MINUTES} minutes and has 1 to ${MAX_PASS_RUNS} runs.`,
    );
  }
  if (request.commands.length === 0 || request.commands.length > MAX_PASS_COMMANDS) {
    throw new PassRequestError(`A job pass has 1 to ${MAX_PASS_COMMANDS} commands.`);
  }

  const entries: PassEntry[] = [];
  for (const [position, { command, keys }] of request.commands.entries()) {
    const nth = `Command ${position + 1}`;
    const index = policy.rules.findIndex((rule) => sameCommand(rule.command, command));
    const rule = policy.rules[index];
    if (!rule) {
      throw new PassRequestError(
        `${nth} is not allowed by the agent policy in relic.toml. A pass can't add a command.`,
      );
    }
    if (entries.some((entry) => entry.rule === index + 1)) {
      throw new PassRequestError(`${nth} is in the request twice.`);
    }
    if (detectEnvDumpCommand([...command])) {
      throw new PassRequestError(`${nth} prints the environment, so it can't be in a pass.`);
    }
    if (
      where.environment !== undefined &&
      rule.environment.toLowerCase() !== where.environment.toLowerCase()
    ) {
      throw new PassRequestError(
        `${nth} uses another environment than the one this server was started for.`,
      );
    }
    const allowed = new Set(bindingsOf(rule.selection).map(bindingSource));
    const wanted = new Set(keys ?? allowed);
    if (wanted.size === 0) throw new PassRequestError(`${nth} names no keys.`);
    if ([...wanted].some((key) => !allowed.has(key))) {
      throw new PassRequestError(
        `${nth} asks for a key that its entry in the agent policy doesn't have. ` +
          'Write a key as in the entry, such as "KEY" or "folder/KEY".',
      );
    }
    const selection = narrow(rule.selection, wanted);
    entries.push(
      Object.freeze({
        rule: index + 1,
        command: Object.freeze([...rule.command]),
        environment: rule.environment,
        keys: Object.freeze([...new Set(bindingsOf(selection).map(bindingSource))]),
        selection,
        fingerprint: fingerprintOf(rule),
        ...(rule.lease && { lease: rule.lease }),
        ...(rule.output && { output: rule.output }),
      }),
    );
  }
  return Object.freeze({
    projectId: where.projectId,
    cwd: where.cwd,
    entries: Object.freeze(entries),
    minutes: request.minutes,
    runs: request.runs,
    endsOnSleep: request.endsOnSleep !== false,
    reviewed: where.reviewed,
    policyCommit: where.policyCommit ?? null,
  });
}

export type PassEnd =
  /** The approved time is over. */
  | "time"
  /** All approved runs were used. */
  | "runs"
  /** `relic agent end`, or the terminal UI. */
  | "ended"
  /** The agent said that it is done. */
  | "agent"
  | "sleep"
  /** The MCP server stopped, mostly because the client was closed. */
  | "closed";

/** How a command of a pass ended. */
export interface PassRunResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
}

/** One run that the pass covers. */
export interface PassClaim {
  readonly entry: PassEntry;
  /** Aborted when the pass ends. The run must stop then. */
  readonly signal: AbortSignal;
  readonly passId: string;
  remainingMs(): number;
  /** Why the pass ended, once it has. */
  endedBy(): PassEnd | null;
  runsLeft(): number;
  /**
   * Must be called once the command, its lease included, is over. Without a result, the command
   * never started. `leaseDropped` is null when there was no lease.
   */
  done(result?: PassRunResult | null, leaseDropped?: boolean | null): void;
}

export interface PassRunRequest {
  projectId: string;
  cwd: string;
  command: readonly string[];
  environment: string;
  /** The keys that a reviewed run names. Any other run gets all keys of the pass. */
  keys?: readonly string[];
  folder?: string;
}

export interface PassClock {
  /** Can jump, and goes on while the computer sleeps. */
  wall(): number;
  /** Never goes back, and stands still during sleep on some systems. */
  steady(): number;
}

export interface JobPassesOptions {
  /** Without a receipt of its approval, there is no pass. */
  receipts: Pick<ReceiptStore, "append">;
  directory?: string;
  clock?: PassClock;
  /** How often to look for `relic agent end` and for sleep. */
  tickMs?: number;
}

const TICK_MS = 1_000;
/** Ticks that are this far apart mean that the computer, or this process, was asleep. */
export const SLEEP_GAP_MS = 30_000;

interface ActivePass {
  id: string;
  terms: PassTerms;
  approvedAt: { wall: number; steady: number };
  lastTick: number;
  runsLeft: number;
  inFlight: number;
  controller: AbortController;
  endedBy: PassEnd | null;
  /** Resolves when the last command of the pass has stopped and its lease is gone. */
  settled: PromiseWithResolvers<void>;
  timer?: ReturnType<typeof setInterval>;
  receipt: ReceiptPass;
  ran: ReceiptRun[];
}

/**
 * The job pass of one MCP server. It is only in this process: a second server, a file or a changed
 * relic.toml can't create, widen or extend one. A file can only end it.
 */
export class JobPasses {
  private active: ActivePass | null = null;
  private last: { id: string; endedBy: PassEnd } | null = null;
  private files: Promise<unknown> = Promise.resolve();
  private isStarting = false;
  private readonly receipts: Pick<ReceiptStore, "append">;
  private readonly directory: string;
  private readonly clock: PassClock;
  private readonly tickMs: number;

  constructor(options: JobPassesOptions) {
    this.receipts = options.receipts;
    this.directory = options.directory ?? passDirectory();
    this.clock = options.clock ?? { wall: Date.now, steady: () => performance.now() };
    this.tickMs = options.tickMs ?? TICK_MS;
  }

  /** The pass as the agent may see it. */
  current(): { id: string; terms: PassTerms; runsLeft: number; endsAt: number } | null {
    this.check();
    const pass = this.active;
    if (!pass) return null;
    return {
      id: pass.id,
      terms: pass.terms,
      runsLeft: pass.runsLeft,
      endsAt: pass.approvedAt.wall + pass.terms.minutes * 60_000,
    };
  }

  lastEnd(): { id: string; endedBy: PassEnd } | null {
    return this.last;
  }

  /** Starts a pass that a person has just approved. */
  async start(terms: PassTerms): Promise<string> {
    this.check();
    if (this.active || this.isStarting) {
      throw new PassRequestError("There is an active job pass already.");
    }
    const id = `pass_${randomBytes(8).toString("hex")}`;
    const approvedAt = { wall: this.clock.wall(), steady: this.clock.steady() };
    const receipt = receiptOf(id, terms, approvedAt.wall);
    this.isStarting = true;
    try {
      await this.receipts.append(receipt, null);
    } catch {
      throw new PassRequestError(
        "Relic could not write the receipt of this job pass, so there is no pass. " +
          "Ask the user to run `relic agent verify` in their own terminal.",
      );
    } finally {
      this.isStarting = false;
    }
    const pass: ActivePass = {
      id,
      terms,
      approvedAt,
      lastTick: this.clock.wall(),
      receipt,
      ran: [],
      runsLeft: terms.runs,
      inFlight: 0,
      controller: new AbortController(),
      endedBy: null,
      settled: Promise.withResolvers<void>(),
    };
    this.active = pass;
    pass.timer = setInterval(() => void this.tick(), this.tickMs);
    pass.timer.unref?.();
    this.publish(pass);
    await this.files;
    return pass.id;
  }

  /**
   * The pass for one run, or null when a person has to approve the run. `policy` is the current
   * one: when an entry changed after the approval, the pass doesn't cover it anymore.
   */
  async claim(request: PassRunRequest, policy: AgentPolicy): Promise<PassClaim | null> {
    if (this.active && (await isEndRequested(this.active.id, this.directory))) this.end("ended");
    this.check();
    const pass = this.active;
    if (!pass || pass.runsLeft < 1) return null;
    const { terms } = pass;
    if (request.projectId !== terms.projectId || request.cwd !== terms.cwd) return null;
    if (policy.projectId !== terms.projectId || !!request.keys !== terms.reviewed) return null;

    const entry = terms.entries.find(
      ({ command, environment }) =>
        sameCommand(command, request.command) &&
        environment.toLowerCase() === request.environment.toLowerCase(),
    );
    if (!entry) return null;
    const rule = policy.rules.find((candidate) => sameCommand(candidate.command, entry.command));
    if (!rule || fingerprintOf(rule) !== entry.fingerprint) return null;
    if (request.keys && !coversKeys(entry, request.keys, request.folder)) return null;

    pass.runsLeft -= 1;
    pass.inFlight += 1;
    this.publish(pass);
    let isDone = false;
    const startedAt = this.clock.wall();
    const keys = request.keys ? sourcesOf(entry, request.keys, request.folder) : entry.keys;
    return {
      entry,
      passId: pass.id,
      signal: pass.controller.signal,
      remainingMs: () => Math.max(0, this.remaining(pass)),
      endedBy: () => pass.endedBy,
      runsLeft: () => (pass.endedBy ? 0 : pass.runsLeft),
      done: (result = null, leaseDropped = null) => {
        if (isDone) return;
        isDone = true;
        pass.ran.push({
          rule: entry.rule,
          keys: [...keys],
          startedAt,
          endedAt: this.clock.wall(),
          started: result !== null,
          exitCode: result?.exitCode ?? null,
          signal: result?.signal ?? null,
          timedOut: result?.timedOut ?? false,
          leaseDropped,
        });
        pass.inFlight -= 1;
        if (pass.inFlight > 0) return;
        if (pass.endedBy) pass.settled.resolve();
        else if (pass.runsLeft === 0) this.finish(pass, "runs");
      },
    };
  }

  /** Ends the pass. Its commands are stopped, and with them their leases. */
  end(reason: PassEnd): string | null {
    const pass = this.active;
    if (!pass) return null;
    this.finish(pass, reason);
    return pass.id;
  }

  /** Ends the pass and waits until its commands and leases are gone. */
  async close(reason: PassEnd, waitMs: number): Promise<void> {
    const pass = this.active;
    if (!pass) return void (await this.files);
    this.finish(pass, reason);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      pass.settled.promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
      }),
    ]);
    clearTimeout(timer);
    await this.files;
  }

  /** Waits for the files that show the pass to other processes. */
  async flush(): Promise<void> {
    await this.files;
  }

  async tick(): Promise<void> {
    const pass = this.active;
    if (!pass) return;
    this.check();
    if (this.active !== pass) return;
    pass.lastTick = this.clock.wall();
    if (await isEndRequested(pass.id, this.directory)) {
      if (this.active === pass) this.end("ended");
      return;
    }
    // Somebody removed the file, and the person would not find the pass to end it.
    if (!(await hasPassStatus(pass.id, this.directory)) && this.active === pass) this.publish(pass);
  }

  private remaining(pass: ActivePass): number {
    const wall = this.clock.wall() - pass.approvedAt.wall;
    // Without this, turning the clock back would make the pass longer.
    if (wall < 0) return 0;
    const steady = this.clock.steady() - pass.approvedAt.steady;
    return pass.terms.minutes * 60_000 - Math.max(wall, steady);
  }

  private check(): void {
    const pass = this.active;
    if (!pass) return;
    if (this.remaining(pass) <= 0) this.finish(pass, "time");
    else if (pass.terms.endsOnSleep && this.clock.wall() - pass.lastTick > SLEEP_GAP_MS) {
      this.finish(pass, "sleep");
    }
  }

  private finish(pass: ActivePass, reason: PassEnd): void {
    if (pass.endedBy) return;
    pass.endedBy = reason;
    clearInterval(pass.timer);
    if (this.active === pass) this.active = null;
    this.last = { id: pass.id, endedBy: reason };
    pass.controller.abort();
    if (pass.inFlight === 0) pass.settled.resolve();
    const endedAt = this.clock.wall();
    this.write(async () => {
      await pass.settled.promise;
      try {
        await this.receipts.append(pass.receipt, { endedAt, endedBy: reason, runs: pass.ran });
      } catch {
        ui.err.warn("Relic could not write the receipt for the end of this job pass.");
      }
      // Last, because `relic agent end` waits for it.
      await removePassStatus(pass.id, this.directory);
    });
  }

  private publish(pass: ActivePass): void {
    const { terms } = pass;
    const status: PassStatus = {
      id: pass.id,
      pid: process.pid,
      projectId: terms.projectId,
      entries: terms.entries.map(({ rule, environment, keys }) => ({
        rule,
        environment,
        keys: [...keys],
      })),
      approvedAt: pass.approvedAt.wall,
      endsAt: pass.approvedAt.wall + terms.minutes * 60_000,
      maxRuns: terms.runs,
      runsLeft: pass.runsLeft,
      endsOnSleep: terms.endsOnSleep,
    };
    this.write(() => writePassStatus(status, this.directory));
  }

  /** In order, and never in the way of a run: the files only inform. */
  private write(task: () => Promise<void>): void {
    this.files = this.files.then(task).catch(() => undefined);
  }
}

/** What a receipt says of a pass: no command, no folder on the computer, no value. */
function receiptOf(id: string, terms: PassTerms, approvedAt: number): ReceiptPass {
  return {
    id,
    projectId: terms.projectId,
    policyCommit: terms.policyCommit,
    entries: terms.entries.map(({ rule, environment, keys, lease, output }) => ({
      rule,
      environment,
      keys: [...keys],
      lease: lease ?? null,
      output: output ?? null,
    })),
    approvedAt,
    minutes: terms.minutes,
    runs: terms.runs,
    endsOnSleep: terms.endsOnSleep,
  };
}

/** The keys of a reviewed run as the policy writes them, not as the agent did. */
function sourcesOf(entry: PassEntry, keys: readonly string[], folder?: string): string[] {
  return bindingsOf(entry.selection)
    .filter(
      (binding) =>
        keys.includes(binding.key) && binding.folder?.toLowerCase() === folder?.toLowerCase(),
    )
    .map(bindingSource);
}

/** A reviewed run gets a key under its own name, so a renamed key of a profile isn't covered. */
function coversKeys(entry: PassEntry, keys: readonly string[], folder?: string): boolean {
  const bindings = bindingsOf(entry.selection);
  return keys.every((key) =>
    bindings.some(
      (binding) =>
        binding.key === key &&
        binding.as === key &&
        binding.folder?.toLowerCase() === folder?.toLowerCase(),
    ),
  );
}
