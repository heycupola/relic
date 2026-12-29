import { trackEvent } from "@repo/logger";
import pc from "picocolors";
import { type AgentFile, type AgentFileScan, findAgentFiles } from "../lib/agent-files";
import { getErrorMessage } from "../lib/cli";
import { type ConfigResult, findConfig } from "../lib/config";
import { DEFAULT_MIN_LENGTH, type SecretSource } from "../lib/guard/patterns";
import { loadSecretValues, type ValuesDeps } from "../lib/guard/values";
import {
  DEFAULT_COMMIT_LIMIT,
  DEFAULT_RUN_LIMIT,
  type GitHubFinding,
  type GitHubScanDeps,
  parseRepoSlug,
  resolveGitHubToken,
  scanGitHubRepository,
} from "../lib/scan/github";
import { scanLogText } from "../lib/scan/logs";
import {
  buildRotateNowHints,
  type RotateNowHint,
  type ScanValues,
  summarizeValues,
} from "../lib/scan/report";
import type { LineFinding } from "../lib/scan/text";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export const EXIT_CLEAN = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_ERROR = 2;

export interface ScanLogsOptions {
  environment?: string[];
  project?: string;
  minLength?: string;
  json?: boolean;
}

export interface ScanGithubOptions {
  repo: string;
  environment?: string[];
  project?: string;
  minLength?: string;
  commits?: string;
  runs?: string;
  json?: boolean;
}

export interface LogsScanReport {
  mode: "logs";
  source: string;
  scanned: { lines: number; bytes: number };
  values: ScanValues;
  findings: LineFinding[];
  rotateNow: RotateNowHint[];
}

export interface GithubScanReport {
  mode: "github";
  repo: string;
  scanned: {
    commits: number;
    runs: number;
    logEntries: number;
    skippedFiles: number;
    skippedRuns: number;
  };
  values: ScanValues;
  findings: GitHubFinding[];
  warnings: string[];
  rotateNow: RotateNowHint[];
}

export class ScanUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanUsageError";
  }
}

export interface ScanLogsDeps {
  cwd?: string;
  env?: Record<string, string | undefined>;
  findConfig?: (dir: string) => Promise<ConfigResult | null>;
  valuesDeps?: ValuesDeps;
  readFile?: (path: string) => Promise<string>;
  readStdin?: () => Promise<string>;
}

export interface ScanGithubDeps {
  cwd?: string;
  env?: Record<string, string | undefined>;
  findConfig?: (dir: string) => Promise<ConfigResult | null>;
  valuesDeps?: ValuesDeps;
  github?: Partial<GitHubScanDeps>;
  onProgress?: (message: string) => void;
}

function parseMinLength(raw: string | number | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new ScanUsageError(`min length must be a positive integer, got "${raw}"`);
  }
  return value;
}

