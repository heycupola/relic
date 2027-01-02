import * as p from "@clack/prompts";
import { createLogger, trackEvent } from "@repo/logger";
import { groupUsageApps } from "@repo/backend";
import { usageAppName } from "@repo/tui/utils/usage";
import type { Command } from "commander";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { changedSinceReview, toFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import {
  appToJson,
  createUsageApi,
  findApp,
  findKeys,
  keyToJson,
  keyUsesToJson,
  planToJson,
  type ProjectUsage,
  quietApps,
  recordToJson,
  renderAppKeys,
  renderApps,
  renderKeys,
  renderKeyUses,
  renderPlan,
  type RetireKey,
  rotationSteps,
  type UsageApi,
  UsageError,
  unreadKeys,
  usesOfKey,
} from "../lib/usage";

const log = createLogger("cli");

export interface UsageOptions {
  project?: string;
  environment?: string;
  json?: boolean;
  yes?: boolean;
  includeShared?: boolean;
  dryRun?: boolean;
  deleteRecords?: boolean;
}

export type KeyStep = "open" | "next" | "stop";

export interface UsageDeps {
  api: () => UsageApi;
  hasActiveSession: () => Promise<boolean>;
  resolveProjectId: (project?: string) => Promise<string | null>;
  isInteractive: () => boolean;
  confirm: (message: string) => Promise<boolean>;
  chooseStep: (canOpen: boolean) => Promise<KeyStep>;
  openUrl: (url: string) => Promise<void>;
  exit: (code: number) => Promise<never>;
}

export const defaultUsageDeps: UsageDeps = {
  api: () => createUsageApi((fn) => getApi().withClient(fn)),
  hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  isInteractive: () => !!process.stdin.isTTY && !!process.stdout.isTTY,
  async confirm(message) {
    return (await p.confirm({ message, initialValue: false })) === true;
  },
  async chooseStep(canOpen) {
    const step = await p.select({
      message: "Next",
      options: [
        ...(canOpen ? [{ value: "open" as const, label: "Open the provider" }] : []),
        { value: "next" as const, label: "Next key" },
        { value: "stop" as const, label: "Stop here" },
      ],
    });
    return p.isCancel(step) ? "stop" : step;
  },
  async openUrl(url) {
    const { default: open } = await import("open");
    await open(url);
  },
  exit: exitWithTelemetry,
};

interface Context {
  deps: UsageDeps;
  api: UsageApi;
  projectId: string;
  usage: ProjectUsage;
  json: boolean;
}

/** Loads the record of the project, runs one action on it and reports every failure the same way. */
async function withUsage(
  action: string,
  options: UsageOptions,
  deps: UsageDeps,
  run: (context: Context) => Promise<void>,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Loading usage...", isSilent: json }).start();
  try {
    if (!(await deps.hasActiveSession())) {
      throw new UsageError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
    }
    const projectId = await deps.resolveProjectId(options.project);
    if (!projectId) throw new UsageError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
    const api = deps.api();
    const usage = await api.load(projectId);
    spinner.stop();
    await run({ deps, api, projectId, usage, json });
    trackEvent("cli_command_executed", { command: `usage_${action}`, json });
  } catch (err) {
    log.error("Usage failed", err);
    const failure = toFailure(err);
    if (changedSinceReview(err)) failure.code = "review_changed";
    if (json) printJsonError(failure);
    else spinner.fail(failure.message);
    await deps.exit(1);
  }
}

const printLines = (lines: readonly string[]): void => {
  for (const line of lines) ui.out.line(line);
};

/** The one line that says why an answer can be incomplete. */
function printRecordNote(usage: ProjectUsage): void {
  if (!usage.recording.enabled) {
    ui.out.warn("Recording is off. Turn it on with `relic usage recording on`.");
  } else if (usage.olderClientSeenAt !== null) {
    ui.out.note("An older Relic version also reads this project. It doesn't report every run.");
  }
}

export const usageOverview = (options: UsageOptions, deps = defaultUsageDeps): Promise<void> =>
  withUsage("overview", options, deps, async ({ projectId, usage, json }) => {
    const apps = groupUsageApps(usage.consumers);
    const unread = unreadKeys(usage);
    if (json) {
      printJson({
        projectId,
        projectName: usage.projectName,
        ...recordToJson(usage),
        apps: apps.map((app) => appToJson(app, usage)),
        unreadKeys: unread.map(keyToJson),
      });
      return;
    }
    if (apps.length === 0) {
      ui.out.note("No app has read a key of this project since recording began.");
    } else {
      printLines(renderApps(usage, apps));
    }
    if (unread.length > 0) {
      ui.out.blank();
      ui.out.hint(
        `Nobody read ${ui.plural(unread.length, "key")} for ${usage.unread.afterDays} days. List them with \`relic usage unread\``,
      );
    }
    printRecordNote(usage);
  });

export const usageKey = (
  name: string,
  options: UsageOptions,
  deps = defaultUsageDeps,
): Promise<void> =>
  withUsage("key", options, deps, async ({ projectId, usage, json }) => {
    const keys = findKeys(usage, name, options.environment);
    if (json) {
      printJson({ projectId, ...recordToJson(usage), keys: keyUsesToJson(usage, keys) });
      return;
    }
    const uses = keys.flatMap((key) => usesOfKey(usage, key));
    if (uses.length === 0) {
      ui.out.note(`No app has read ${keys[0]!.key} since recording began.`);
    } else {
      printLines(renderKeyUses(uses));
    }
    printRecordNote(usage);
  });

export const usageApp = (
  name: string,
  options: UsageOptions,
  deps = defaultUsageDeps,
): Promise<void> =>
  withUsage("app", options, deps, async ({ projectId, usage, json }) => {
    const app = findApp(usage, name);
    if (json) {
      printJson({ projectId, ...recordToJson(usage), app: appToJson(app, usage) });
      return;
    }
    printLines(renderAppKeys(usage, app));
    printRecordNote(usage);
  });

export const usageUnread = (options: UsageOptions, deps = defaultUsageDeps): Promise<void> =>
  withUsage("unread", options, deps, async ({ projectId, usage, json }) => {
    const keys = unreadKeys(usage);
    if (json) {
      printJson({ projectId, ...recordToJson(usage), keys: keys.map(keyToJson) });
      return;
    }
    const { readyAt, afterDays } = usage.unread;
    if (keys.length > 0) {
      printLines(renderKeys(keys));
    } else if (readyAt !== null && readyAt > Date.now()) {
      const day = new Date(readyAt).toISOString().slice(0, 10);
      ui.out.note(`The record has to cover ${afterDays} days first. That is on ${day}.`);
    } else if (usage.recording.enabled) {
      ui.out.ok(`Every key was read in the last ${afterDays} days.`);
    }
    printRecordNote(usage);
  });

export const usageQuiet = (options: UsageOptions, deps = defaultUsageDeps): Promise<void> =>
  withUsage("quiet", options, deps, async ({ projectId, usage, json }) => {
    const apps = quietApps(usage);
    if (json) {
      printJson({
        projectId,
        ...recordToJson(usage),
        apps: apps.map((app) => appToJson(app, usage)),
      });
      return;
    }
    if (apps.length === 0) ui.out.ok("No app went quiet.");
    else printLines(renderApps(usage, apps));
    printRecordNote(usage);
  });

/** A change needs a yes from a person, or `--yes` where no one can answer. */
async function requireYes(context: Context, options: UsageOptions, message: string) {
  if (options.yes) return true;
  if (context.json || !context.deps.isInteractive()) {
    throw new UsageError("Confirmation required. Run it again with --yes.");
  }
  if (await context.deps.confirm(message)) return true;
  ui.out.note("Cancelled. Nothing changed.");
  return false;
}

export const usageConfirm = (
  name: string,
  state: string,
  options: UsageOptions,
  deps = defaultUsageDeps,
): Promise<void> =>
  withUsage("confirm", options, deps, async (context) => {
    if (state !== "active" && state !== "quiet") {
      throw new UsageError(
        "The state must be active or quiet. To retire an app, run `relic usage retire`.",
      );
    }
    const app = findApp(context.usage, name);
    const appName = usageAppName(app);
    if (
      app.state === "retired" &&
      !(await requireYes(context, options, `Bring back ${appName}? It is retired.`))
    ) {
      return;
    }
    await context.api.confirm(app, state);
    if (context.json) printJson({ app: app.name, state, confirmed: true });
    else ui.out.ok(`Confirmed: ${appName} is ${state}.`);
  });

/** Goes through the keys one by one, because Relic can't delete a key at its provider. */
async function walkKeys(keys: readonly RetireKey[], deps: UsageDeps): Promise<void> {
  for (const [index, key] of keys.entries()) {
    const { text, url } = rotationSteps(key);
    ui.out.blank();
    ui.out.title(`${index + 1}/${keys.length} ${key.key} (${key.environment})`);
    ui.out.detail(text);
    if (url) ui.out.detail(url);
    let step = await deps.chooseStep(url !== undefined);
    while (step === "open" && url) {
      await deps.openUrl(url).catch(() => ui.out.warn(`Could not open ${url}`));
      step = await deps.chooseStep(true);
    }
    if (step === "stop") return;
  }
}

export const usageRetire = (
  name: string,
  options: UsageOptions,
  deps = defaultUsageDeps,
): Promise<void> =>
  withUsage("retire", options, deps, async (context) => {
    const { usage, api, json } = context;
    const app = findApp(usage, name);
    const appName = usageAppName(app);
    const plan = await api.plan(app);
    if (options.dryRun) {
      if (json) printJson(planToJson(app, plan));
      else printLines(renderPlan(app, plan));
      return;
    }
    if (!plan.canRetire) {
      throw new UsageError(
        "Only someone who manages the project can retire an app.",
        "permission_denied",
      );
    }
    if (!json) printLines(renderPlan(app, plan));

    const isDone = plan.retiredAt !== null && !app.usedAfterRetirement;
    const accounts = plan.serviceAccounts.filter(
      (account) => options.includeShared || account.alsoUsedBy.length === 0,
    );
    let result = { revoked: [] as string[], previewsDeleted: [] as string[] };
    if (!isDone || accounts.length > 0 || plan.previews.length > 0) {
      if (!json) ui.out.blank();
      if (!(await requireYes(context, options, `Retire ${appName}?`))) return;
      result = await api.retire(
        app,
        accounts.map((account) => account.id),
        !!options.includeShared,
      );
      if (!json) ui.out.ok(`Retired ${appName}.`);
    }

    if (json) {
      const after = await api.plan(app);
      const { revoked, previewsDeleted } = result;
      const retired = { ...app, state: "retired" as const, confirmed: true };
      printJson({ ...planToJson(retired, after), revoked, previewsDeleted });
      return;
    }
    const open = plan.keys.filter((key) => key.onlyHere && key.status === "open");
    if (open.length === 0) return;
    if (!deps.isInteractive()) {
      ui.out.hint(
        `${ui.plural(open.length, "key")} still ${open.length === 1 ? "works" : "work"} at the provider. Run this command in a terminal to go through them.`,
      );
      return;
    }
    await walkKeys(open, deps);
    ui.out.hint(`See what is left with \`relic usage retire ${name} --dry-run\``);
  });

export const usageRecording = (
  state: string,
  options: UsageOptions,
  deps = defaultUsageDeps,
): Promise<void> =>
  withUsage("recording", options, deps, async (context) => {
    if (state !== "on" && state !== "off") throw new UsageError("Use `on` or `off`.");
    const enabled = state === "on";
    const deletes = !!options.deleteRecords;
    if (enabled && deletes) throw new UsageError("--delete-records goes with `off`.");
    const { organizationName } = context.usage.recording;
    const scope =
      organizationName === null
        ? "all your personal projects"
        : `all projects of ${organizationName}`;
    if (!enabled) {
      const message = deletes
        ? `Stop recording for ${scope} and delete the record?`
        : `Stop recording for ${scope}?`;
      if (!(await requireYes(context, options, message))) return;
    }
    await context.api.setRecording(context.projectId, enabled, deletes);
    if (context.json) {
      printJson({ enabled, organization: organizationName, recordsDeleted: deletes });
    } else {
      ui.out.ok(
        `Recording is ${state} for ${scope}.${deletes ? " The record is being deleted." : ""}`,
      );
    }
  });

const USAGE_HELP = `
Relic records which key names each app was given, per day. It never records
values, commands, arguments, paths or output.

An app that read nothing for 30 days shows as "quiet?" until you confirm it. A
key counts as unread after 60 days without a read.

Examples:
  relic usage
  relic usage key STRIPE_SECRET_KEY
  relic usage app fono
  relic usage retire fono --dry-run`;

export function registerUsageCommands(program: Command): void {
  const usage = program
    .command("usage")
    .description("See which apps use which keys, and retire an app");
  const add = (name: string, description: string, parent = usage) =>
    parent
      .command(name)
      .description(description)
      .option("-p, --project <id>", "Project ID (overrides relic.toml)")
      .option("--json", "Print machine-readable JSON");

  usage.addHelpText("after", USAGE_HELP);
  usage
    .command("list", { isDefault: true })
    .description("List the apps of the project (default)")
    .option("-p, --project <id>", "Project ID (overrides relic.toml)")
    .option("--json", "Print machine-readable JSON")
    .action((options: UsageOptions) => usageOverview(options));
  add("key", "List the apps that use a key")
    .argument("<key>", "Secret key")
    .option("-e, --environment <name>", "Only this environment")
    .action((key: string, options: UsageOptions) => usageKey(key, options));
  add("app", "List the keys that an app uses")
    .argument("<app>", "Name, or the ID of one place from --json")
    .action((app: string, options: UsageOptions) => usageApp(app, options));
  add("unread", "List the keys that nobody read for 60 days").action((options: UsageOptions) =>
    usageUnread(options),
  );
  add("quiet", "List the apps that read nothing for 30 days").action((options: UsageOptions) =>
    usageQuiet(options),
  );
  add("confirm", "Confirm that an app is active or quiet")
    .argument("<app>", "Name, or the ID of one place from --json")
    .argument("<state>", "active or quiet")
    .option("-y, --yes", "Bring back a retired app without asking")
    .action((app: string, state: string, options: UsageOptions) =>
      usageConfirm(app, state, options),
    );
  add("retire", "Revoke an app's service accounts and go through the keys only it used")
    .argument("<app>", "Name, or the ID of one place from --json")
    .option("--dry-run", "Show what would stop, and what is left to do")
    .option("--include-shared", "Also revoke service accounts that another app uses")
    .option("-y, --yes", "Skip the confirmation")
    .action((app: string, options: UsageOptions) => usageRetire(app, options));
  add("recording", "Turn the record on or off for the whole organization or account")
    .argument("<state>", "on or off")
    .option("--delete-records", "With off: also delete what was recorded")
    .option("-y, --yes", "Skip the confirmation")
    .action((state: string, options: UsageOptions) => usageRecording(state, options));
}
