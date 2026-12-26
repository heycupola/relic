import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { getApi, type ProtectedApi } from "../lib/api";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { toFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export interface LimitsOptions {
  project?: string;
  json?: boolean;
}

export interface LimitsJson {
  projects: { used: number; limit: number };
  shares: { used: number; included: number } | null;
  gracePeriodDaysRemaining: number | null;
}

type LimitsApi = Pick<
  ProtectedApi,
  "getProjectLimits" | "getProject" | "getShareLimits" | "getBillingOverview"
>;

export interface LimitsCommandDeps {
  api: () => LimitsApi;
  hasActiveSession: () => Promise<boolean>;
  resolveProjectId: (project?: string) => Promise<string | null>;
  env: Record<string, string | undefined>;
  exit: (code: number) => Promise<never>;
}

export const defaultLimitsDeps: LimitsCommandDeps = {
  api: getApi,
  hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  env: process.env,
  exit: exitWithTelemetry,
};

class LimitsCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
    this.name = "LimitsCommandError";
  }
}

async function loadLimits(projectOption: string | undefined, deps: LimitsCommandDeps) {
  if (deps.env.RELIC_SERVICE_TOKEN || deps.env.RELIC_API_KEY) {
    throw new LimitsCommandError(
      "Plan limits require a user session. Unset RELIC_API_KEY and RELIC_SERVICE_TOKEN, then run `relic login`.",
      "invalid_option",
    );
  }
  if (!(await deps.hasActiveSession())) {
    throw new LimitsCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
  const projectId = await deps.resolveProjectId(projectOption);
  const api = deps.api();
  const [projects, shares, billing] = await Promise.all([
    api.getProjectLimits(),
    projectId ? loadShares(api, projectId, projectOption !== undefined) : null,
    api.getBillingOverview(),
  ]);
  return {
    projects: { used: projects.totalProjectsCount, limit: projects.freeLimit },
    shares,
    gracePeriodDaysRemaining: billing.inGracePeriod ? billing.gracePeriodDaysRemaining : null,
  } satisfies LimitsJson;
}

/** What the server answers for a project that is gone, archived or out of the caller's reach. */
const PROJECT_REFUSED = ["PROJECT_NOT_FOUND", "PROJECT_INACCESSIBLE", "INSUFFICIENT_PERMISSION"];

async function loadShares(
  api: LimitsApi,
  projectId: string,
  named: boolean,
): Promise<LimitsJson["shares"]> {
  try {
    const [project, shares] = await Promise.all([
      api.getProject(projectId),
      api.getShareLimits(projectId),
    ]);
    // An organization pays for its members, so its projects have no share quota of their own.
    if (project.organizationId) return null;
    // Without Pro, the server answers with what Pro would include.
    return { used: shares.totalSharesCount, included: shares.hasPro ? shares.freeShareLimit : 0 };
  } catch (err) {
    // The project came from relic.toml or the environment, so the account's own numbers still hold.
    if (!named && PROJECT_REFUSED.includes(parseConvexError(err).code ?? "")) return null;
    throw err;
  }
}

export function renderLimits(limits: LimitsJson, to: ui.Printer = ui.out): void {
  const { projects, shares, gracePeriodDaysRemaining: days } = limits;
  to.kv([
    ["Projects", `${projects.used} used, ${projects.limit} included`],
    ["Shares", shares && `${shares.used} used, ${shares.included} included`],
  ]);
  if (days !== null) {
    to.warn(`Pro has ended. Extra projects become read-only in ${ui.plural(days, "day")}.`);
  }
}

export async function limits(
  options: LimitsOptions = {},
  deps: LimitsCommandDeps = defaultLimitsDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Loading limits...", isSilent: json }).start();
  try {
    const result = await loadLimits(options.project, deps);
    spinner.stop();
    trackEvent("cli_command_executed", { command: "limits", json });
    if (json) printJson(result);
    else renderLimits(result);
  } catch (err) {
    const { code, message } = toFailure(err);
    if (json) {
      spinner.stop();
      printJsonError(code, message);
    } else {
      spinner.fail(message);
    }
    await deps.exit(1);
  }
}

export function registerLimitsCommand(program: Command): void {
  program
    .command("limits")
    .description("Show what your plan includes and how much is used")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((options: LimitsOptions) => limits(options));
}
