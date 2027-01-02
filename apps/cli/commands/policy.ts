import { readFile } from "node:fs/promises";
import { createLogger, trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { comparePolicies, type PolicyComparison, type Widening } from "../lib/agent-policy/compare";
import { readPolicyFiles } from "../lib/agent-policy/files";
import {
  currentPullRequest,
  findApproval,
  parseReviewers,
  type ReviewDeps,
} from "../lib/agent-policy/review";
import { toFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");

/** The change lets agents do more, and no required reviewer approved it. */
export const EXIT_WIDER = 2;

export interface PolicyCheckOptions {
  base?: string;
  head?: string;
  reviewer?: string[];
  json?: boolean;
}

export interface PolicyCheckResult extends PolicyComparison {
  reviewers: string[];
  approvedBy: string | null;
}

const defaultDeps: ReviewDeps = {
  fetch: globalThis.fetch,
  env: process.env,
  readFile: (path) => readFile(path, "utf8"),
};

export function exitCodeOf({ widenings, invalid, approvedBy }: PolicyCheckResult): number {
  if (invalid.length > 0) return 1;
  return widenings.length > 0 && approvedBy === null ? EXIT_WIDER : 0;
}

export async function checkPolicy(
  options: PolicyCheckOptions,
  cwd: string,
  deps: ReviewDeps = defaultDeps,
): Promise<PolicyCheckResult> {
  const branch = deps.env.GITHUB_BASE_REF;
  const base = options.base ?? (branch ? `origin/${branch}` : undefined);
  if (!base) throw new Error("Pass --base with the branch or commit to compare with.");
  const reviewers = parseReviewers(options.reviewer ?? []);
  const { before, after } = await readPolicyFiles({ cwd, base, head: options.head });
  const comparison = comparePolicies(before, after);
  // Without a wider policy, nobody has to look, and the check needs no token.
  const approvedBy =
    comparison.widenings.length > 0 && reviewers.length > 0
      ? await findApproval(reviewers, await currentPullRequest(deps), deps)
      : null;
  return { ...comparison, reviewers, approvedBy };
}

/**
 * The path comes from the change. A line break, or `::` at the start of a line, could begin a
 * command to GitHub Actions.
 */
const place = ({ file, line }: Pick<Widening, "file" | "line">) =>
  ui.toTerminalText(`${/^[:#]/.test(file) ? "./" : ""}${file}${line === null ? "" : `:${line}`}`);

function describe({ entry, message }: Widening): string {
  return ui.toTerminalText(entry === null ? message : `entry ${entry} ${message}`);
}

/** Workflow commands that show each finding beside its line in the pull request. */
export function annotations({ widenings, invalid, reviewers, approvedBy }: PolicyCheckResult) {
  const data = (text: string) =>
    text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  const property = (text: string) => data(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
  const annotate = (level: string, file: string, line: number | null, message: string) =>
    `::${level} file=${property(file)},line=${line ?? 1},title=Agent policy::${data(message)}`;
  const level = reviewers.length === 0 ? "warning" : approvedBy === null ? "error" : "notice";
  return [
    ...invalid.map(({ file, message }) => annotate("error", file, 1, message)),
    ...widenings.map((found) =>
      annotate(
        level,
        found.file,
        found.line,
        `This change lets agents do more: ${describe(found)}`,
      ),
    ),
  ];
}

export function renderPolicyCheck(result: PolicyCheckResult): string[] {
  return ui.formatTable(
    [{ header: "WHERE" }, { header: "CHANGE" }],
    result.widenings.map((found) => [place(found), describe(found)]),
  );
}

function printResult(result: PolicyCheckResult): void {
  const { widenings, invalid, reviewers, approvedBy } = result;
  for (const { file, message } of invalid) {
    ui.err.fail(
      ui.toTerminalText(`${file} is not valid, so agents can't run anything. ${message}`),
    );
  }
  if (widenings.length === 0) {
    if (invalid.length === 0) ui.out.ok("This change doesn't let agents do more.");
    return;
  }
  for (const line of renderPolicyCheck(result)) ui.out.line(line);
  ui.out.blank();
  if (approvedBy !== null) {
    ui.out.ok(`This change lets agents do more. ${approvedBy} approved it.`);
  } else if (reviewers.length > 0) {
    ui.err.fail(
      `This change lets agents do more. It needs an approval of the newest commit by ${reviewers.join(" or ")}. Then run this check again.`,
    );
  } else {
    ui.err.warn("This change lets agents do more.");
  }
}

export async function policyCheck(options: PolicyCheckOptions): Promise<void> {
  let exitCode = 1;
  try {
    const result = await checkPolicy(options, process.cwd());
    exitCode = exitCodeOf(result);
    trackEvent("cli_command_executed", { command: "policy_check", exitCode });
    if (options.json) {
      printJson({ wider: result.widenings.length > 0, ...result });
    } else {
      printResult(result);
      if (process.env.GITHUB_ACTIONS === "true") {
        for (const line of annotations(result)) console.log(line);
      }
    }
  } catch (err) {
    log.error("Policy check failed", err);
    if (options.json) printJsonError(toFailure(err));
    else ui.err.fail(err instanceof Error ? err.message : "The policy could not be checked.");
  }
  if (exitCode !== 0) await exitWithTelemetry(exitCode);
}

export function registerPolicyCommands(program: Command): void {
  const policy = program.command("policy").description("Check what relic.toml lets agents do");

  policy
    .command("check")
    .description("Find out whether a change lets coding agents do more")
    .option(
      "--base <ref>",
      "Branch or commit to compare with (default in GitHub Actions: the base)",
    )
    .option("--head <ref>", "Commit to check (default: the files on disk)")
    .option(
      "--reviewer <login>",
      "GitHub user who can approve a wider policy (repeatable or comma separated)",
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option("--json", "Print machine-readable JSON")
    .addHelpText(
      "after",
      `
Compares every relic.toml in the repository. It needs no login and sends
nothing to Relic.

Exit codes:
  0  The policy is not wider, or a --reviewer approved it
  1  The check failed, or a policy is not valid
  2  The policy is wider

Examples:
  relic policy check --base origin/main
  relic policy check --base origin/main --head HEAD --json`,
    )
    .action(policyCheck);
}