function parseLimit(raw: string | number | undefined, flag: string, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new ScanUsageError(`${flag} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

export function resolveScanEnvironments(
  explicit: string[] | undefined,
  env: Record<string, string | undefined>,
): string[] {
  if (explicit && explicit.length > 0) return explicit;
  const active = env.RELIC_ENVIRONMENT?.trim();
  return active ? [active] : [];
}

async function resolveConfig(
  cwd: string,
  deps: { findConfig?: (dir: string) => Promise<ConfigResult | null> },
): Promise<ConfigResult | null> {
  return (deps.findConfig ?? findConfig)(cwd);
}

async function readLogText(
  source: string,
  deps: ScanLogsDeps,
): Promise<{ label: string; text: string }> {
  if (source === "-") {
    const readStdin = deps.readStdin ?? (() => Bun.stdin.text());
    return { label: "stdin", text: await readStdin() };
  }
  const readFile = deps.readFile ?? ((path: string) => Bun.file(path).text());
  try {
    return { label: source, text: await readFile(source) };
  } catch (err) {
    throw new ScanUsageError(
      `Could not read "${source}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export async function runScanLogs(
  source: string,
  options: ScanLogsOptions,
  deps: ScanLogsDeps = {},
): Promise<{ report: LogsScanReport; exitCode: number }> {
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const configResult = await resolveConfig(cwd, deps);
  const guardConfig = configResult?.config.guard ?? {};
  const minLength =
    parseMinLength(options.minLength) ??
    parseMinLength(guardConfig.min_length) ??
    DEFAULT_MIN_LENGTH;
  const projectId =
    options.project ?? env.RELIC_PROJECT_ID ?? configResult?.config.project_id ?? null;
  const environments = resolveScanEnvironments(options.environment, env);

  const sourceData = await readLogText(source, deps);
  const values = await loadSecretValues({ projectId, environments, minLength }, deps.valuesDeps);

  const patterns =
    values.status === "loaded" ? values.patterns : { values: [], sources: [], skipped: 0 };
  const scan = scanLogText(sourceData.label, sourceData.text, patterns);
  const report: LogsScanReport = {
    mode: "logs",
    source: scan.source,
    scanned: { lines: scan.lines, bytes: scan.bytes },
    values: summarizeValues(values),
    findings: scan.findings,
    rotateNow: buildRotateNowHints(scan.findings.flatMap((finding) => finding.secrets)),
  };
  const exitCode =
    values.status !== "loaded"
      ? EXIT_ERROR
      : report.findings.length > 0
        ? EXIT_FINDINGS
        : EXIT_CLEAN;

  return { report, exitCode };
}

export async function runScanGithub(
  options: ScanGithubOptions,
  deps: ScanGithubDeps = {},
): Promise<{ report: GithubScanReport; exitCode: number }> {
  const repo = parseRepoSlug(options.repo);
  const commitLimit = parseLimit(options.commits, "--commits", DEFAULT_COMMIT_LIMIT);
  const runLimit = parseLimit(options.runs, "--runs", DEFAULT_RUN_LIMIT);
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const configResult = await resolveConfig(cwd, deps);
  const guardConfig = configResult?.config.guard ?? {};
  const minLength =
    parseMinLength(options.minLength) ??
    parseMinLength(guardConfig.min_length) ??
    DEFAULT_MIN_LENGTH;
  const projectId =
    options.project ?? env.RELIC_PROJECT_ID ?? configResult?.config.project_id ?? null;
  const environments = resolveScanEnvironments(options.environment, env);

  const values = await loadSecretValues({ projectId, environments, minLength }, deps.valuesDeps);
  if (values.status !== "loaded") {
    return {
      report: {
        mode: "github",
        repo: repo.slug,
        scanned: { commits: 0, runs: 0, logEntries: 0, skippedFiles: 0, skippedRuns: 0 },
        values: summarizeValues(values),
        findings: [],
        warnings: [],
        rotateNow: [],
      },
      exitCode: EXIT_ERROR,
    };
  }

  const githubDeps: GitHubScanDeps = {
    fetch: deps.github?.fetch ?? ((input, init) => fetch(input, init)),
    env: deps.github?.env ?? env,
    exec: deps.github?.exec,
    apiBaseUrl: deps.github?.apiBaseUrl,
  };

  deps.onProgress?.("Resolving GitHub token...");
  const token = await resolveGitHubToken(githubDeps);
  const result = await scanGitHubRepository({
    repo,
    token,
    commitLimit,
    runLimit,
    patterns: values.patterns,
    deps: githubDeps,
    onProgress: deps.onProgress,
  });

  const report: GithubScanReport = {
    mode: "github",
    repo: result.repo,
    scanned: result.scanned,
    values: summarizeValues(values),
    findings: result.findings,
    warnings: result.warnings,
    rotateNow: buildRotateNowHints(result.findings.flatMap((finding) => finding.secrets)),
  };
  return {
    report,
    exitCode: report.findings.length > 0 ? EXIT_FINDINGS : EXIT_CLEAN,
  };
}

function formatSecrets(secrets: SecretSource[]): string {
  return secrets.map((secret) => `${secret.key} (${secret.environment})`).join(", ");
}

function renderFindings(columns: ui.Column[], rows: string[][], to: ui.Printer): void {
  if (rows.length === 0) return;
  to.table(columns, rows);
  to.blank();
}

function renderNotLoaded(source: string, reason: string, to: ui.Printer): void {
  to.fail(
    `Could not load secret values for "${ui.toTerminalText(source)}": ${ui.toTerminalText(reason)}`,
  );
  to.detail("Nothing was scanned. Fix this and run the scan again.");
}

function renderSummary(count: number, scope: string, to: ui.Printer): void {
  if (count === 0) to.ok(`No leaks found in ${scope}`);
  else to.fail(`${ui.plural(count, "finding")} in ${scope}`);
}

function renderValuesSummary(
  values: Extract<ScanValues, { status: "loaded" }>,
  to: ui.Printer,
): void {
  const environments = values.environments.map(ui.toTerminalText).join(", ") || "none";
  to.detail(`Matched ${ui.plural(values.patterns, "secret value")} from: ${environments}`);
}

function renderWarnings(warnings: string[], rotateNow: RotateNowHint[], to: ui.Printer): void {
  for (const warning of warnings) to.warn(ui.toTerminalText(warning));
  for (const item of rotateNow) to.warn(ui.toTerminalText(item.hint));
}

/** The findings, one line that counts them, then each secret to rotate. */
export function renderLogsReport(report: LogsScanReport, to: ui.Printer = ui.out): void {
  const { values, findings } = report;
  if (values.status === "skipped") {
    renderNotLoaded(report.source, values.reason, to);
    return;
  }

  const source = ui.toTerminalText(report.source);
  renderFindings(
    [{ header: "LOG" }, { header: "FOUND" }],
    findings.map((finding) => [`${source}:${finding.line}`, formatSecrets(finding.secrets)]),
    to,
  );
  renderSummary(findings.length, `"${source}" (${ui.plural(report.scanned.lines, "line")})`, to);
  renderValuesSummary(values, to);
  renderWarnings(values.warnings, report.rotateNow, to);
}

/** Commits and Actions logs in a table each, one line that counts both, then each secret to rotate. */
export function renderGithubReport(report: GithubScanReport, to: ui.Printer = ui.out): void {
  const { values, findings, scanned } = report;
  if (values.status === "skipped") {
    renderNotLoaded(report.repo, values.reason, to);
    return;
  }

  const commits = findings.filter((finding) => finding.type === "commit");
  const logs = findings.filter((finding) => finding.type === "log");

  if (commits.length > 0) to.title("Commits");
  renderFindings(
    [{ header: "COMMIT", style: pc.dim }, { header: "FILE" }, { header: "FOUND" }],
    commits.map((finding) => [
      finding.sha.slice(0, 7),
      `${finding.file}:${finding.line}`,
      formatSecrets(finding.secrets),
    ]),
    to,
  );
  if (logs.length > 0) to.title("Actions logs");
  renderFindings(
    [{ header: "RUN", style: pc.dim }, { header: "LOG" }, { header: "FOUND" }],
    logs.map((finding) => [
      `${finding.runId} (${finding.runName})`,
      `${finding.entry}:${finding.line}`,
      formatSecrets(finding.secrets),
    ]),
    to,
  );

  const scope = `${ui.plural(scanned.commits, "commit")}, ${ui.plural(scanned.runs, "workflow run")}`;
  renderSummary(findings.length, `"${ui.toTerminalText(report.repo)}" (${scope})`, to);
  renderValuesSummary(values, to);
  if (scanned.skippedFiles > 0) {
    to.detail(`Skipped ${ui.plural(scanned.skippedFiles, "file")} without a patch`);
  }
  if (scanned.skippedRuns > 0) {
    to.detail(`Skipped ${ui.plural(scanned.skippedRuns, "workflow run")}`);
  }
  renderWarnings([...report.warnings, ...values.warnings], report.rotateNow, to);
}

export async function scanLogs(source: string, options: ScanLogsOptions): Promise<void> {
  try {
    const { report, exitCode } = await runScanLogs(source, options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      renderLogsReport(report);
    }

    trackEvent("cli_command_executed", {
      command: "scan_logs",
      finding_count: report.findings.length,
      values_status: report.values.status,
      json: !!options.json,
    });

    return exitWithTelemetry(exitCode);
  } catch (err) {
    const message = getErrorMessage(err);
    if (options.json) {
      console.log(JSON.stringify({ error: message }, null, 2));
    } else {
      ui.err.fail(message);
    }
    return exitWithTelemetry(EXIT_ERROR);
  }
}

export async function scanGithub(options: ScanGithubOptions): Promise<void> {
  const spinner = ora({ text: "Loading secret values...", isSilent: !!options.json }).start();

  try {
    const { report, exitCode } = await runScanGithub(options, {
      onProgress: (message) => {
        spinner.text = message;
      },
    });
    spinner.stop();

    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      renderGithubReport(report);
    }

    trackEvent("cli_command_executed", {
      command: "scan_github",
      finding_count: report.findings.length,
      values_status: report.values.status,
      commits_scanned: report.scanned.commits,
      runs_scanned: report.scanned.runs,
      json: !!options.json,
    });

    return exitWithTelemetry(exitCode);
  } catch (err) {
    spinner.stop();
    const message = getErrorMessage(err);
    if (options.json) {
      console.log(JSON.stringify({ error: message }, null, 2));
    } else {
      ui.err.fail(message);
    }
    return exitWithTelemetry(EXIT_ERROR);
  }
}

