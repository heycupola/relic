import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as p from "@clack/prompts";
import { trackEvent } from "@repo/logger";
import pc from "picocolors";
import { getErrorMessage } from "../lib/cli";
import { type ConfigResult, findConfig } from "../lib/config";
import { DotenvDetector } from "../lib/guard/dotenv";
import { findRepoRoot, getHooksDir } from "../lib/guard/git";
import {
  addGuardToLefthook,
  detectHookManager,
  GUARD_HOOK_COMMAND,
  hookSnippet,
  installGitHook,
  lefthookHasGuard,
  removeGuardFromLefthook,
  uninstallGitHook,
} from "../lib/guard/hooks";
import { IGNORE_FILE, IgnoreMatcher, INLINE_IGNORE_MARKER } from "../lib/guard/ignore";
import { DEFAULT_MIN_LENGTH } from "../lib/guard/patterns";
import { type Finding, scanTargets } from "../lib/guard/scan";
import {
  collectPathTargets,
  collectRangeTargets,
  collectStagedTargets,
  type ScanMode,
  type ScanTargets,
} from "../lib/guard/sources";
import { loadSecretValues, type ValuesDeps, type ValuesResult } from "../lib/guard/values";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export interface GuardScanOptions {
  staged?: boolean;
  range?: string;
  environment?: string[];
  project?: string;
  json?: boolean;
  requireValues?: boolean;
  values?: boolean;
  minLength?: string;
}

export interface GuardReport {
  mode: ScanMode;
  root: string;
  scanned: { files: number; skippedBinary: number; skippedLarge: number };
  values:
    | { status: "loaded"; environments: string[]; patterns: number; warnings: string[] }
    | { status: "skipped"; reason: string }
    | { status: "disabled" };
  findings: Finding[];
}

export const EXIT_CLEAN = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_ERROR = 2;

export class GuardUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuardUsageError";
  }
}

function parseMinLength(raw: string | number | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new GuardUsageError(`min length must be a positive integer, got "${raw}"`);
  }
  return value;
}

async function readIgnoreFile(root: string): Promise<IgnoreMatcher> {
  const content = await readFile(join(root, IGNORE_FILE), "utf-8").catch(() => "");
  return IgnoreMatcher.fromFile(content);
}

function summarizeValues(result: ValuesResult): GuardReport["values"] {
  if (result.status !== "loaded") return result;
  return {
    status: "loaded",
    environments: result.environments,
    patterns: result.patterns.values.length,
    warnings: result.warnings,
  };
}

export interface GuardScanDeps {
  cwd?: string;
  findConfig?: (dir: string) => Promise<ConfigResult | null>;
  valuesDeps?: ValuesDeps;
}

export async function runGuardScan(
  paths: string[],
  options: GuardScanOptions,
  deps: GuardScanDeps = {},
): Promise<{ report: GuardReport; exitCode: number }> {
  const cwd = deps.cwd ?? process.cwd();
  if (options.staged && options.range) {
    throw new GuardUsageError("--staged and --range cannot be used together");
  }
  if ((options.staged || options.range) && paths.length > 0) {
    throw new GuardUsageError("paths cannot be combined with --staged or --range");
  }

  const configResult = await (deps.findConfig ?? findConfig)(cwd);
  const guardConfig = configResult?.config.guard ?? {};
  const minLength =
    parseMinLength(options.minLength) ??
    parseMinLength(guardConfig.min_length) ??
    DEFAULT_MIN_LENGTH;

  const repoRoot = await findRepoRoot(cwd);
  if (!repoRoot && (options.staged || options.range)) {
    throw new GuardUsageError("--staged and --range require a git repository");
  }
  const root = repoRoot ?? configResult?.rootDir ?? cwd;
  const mode: ScanMode = options.staged ? "staged" : options.range ? "range" : "paths";

  const collectOptions = { root, isGitRepo: repoRoot !== null, ignore: await readIgnoreFile(root) };
  const collect = (): Promise<ScanTargets> => {
    if (options.staged) return collectStagedTargets(collectOptions);
    if (options.range) return collectRangeTargets(options.range, collectOptions);
    return collectPathTargets(paths, cwd, collectOptions);
  };

  const projectId =
    options.project ?? process.env.RELIC_PROJECT_ID ?? configResult?.config.project_id ?? null;
  const loadValues = (): Promise<ValuesResult> =>
    options.values === false
      ? Promise.resolve({ status: "disabled" })
      : loadSecretValues(
          { projectId, environments: options.environment ?? [], minLength },
          deps.valuesDeps,
        );

  const [targets, values] = await Promise.all([collect(), loadValues()]);

  const findings = scanTargets(
    targets,
    new DotenvDetector(guardConfig.allow ?? []),
    values.status === "loaded" ? values.patterns : null,
  );

  const report: GuardReport = {
    mode,
    root,
    scanned: {
      files: targets.files.length,
      skippedBinary: targets.skippedBinary,
      skippedLarge: targets.skippedLarge,
    },
    values: summarizeValues(values),
    findings,
  };

  let exitCode = findings.length > 0 ? EXIT_FINDINGS : EXIT_CLEAN;
  if (exitCode === EXIT_CLEAN && options.requireValues && values.status !== "loaded") {
    exitCode = EXIT_ERROR;
  }

  return { report, exitCode };
}

