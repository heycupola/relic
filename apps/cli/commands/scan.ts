import { trackEvent } from "@repo/logger";
import pc from "picocolors";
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
  plural,
  type RotateNowHint,
  type ScanValues,
  summarizeValues,
} from "../lib/scan/report";
import type { LineFinding } from "../lib/scan/text";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";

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

/** Keeps paths, log entries, and workflow names from driving the terminal. */
function terminalText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, "?");
}

function formatSecrets(secrets: SecretSource[]): string {
  return secrets
    .map(
      (secret) =>
        `${pc.cyan(terminalText(secret.key))} ${pc.dim(`(${terminalText(secret.environment)})`)}`,
    )
    .join(", ");
}

function appendValuesSummary(lines: string[], values: ScanValues): void {
  if (values.status === "loaded") {
    const envs =
      values.environments.length > 0 ? values.environments.map(terminalText).join(", ") : "none";
    lines.push(`  ${pc.dim(`Matched ${plural(values.patterns, "secret value")} from: ${envs}`)}`);
    for (const warning of values.warnings) {
      lines.push(`  ${pc.yellow("!")} ${pc.yellow(terminalText(warning))}`);
    }
  }
}

function appendRotateNow(lines: string[], hints: RotateNowHint[]): void {
  if (hints.length === 0) return;
  lines.push("");
  for (const item of hints) {
    lines.push(`  ${pc.red("!")} ${pc.yellow(terminalText(item.hint))}`);
  }
}

export function formatLogsReport(report: LogsScanReport): string {
  const lines: string[] = [""];

  if (report.values.status === "skipped") {
    lines.push(
      `  ${pc.red("✗")} ${pc.bold("relic scan logs")}  Could not load secret values for ${terminalText(report.source)}: ${terminalText(report.values.reason)}`,
    );
    lines.push("");
    lines.push(
      `  ${pc.dim("No matching was performed. Fix the issue above and run the scan again.")}`,
    );
    lines.push("");
    return lines.join("\n");
  }

  const scope = `${terminalText(report.source)} (${plural(report.scanned.lines, "line")})`;
  if (report.findings.length === 0) {
    lines.push(`  ${pc.green("✓")} ${pc.bold("relic scan logs")}  No leaks found in ${scope}`);
  } else {
    lines.push(
      `  ${pc.red("✗")} ${pc.bold("relic scan logs")}  ${plural(report.findings.length, "finding")} in ${scope}`,
    );
  }
  lines.push("");

  for (const finding of report.findings) {
    lines.push(`  ${pc.white(`${terminalText(report.source)}:${finding.line}`)}`);
    lines.push(`    ${formatSecrets(finding.secrets)}`);
    lines.push("");
  }

  appendValuesSummary(lines, report.values);
  appendRotateNow(lines, report.rotateNow);
  lines.push("");
  return lines.join("\n");
}

export function formatGithubReport(report: GithubScanReport): string {
  const lines: string[] = [""];

  if (report.values.status === "skipped") {
    lines.push(
      `  ${pc.red("✗")} ${pc.bold("relic scan github")}  Could not load secret values for ${terminalText(report.repo)}: ${terminalText(report.values.reason)}`,
    );
    lines.push("");
    lines.push(
      `  ${pc.dim("No matching was performed. Fix the issue above and run the scan again.")}`,
    );
    lines.push("");
    return lines.join("\n");
  }

  const scope = `${terminalText(report.repo)} (${plural(report.scanned.commits, "commit")}, ${plural(report.scanned.runs, "workflow run")})`;
  if (report.findings.length === 0) {
    lines.push(`  ${pc.green("✓")} ${pc.bold("relic scan github")}  No leaks found in ${scope}`);
  } else {
    lines.push(
      `  ${pc.red("✗")} ${pc.bold("relic scan github")}  ${plural(report.findings.length, "finding")} in ${scope}`,
    );
  }
  lines.push("");

  const commits = report.findings.filter(
    (finding): finding is Extract<GitHubFinding, { type: "commit" }> => finding.type === "commit",
  );
  const logs = report.findings.filter(
    (finding): finding is Extract<GitHubFinding, { type: "log" }> => finding.type === "log",
  );

  if (commits.length > 0) {
    lines.push(`  ${pc.white("Commits")}`);
    for (const finding of commits) {
      lines.push(
        `    ${pc.yellow(terminalText(finding.sha.slice(0, 7)))} ${pc.white(`${terminalText(finding.file)}:${finding.line}`)}`,
      );
      lines.push(`      ${formatSecrets(finding.secrets)}`);
      lines.push("");
    }
  }

  if (logs.length > 0) {
    lines.push(`  ${pc.white("Actions logs")}`);
    for (const finding of logs) {
      lines.push(
        `    ${pc.dim(`run ${finding.runId} (${terminalText(finding.runName)})`)} ${pc.white(`${terminalText(finding.entry)}:${finding.line}`)}`,
      );
      lines.push(`      ${formatSecrets(finding.secrets)}`);
      lines.push("");
    }
  }

  for (const warning of report.warnings) {
    lines.push(`  ${pc.yellow("!")} ${pc.yellow(terminalText(warning))}`);
  }
  if (report.warnings.length > 0) lines.push("");

  if (report.scanned.skippedFiles > 0) {
    lines.push(
      `  ${pc.dim(`Skipped ${plural(report.scanned.skippedFiles, "file")} without a patch.`)}`,
    );
  }
  if (report.scanned.skippedRuns > 0) {
    lines.push(`  ${pc.dim(`Skipped ${plural(report.scanned.skippedRuns, "workflow run")}.`)}`);
  }
  if (report.scanned.skippedFiles > 0 || report.scanned.skippedRuns > 0) lines.push("");

  appendValuesSummary(lines, report.values);
  appendRotateNow(lines, report.rotateNow);
  lines.push("");
  return lines.join("\n");
}

export async function scanLogs(source: string, options: ScanLogsOptions): Promise<void> {
  try {
    const { report, exitCode } = await runScanLogs(source, options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatLogsReport(report));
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
      console.error(`\n  ${pc.red(pc.bold("relic scan:"))} ${message}\n`);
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
      console.log(formatGithubReport(report));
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
      console.error(`\n  ${pc.red(pc.bold("relic scan:"))} ${message}\n`);
    }
    return exitWithTelemetry(EXIT_ERROR);
  }
}
