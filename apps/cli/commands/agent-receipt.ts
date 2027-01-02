import { readFile } from "node:fs/promises";
import { createLogger, trackEvent } from "@repo/logger";
import pc from "picocolors";
import { isPassId } from "../lib/agent-pass";
import { asReceipt, type Receipt, receiptFingerprint } from "../lib/agent-receipt/receipt";
import {
  devicePublicKey,
  readReceipts,
  receiptDirectory,
  type StoredReceipt,
} from "../lib/agent-receipt/store";
import {
  type ReceiptProblem,
  type VerifyResult,
  verifyReceipts,
} from "../lib/agent-receipt/verify";
import { formatRelativeTime } from "../lib/history";
import { printJson, printJsonError } from "../lib/json";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");
const MAX_EXPORT_BYTES = 64 * 1024 * 1024;
const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

export interface AgentReceiptOptions {
  json?: boolean;
}
export interface AgentVerifyOptions extends AgentReceiptOptions {
  key?: string[];
}

interface ReceiptSource {
  directory: string;
  deviceKey: (directory: string) => Promise<string | null>;
}
const thisDevice: ReceiptSource = {
  directory: receiptDirectory(),
  deviceKey: (directory) => devicePublicKey(directory),
};

const PROBLEMS: Record<ReceiptProblem, string> = {
  unreadable: "is not a receipt that this version can read",
  signature: "was changed after Relic signed it",
  unknown_key: "is signed with a key that you didn't name as trusted",
  moved: "is not at its place",
  gap: "follows a receipt that is missing",
  link: "doesn't belong to the receipt before it",
  pass: "doesn't fit the approval of its job pass",
};

const ENDS: Record<string, string> = {
  time: "time was over",
  runs: "all runs used",
  ended: "ended by a person",
  agent: "ended by the agent",
  sleep: "computer slept",
  closed: "agent closed",
};

const runResult = (run: NonNullable<Receipt["end"]>["runs"][number]): string => {
  if (!run.started) return "not started";
  if (run.timedOut) return "timed out";
  return run.signal ?? `exit ${run.exitCode ?? "unknown"}`;
};

/** One row for each pass, newest first. */
export function renderReceipts(receipts: readonly Receipt[], now = Date.now()): string[] {
  const passes = new Map<string, Receipt>();
  for (const receipt of receipts) passes.set(receipt.pass.id, receipt);
  const rows = [...passes.values()].reverse();
  return ui.formatTable(
    [
      { header: "PASS" },
      { header: "APPROVED", style: pc.dim },
      { header: "RUNS" },
      {
        header: "FAILED",
        style: (cell) => (cell === "0" || cell === "-" ? cell : pc.yellow(cell)),
      },
      { header: "ENTRIES", style: pc.dim },
      { header: "KEYS" },
      { header: "END" },
    ],
    rows.map(({ pass, end }) => [
      pass.id,
      formatRelativeTime(pass.approvedAt, now),
      end ? `${end.runs.length} of ${pass.runs}` : "-",
      end ? String(end.runs.filter((run) => runResult(run) !== "exit 0").length) : "-",
      pass.entries.map(({ rule }) => rule).join(", "),
      [...new Set(pass.entries.flatMap(({ keys }) => keys))].join(", "),
      end ? (ENDS[end.endedBy] ?? end.endedBy) : "no receipt",
    ]),
  );
}

/** Everything about one pass. */
export function renderReceipt(receipts: readonly Receipt[]): string[] {
  const { pass, end } = receipts.at(-1)!;
  const time = (at: number) => new Date(at).toLocaleString();
  const lines = [
    `Approved ${time(pass.approvedAt)} for ${ui.plural(pass.minutes, "minute")} and ${ui.plural(pass.runs, "run")}`,
    `Policy commit: ${pass.policyCommit ?? "not committed"}`,
    ...pass.entries.map(
      ({ rule, environment, keys, lease }) =>
        `Entry ${rule}: ${environment}, ${keys.join(", ")}${lease ? `, lease ${lease}` : ""}`,
    ),
  ];
  if (!end) return [...lines, "No receipt for its end: it is active, or its agent was killed."];
  lines.push(`Ended ${time(end.endedAt)}: ${ENDS[end.endedBy] ?? end.endedBy}`);
  if (end.runs.length === 0) return lines;
  return [
    ...lines,
    "",
    ...ui.formatTable(
      [
        { header: "STARTED", style: pc.dim },
        { header: "ENTRY" },
        { header: "RESULT" },
        { header: "KEYS" },
      ],
      end.runs.map((run) => [
        time(run.startedAt),
        String(run.rule),
        runResult(run) + (run.leaseDropped === false ? ", lease not dropped" : ""),
        run.keys.join(", "),
      ]),
    ),
  ];
}