function modeLabel(mode: ScanMode): string {
  if (mode === "staged") return "staged";
  if (mode === "range") return "commit range";
  return "working tree";
}

function formatFound(finding: Finding): string {
  if (finding.type === "dotenv") return "dotenv file";
  return finding.secrets.map((secret) => `${secret.key} (${secret.environment})`).join(", ");
}

/** The findings, then one line that counts them and what the scan covered. */
export function renderReport(
  report: GuardReport,
  requireValues = false,
  to: ui.Printer = ui.out,
): void {
  const { findings, values } = report;
  const scope = `${ui.plural(report.scanned.files, "file")} (${modeLabel(report.mode)})`;

  if (findings.length > 0) {
    // Only a commit range has commits. An empty column would push the others aside.
    const commits = findings.some((finding) => finding.commit);
    // Lines are not cut to the terminal: the end of a path is what finds the leak.
    const table = ui.formatTable(
      [
        ...(commits ? [{ header: "COMMIT", style: pc.dim }] : []),
        { header: "FILE" },
        { header: "FOUND" },
        { header: "PREVIEW", style: pc.dim },
      ],
      findings.map((finding) => [
        ...(commits ? [finding.commit?.slice(0, 7) ?? ""] : []),
        finding.type === "dotenv"
          ? finding.file
          : `${finding.file}:${finding.line}:${finding.column}`,
        formatFound(finding),
        finding.type === "dotenv" ? "" : finding.preview,
      ]),
    );
    for (const line of table) to.line(line);
    to.blank();
    // git shows this between its own lines, so the line names the tool.
    to.fail(`relic guard: ${ui.plural(findings.length, "finding")} in ${scope}`);
  } else {
    to.ok(`relic guard: no leaks found in ${scope}`);
  }

  if (values.status === "loaded") {
    const environments = values.environments.join(", ") || "none";
    to.detail(`Matched ${ui.plural(values.patterns, "secret value")} from: ${environments}`);
  } else if (values.status === "disabled") {
    to.detail("Value matching is off (--no-values)");
  }
  const skipped = report.scanned.skippedBinary + report.scanned.skippedLarge;
  if (skipped > 0) to.detail(`Skipped ${ui.plural(skipped, "binary or oversized file")}`);

  if (values.status === "loaded") {
    for (const warning of values.warnings) to.warn(warning);
  } else if (values.status === "skipped") {
    to[requireValues ? "fail" : "warn"](`Value matching skipped: ${values.reason}`);
    to.detail(
      requireValues
        ? "--require-values is set, so this scan fails"
        : "Only dotenv files were checked",
    );
  }

  if (findings.length > 0) {
    to.blank();
    to.hint(
      `Silence a line with a "${INLINE_IGNORE_MARKER}" comment, or list paths in ${IGNORE_FILE}.`,
    );
    if (findings.some((finding) => finding.type === "dotenv")) {
      to.hint(
        "Dotenv files should not be committed. Allow one with [guard] allow = [...] in relic.toml.",
      );
    }
  }
}

export async function guardScan(paths: string[], options: GuardScanOptions): Promise<void> {
  try {
    const { report, exitCode } = await runGuardScan(paths, options);

    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      renderReport(report, options.requireValues);
    }

    trackEvent("cli_command_executed", {
      command: "guard_scan",
      mode: report.mode,
      finding_count: report.findings.length,
      values_status: report.values.status,
    });

    return exitWithTelemetry(exitCode);
  } catch (err) {
    const message = getErrorMessage(err);

    if (options.json) {
      console.log(JSON.stringify({ error: message }, null, 2));
    } else {
      ui.err.fail(`relic guard: ${message}`);
    }
    return exitWithTelemetry(EXIT_ERROR);
  }
}

