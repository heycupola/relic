import * as p from "@clack/prompts";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  isAuthError,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { type Failure, toJsonFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import { type LocationApi, resolveLocationNames } from "../lib/location";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import {
  buildTimelineJson,
  createTimelineApi,
  locationLabel,
  parseAtTimestamp,
  parseRestoreList,
  renderRestoreReview,
  renderTimelinePlan,
  resolveRestoreSelection,
  summarizeTimeline,
  TimelineAccessError,
  type TimelineApi,
  TimelineInputError,
} from "../lib/timeline";
import * as ui from "../lib/ui";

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
  locationApi: () => LocationApi;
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
  locationApi: getApi,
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

const CODE_BY_CONVEX: Record<string, JsonErrorCode> = {
  ENVIRONMENT_NOT_FOUND: "environment_not_found",
  FOLDER_NOT_FOUND: "folder_not_found",
  PROJECT_NOT_FOUND: "project_not_found",
  INVALID_ARGUMENTS: "invalid_option",
};

function toTimelineFailure(err: unknown): Failure {
  if (err instanceof TimelineAccessError)
    return { code: "permission_denied", message: err.message };
  if (err instanceof TimelineInputError) return { code: "invalid_option", message: err.message };
  if (err instanceof TimelineCommandError) return { code: err.code, message: err.message };
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  const parsed = parseConvexError(err);
  return { code: CODE_BY_CONVEX[parsed.code ?? ""] ?? "failed", message: parsed.message };
}

export async function timeline(
  options: TimelineOptions,
  deps: TimelineCommandDeps = defaultTimelineDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();

  const fail = async (failure: Failure): Promise<never> => {
    if (json) {
      printJsonError(failure);
    } else {
      spinner.fail(failure.message);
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
    const location = await resolveLocationNames(deps.locationApi(), projectId, {
      environment: options.environment,
      folder: options.folder,
    });
    const api = deps.timeline();
    const plan = await api.plan({
      projectId,
      environmentName: location.environment,
      folderName: location.folder,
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
        renderTimelinePlan(plan, deps.now());
      }
      return;
    }

    const selections = resolveRestoreSelection(plan, requests);
    spinner.stop();

    if (!options.yes) {
      renderRestoreReview(plan, selections);
      const confirmed = await deps.confirm(
        `Restore ${ui.plural(selections.length, "secret")} in ${locationLabel(plan)}?`,
      );
      if (!confirmed) {
        ui.out.note("Cancelled. Nothing was restored.");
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
      `Restored ${ui.plural(restored.length, "secret")} in "${locationLabel(plan)}" to ${new Date(plan.at).toISOString()}`,
    );
    for (const entry of restored) {
      const notes = [entry.wasDeleted && "recreated", entry.explicit && "explicit version"];
      const note = notes.filter(Boolean).join(", ");
      ui.out.detail(`${entry.key} → v${entry.version}${note && ` (${note})`}`);
    }
  } catch (err) {
    const own = toTimelineFailure(err);
    return fail(json ? toJsonFailure(err, own) : own);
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