async function fail(
  options: AgentReceiptOptions,
  code: "invalid_option" | "item_not_found" | "failed",
  message: string,
): Promise<void> {
  if (options.json) printJsonError(code, message);
  else ui.err.fail(message);
  return exitWithTelemetry(1);
}

export async function agentReceipts(
  id: string | undefined,
  options: AgentReceiptOptions,
  _command?: unknown,
  { directory } = thisDevice,
): Promise<void> {
  if (id !== undefined && !isPassId(id)) {
    return fail(
      options,
      "invalid_option",
      "That is not a pass. List them with `relic agent receipts`.",
    );
  }
  let stored: StoredReceipt[];
  try {
    stored = await readReceipts(directory);
  } catch (err) {
    log.error("Agent receipts failed", err);
    return fail(options, "failed", "Could not read the receipts on this computer.");
  }
  const damaged = stored.filter(({ receipt }) => !receipt).map(({ sequence }) => sequence);
  const receipts = stored.flatMap(({ receipt }) =>
    receipt && (id === undefined || receipt.pass.id === id) ? receipt : [],
  );
  trackEvent("cli_command_executed", { command: "agent_receipts", count: receipts.length });
  if (id !== undefined && receipts.length === 0) {
    return fail(options, "item_not_found", "This computer has no receipt of this pass.");
  }
  if (options.json) return printJson({ receipts, ...(damaged.length > 0 && { damaged }) });
  if (damaged.length > 0) {
    ui.err.warn(
      `${ui.plural(damaged.length, "receipt")} can't be read. Run \`relic agent verify\`.`,
    );
  }
  if (receipts.length === 0) return ui.out.note("No job pass on this computer has a receipt yet.");
  const lines = id === undefined ? renderReceipts(receipts) : renderReceipt(receipts);
  for (const line of lines) ui.out.line(ui.toTerminalText(line));
}

/** The receipts of an export, each at the place that it says. Null when it is not an export. */
export function parseExport(raw: string): StoredReceipt[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = (value as { receipts?: unknown } | null)?.receipts;
  if (!Array.isArray(list)) return null;
  return list.map((entry: unknown, index) => {
    const receipt = asReceipt(entry);
    return { sequence: receipt?.sequence ?? index + 1, receipt };
  });
}

export function toVerifyJson(result: VerifyResult, trusted: readonly string[]) {
  return {
    ok: result.ok,
    receipts: result.checks.length,
    keys: result.keys.map((fingerprint) => ({
      fingerprint,
      trusted: trusted.includes(fingerprint),
    })),
    problems: result.checks.filter(({ problems }) => problems.length > 0),
    passesWithoutEnd: result.open,
  };
}

export async function agentVerify(
  file: string | undefined,
  options: AgentVerifyOptions,
  _command?: unknown,
  { directory, deviceKey } = thisDevice,
): Promise<void> {
  const named = options.key ?? [];
  if (named.some((key) => !FINGERPRINT.test(key))) {
    return fail(options, "invalid_option", "--key needs a fingerprint such as SHA256:...");
  }
  let stored: StoredReceipt[] | null;
  try {
    if (file === undefined) stored = await readReceipts(directory);
    else {
      if (Bun.file(file).size > MAX_EXPORT_BYTES) throw new Error("The export is too large");
      stored = parseExport(await readFile(file, "utf8"));
    }
  } catch {
    return fail(options, "failed", "Could not read the receipts.");
  }
  if (!stored) {
    return fail(options, "failed", "This file is not an export of `relic agent receipts --json`.");
  }

  let own: string | null = null;
  try {
    const key = await deviceKey(directory);
    own = key && receiptFingerprint(key);
  } catch {
    // The keychain is locked or gone. Then only the named keys are trusted.
  }
  const trusted = [...named, ...(own ? [own] : [])];
  const result = verifyReceipts(stored, { trusted, whole: file === undefined });
  trackEvent("cli_command_executed", { command: "agent_verify", count: stored.length });
  if (options.json) {
    printJson(toVerifyJson(result, trusted));
    if (!result.ok) await exitWithTelemetry(1);
    return;
  }
  if (stored.length === 0) return ui.out.note("There are no receipts to check.");

  for (const { sequence, problems } of result.checks) {
    for (const problem of problems) ui.err.fail(`Receipt ${sequence} ${PROBLEMS[problem]}.`);
  }
  const numbers = `${ui.plural(stored.length, "receipt")} (${stored[0]!.sequence} to ${stored.at(-1)!.sequence})`;
  if (result.ok) ui.out.ok(`Checked ${numbers}. All signatures and links are valid.`);
  for (const key of result.keys) {
    ui.out.line(`Key: ${key}${key === own ? " (this computer)" : ""}`);
  }
  if (result.open.length > 0) {
    ui.out.note(
      `${ui.plural(result.open.length, "pass", "passes")} without a receipt for the end: ${result.open.join(", ")}. A pass like this is active, or its agent was killed.`,
    );
  }
  if (!result.ok) await exitWithTelemetry(1);
}