async function requireRepoRoot(): Promise<string> {
  const root = await findRepoRoot(process.cwd());
  if (!root) {
    ui.err.fail("This folder is not in a git repository");
    return exitWithTelemetry(EXIT_ERROR);
  }
  return root;
}

function printSnippet(snippet: string): void {
  ui.out.blank();
  for (const line of snippet.split("\n")) ui.out.line(line);
  ui.out.blank();
}

async function confirmEdit(message: string, yes: boolean | undefined): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) return false;
  const answer = await p.confirm({ message, initialValue: false });
  return !p.isCancel(answer) && answer === true;
}

export async function guardInstall(options: { yes?: boolean }): Promise<void> {
  const root = await requireRepoRoot();
  const manager = await detectHookManager(root);

  if (manager?.manager === "lefthook") {
    const configPath = join(root, manager.configPath);
    const content = await readFile(configPath, "utf-8");

    if (lefthookHasGuard(content)) {
      ui.out.ok(`${manager.configPath} already runs relic guard`);
      return;
    }

    ui.out.note(`Lefthook detected. Add this to ${manager.configPath}:`);
    printSnippet(hookSnippet("lefthook"));

    if (!(await confirmEdit(`Add relic guard to ${manager.configPath} now?`, options.yes))) {
      ui.out.hint(`Run \`relic guard install --yes\` to edit ${manager.configPath} automatically.`);
      return;
    }

    const updated = addGuardToLefthook(content);
    if (updated === null) {
      ui.out.warn(`Couldn't edit ${manager.configPath} safely. Add the snippet above by hand.`);
      return exitWithTelemetry(EXIT_ERROR);
    }

    await writeFile(configPath, updated);
    trackEvent("cli_command_executed", { command: "guard_install", manager: "lefthook" });
    ui.out.ok(`Updated ${manager.configPath}`);
    ui.out.detail("Run `lefthook install` if your hooks aren't installed yet");
    return;
  }

  if (manager) {
    const where =
      manager.manager === "husky"
        ? `Husky detected. Add this line to ${manager.configPath}:`
        : manager.manager === "pre-commit"
          ? `pre-commit detected. Add this under "repos:" in ${manager.configPath}:`
          : `core.hooksPath is set. Add this line to ${manager.configPath}:`;
    ui.out.note(where);
    printSnippet(hookSnippet(manager.manager));
    return;
  }

  const hooksDir = await getHooksDir(root);
  const result = await installGitHook(hooksDir);
  trackEvent("cli_command_executed", { command: "guard_install", manager: "git" });

  if (result === "already-installed") {
    ui.out.ok("The relic guard pre-commit hook is already installed");
    return;
  }
  ui.out.ok("Installed the relic guard pre-commit hook");
  ui.out.detail(
    result === "chained"
      ? "Your existing hook was moved to pre-commit.pre-relic and still runs first"
      : `Each commit now runs "${GUARD_HOOK_COMMAND}"`,
  );
}

export async function guardUninstall(options: { yes?: boolean }): Promise<void> {
  const root = await requireRepoRoot();
  const manager = await detectHookManager(root);

  if (manager?.manager === "lefthook") {
    const configPath = join(root, manager.configPath);
    const content = await readFile(configPath, "utf-8");
    const updated = removeGuardFromLefthook(content);

    if (updated !== content) {
      if (await confirmEdit(`Remove relic guard from ${manager.configPath}?`, options.yes)) {
        await writeFile(configPath, updated);
        ui.out.ok(`Removed relic guard from ${manager.configPath}`);
      } else {
        ui.out.note(
          `Nothing was changed. Remove the relic-guard command from ${manager.configPath}, or run \`relic guard uninstall --yes\`.`,
        );
      }
      return;
    }

    if (lefthookHasGuard(content)) {
      ui.out.note(`Remove the "${GUARD_HOOK_COMMAND}" command from ${manager.configPath}`);
      return;
    }
  } else if (manager) {
    ui.out.note(
      `Remove "${GUARD_HOOK_COMMAND}" from ${manager.configPath} to turn relic guard off`,
    );
    return;
  }

  const result = await uninstallGitHook(await getHooksDir(root));
  if (result === "not-installed") {
    ui.out.note("The relic guard pre-commit hook is not installed");
  } else if (result === "restored") {
    ui.out.ok("Removed relic guard and restored your previous pre-commit hook");
  } else {
    ui.out.ok("Removed the relic guard pre-commit hook");
  }
}