export interface AgentsScanReport extends AgentFileScan {
  mode: "agents";
  root: string;
}

const AGENT_FILE_KINDS: Record<AgentFile["kind"], string> = {
  dotenv: "dotenv",
  "private-key": "private key",
  credentials: "credentials",
};

export function renderAgentsReport(report: AgentsScanReport, to: ui.Printer = ui.out): void {
  const files = [...report.project, ...report.home];
  if (files.length === 0) {
    to.ok("No .env or key files that an agent can read");
    return;
  }
  to.table(
    [{ header: "FILE" }, { header: "HOLDS" }],
    files.map((file) => [
      ui.toTerminalText(file.path),
      file.variables === undefined
        ? AGENT_FILE_KINDS[file.kind]
        : ui.plural(file.variables, "variable"),
    ]),
  );
  to.blank();
  to.fail(`An agent you start here can read ${ui.plural(files.length, "secret file")}`);
  if (report.project.some((file) => file.kind === "dotenv")) {
    to.detail("Move a .env file into Relic with `relic import <file>`, then delete it.");
  }
}

/** Lists files by name and kind. It needs no login, and no value reaches the report. */
export async function scanAgents(options: { json?: boolean }): Promise<void> {
  try {
    const root = process.cwd();
    const report: AgentsScanReport = { mode: "agents", root, ...(await findAgentFiles(root)) };
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else renderAgentsReport(report);

    const count = report.project.length + report.home.length;
    trackEvent("cli_command_executed", {
      command: "scan_agents",
      finding_count: count,
      json: !!options.json,
    });
    return exitWithTelemetry(count > 0 ? EXIT_FINDINGS : EXIT_CLEAN);
  } catch (err) {
    const message = getErrorMessage(err);
    if (options.json) console.log(JSON.stringify({ error: message }, null, 2));
    else ui.err.fail(message);
    return exitWithTelemetry(EXIT_ERROR);
  }
}
