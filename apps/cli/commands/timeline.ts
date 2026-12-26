import * as p from "@clack/prompts";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  isAuthError,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import {
  buildTimelineJson,
  createTimelineApi,
  formatRestoreReview,
  formatTimelinePlan,
  locationLabel,
  parseAtTimestamp,
  parseRestoreList,
  resolveRestoreSelection,
  summarizeTimeline,
  type TimelineApi,
  TimelineInputError,
} from "../lib/timeline";

export interface TimelineOptions {
  environment: string;
  at: string;
  folder?: string;
  project?: string;
  restore?: string;
  yes?: boolean;
  json?: boolean;
}

export interface TimelineCommandDeps {
  timeline: () => TimelineApi;
  hasActiveSession: () => Promise<boolean>;
  resolveProjectId: (project?: string) => Promise<string | null>;
  confirm: (message: string) => Promise<boolean>;
  isInteractive: () => boolean;
  now: () => number;
  exit: (code: number) => Promise<never>;
}

async function confirmWithPrompt(message: string): Promise<boolean> {
  const confirmed = await p.confirm({ message, initialValue: false });
  return !p.isCancel(confirmed) && confirmed === true;
}

export const defaultTimelineDeps: TimelineCommandDeps = {
  timeline: () => createTimelineApi((fn) => getApi().withClient(fn)),
  hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  confirm: confirmWithPrompt,
  isInteractive: () => !!process.stdin.isTTY,
  now: () => Date.now(),
  exit: exitWithTelemetry,
};

class TimelineCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode,
  ) {
    super(message);
  }
}

const JSON_ERROR_CODES: Record<string, JsonErrorCode> = {
  ENVIRONMENT_NOT_FOUND: "environment_not_found",
  FOLDER_NOT_FOUND: "folder_not_found",
  PROJECT_NOT_FOUND: "project_not_found",
  INVALID_ARGUMENTS: "invalid_option",
};

export async function timeline(
  options: TimelineOptions,
  deps: TimelineCommandDeps = defaultTimelineDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();

  const fail = async (code: JsonErrorCode, message: string): Promise<never> => {
    if (json) {
      printJsonError(code, message);
    } else {
      spinner.fail(pc.red(message));
    }
    return deps.exit(1);
  };

  try {
    const at = parseAtTimestamp(options.at, deps.now());
    const requests = options.restore === undefined ? null : parseRestoreList(options.restore);
    if (requests && !options.yes) {
      if (json) {
        throw new TimelineInputError(
          "--json with --restore needs --yes, because the confirmation prompt cannot be shown.",
        );
      }
      if (!deps.isInteractive()) {
        throw new TimelineInputError(
          "Confirmation required. Re-run with --yes in non-interactive shells.",
        );
      }
    }

    if (process.env.RELIC_SERVICE_TOKEN || process.env.RELIC_API_KEY) {
      throw new TimelineCommandError(
        "Timeline requires a user session. Unset service and API tokens.",
        "invalid_option",
      );
    }
    if (!(await deps.hasActiveSession())) {
      throw new TimelineCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
    }
    const projectId = await deps.resolveProjectId(options.project);
    if (!projectId) throw new TimelineCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");

    spinner.text = "Reading retained history...";
    const api = deps.timeline();
    const plan = await api.plan({
      projectId,
      environmentName: options.environment,
      folderName: options.folder,
      at,
    });
    const summary = summarizeTimeline(plan);

    if (!requests) {
      spinner.stop();
      trackEvent("cli_command_executed", {
        command: "timeline",
        json,
        changed: summary.changed + summary.removed,
        unavailable: summary.unavailable,
      });
      if (json) {
        printJson(buildTimelineJson(plan));
      } else {
        for (const line of formatTimelinePlan(plan, deps.now())) console.log(line);
      }
      return;
    }

    const selections = resolveRestoreSelection(plan, requests);
    spinner.stop();

    if (!options.yes) {
      for (const line of formatRestoreReview(plan, selections)) console.log(line);
      const count = selections.length;
      const confirmed = await deps.confirm(
        `Restore ${count} secret${count === 1 ? "" : "s"} in ${locationLabel(plan)}?`,
      );
      if (!confirmed) {
        p.cancel("Cancelled. Nothing was restored.");
        return;
      }
    }

    spinner.start("Restoring...");
    const restored = await api.restore(plan, selections);
    trackEvent("cli_command_executed", {
      command: "timeline",
      json,
      restored: restored.length,
      explicit: restored.filter((entry) => entry.explicit).length,
    });

    if (json) {
      spinner.stop();
      printJson({
        projectId: plan.projectId,
        environment: plan.environmentName,
        folder: plan.folderName,
        at: new Date(plan.at).toISOString(),
        restored: restored.map(({ key, version, wasDeleted, explicit }) => ({
          key,
          version,
          wasDeleted,
          explicit,
        })),
      });
      return;
    }

    spinner.succeed(
      pc.green(
        `Restored ${restored.length} secret${restored.length === 1 ? "" : "s"} in ${locationLabel(plan)} to ${new Date(plan.at).toISOString()}`,
      ),
    );
    for (const entry of restored) {
      const note = entry.wasDeleted ? " (recreated)" : "";
      const explicit = entry.explicit ? pc.dim(" explicit version") : "";
      console.log(`  ${entry.key} → v${entry.version}${note}${explicit}`);
    }
  } catch (err) {
    if (err instanceof TimelineInputError) return fail("invalid_option", err.message);
    if (err instanceof TimelineCommandError) return fail(err.code, err.message);
    if (isAuthError(err)) return fail("not_logged_in", NOT_LOGGED_IN_MESSAGE);
    const parsed = parseConvexError(err);
    return fail(JSON_ERROR_CODES[parsed.code ?? ""] ?? "failed", parsed.message);
  }
}

const TIMELINE_HELP = `
Examples:
  $ relic timeline -e production --at 2026-12-01T09:30:00Z
  $ relic timeline -e production --at 2026-12-01T09:30:00Z --restore API_KEY,DB_URL
  $ relic timeline -e production --at 2026-12-01T09:30:00Z --restore STRIPE_KEY@7

Only retained history is used, and only names and metadata are shown. A secret's
state is "unavailable" when versions were dropped by the retention limit, a key
rotation discarded history, or it was deleted and later restored; such secrets
are restored only from a version you pick with KEY@<version>. A restore never
deletes secrets created later, never changes scope and never recreates deleted
folders. All selected secrets are restored together, or none are.`;

export function registerTimelineCommands(program: Command): void {
  program
    .command("timeline")
    .description("Compare an environment with an earlier time (names only) and restore a selection")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .requiredOption(
      "--at <timestamp>",
      "ISO 8601 time with a timezone, such as 2026-12-01T09:30:00Z",
    )
    .option("-f, --folder <name>", "Folder name (optional, defaults to the environment root)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option(
      "--restore <keys>",
      "Comma-separated keys to restore to their state at --at; KEY@<version> where it is unavailable",
    )
    .option("-y, --yes", "Skip the restore confirmation")
    .option("--json", "Print machine-readable JSON")
    .addHelpText("after", TIMELINE_HELP)
    .action((options: TimelineOptions) => timeline(options));
}
