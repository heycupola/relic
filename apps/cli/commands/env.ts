import { type AccountKeys, unlockPrivateKey } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { ensureUnlocked } from "../lib/crypto";
import { buildChildEnv } from "../lib/env";
import { type Failure, toFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import {
  assertPreviewSource,
  createPreviewApi,
  decryptPreview,
  formatRemaining,
  type PreviewApi,
  PreviewInputError,
  type PreviewSummary,
  parseExpiry,
  parseKeyList,
} from "../lib/preview";
import ora, { type Ora } from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { registerEnvironmentShareCommands } from "./environment-share";
import { commandExists, injectedMessage, runWithEnv } from "./run";

export interface EnvCreateOptions {
  from: string;
  keys: string;
  expires: string;
  folder?: string;
  project?: string;
  json?: boolean;
}

export interface EnvListOptions {
  json?: boolean;
  project?: string;
}

export interface EnvTargetOptions {
  project?: string;
}

export interface EnvDeleteOptions extends EnvTargetOptions {
  json?: boolean;
}

export interface EnvRunOptions extends EnvTargetOptions {
  inheritEnv?: boolean;
}

export interface EnvCommandDeps {
  previews: () => PreviewApi;
  hasActiveSession: () => Promise<boolean>;
  resolveProjectId: (project?: string) => Promise<string | null>;
  /** Whether this device can open the account. May ask for the password. */
  ensureUnlocked: () => Promise<boolean>;
  unlockPrivateKey: (keys: AccountKeys) => Promise<CryptoKey | null>;
  commandExists: (program: string, path: string | undefined) => boolean;
  runWithEnv: (command: string[], env: Record<string, string>) => Promise<number>;
  exit: (code: number) => Promise<never>;
}

class EnvCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
    this.name = "EnvCommandError";
  }
}

export const defaultEnvDeps: EnvCommandDeps = {
  previews: () => createPreviewApi((fn) => getApi().withClient(fn)),
  hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  ensureUnlocked,
  unlockPrivateKey,
  commandExists,
  runWithEnv,
  exit: exitWithTelemetry,
};

async function requireProject(deps: EnvCommandDeps, project?: string): Promise<string> {
  if (process.env.RELIC_SERVICE_TOKEN || process.env.RELIC_API_KEY) {
    throw new EnvCommandError(
      "Previews require a user session. Unset service and API tokens.",
      "invalid_option",
    );
  }
  if (!(await deps.hasActiveSession())) {
    throw new EnvCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
  const projectId = await deps.resolveProjectId(project);
  if (!projectId) throw new EnvCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

function errorMessage(err: unknown): string {
  return parseConvexError(err).message;
}

function toEnvFailure(err: unknown): Failure {
  if (err instanceof PreviewInputError) return { code: "invalid_option", message: err.message };
  return toFailure(err);
}

async function reportEnvError(
  err: unknown,
  json: boolean,
  spinner: Ora,
  deps: EnvCommandDeps,
): Promise<void> {
  if (json) {
    spinner.stop();
    printJsonError(toEnvFailure(err));
  } else {
    spinner.fail(errorMessage(err));
  }
  await deps.exit(1);
}

function toPreviewJson(preview: PreviewSummary) {
  return {
    name: preview.name,
    sourceEnvironment: preview.sourceEnvironment,
    folder: preview.folder,
    keys: preview.keys,
    expiresAt: new Date(preview.expiresAt).toISOString(),
    createdAt: new Date(preview.createdAt).toISOString(),
  };
}

export function buildPreviewJson(projectId: string, previews: PreviewSummary[]) {
  return { projectId, previews: previews.map(toPreviewJson) };
}

export function renderPreviews(
  previews: PreviewSummary[],
  to: ui.Printer = ui.out,
  now = Date.now(),
): void {
  if (previews.length === 0) {
    to.note("No active previews");
    return;
  }
  to.table(
    [
      { header: "NAME" },
      { header: "SOURCE", style: ui.secondary },
      { header: "KEYS", align: "right" },
      { header: "EXPIRES IN" },
    ],
    previews.map((preview) => [
      preview.name,
      preview.folder ? `${preview.sourceEnvironment}/${preview.folder}` : preview.sourceEnvironment,
      String(preview.keys.length),
      formatRemaining(preview.expiresAt, now),
    ]),
  );
}

export async function envCreate(
  name: string,
  options: EnvCreateOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const sourceEnvironment = assertPreviewSource(options.from);
    const keys = parseKeyList(options.keys);
    const ttlMs = parseExpiry(options.expires);
    const projectId = await requireProject(deps, options.project);

    spinner.text = "Creating preview...";
    const preview = await deps.previews().create({
      projectId,
      name,
      sourceEnvironment,
      folder: options.folder,
      keys,
      ttlMs,
    });

    trackEvent("preview_created", { keyCount: keys.length, ttlMs, hasFolder: !!options.folder });
    if (json) {
      spinner.stop();
      printJson(toPreviewJson(preview));
      return;
    }
    spinner.succeed(
      `Created preview "${preview.name}" with ${ui.plural(preview.keys.length, "key")}, expires in ${formatRemaining(preview.expiresAt)}`,
    );
    ui.out.detail(`Run it with \`relic env run ${preview.name} -- <command>\``);
  } catch (err) {
    await reportEnvError(err, json, spinner, deps);
  }
}

export async function envList(
  options: EnvListOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const projectId = await requireProject(deps, options.project);
    spinner.text = "Loading previews...";
    const previews = await deps.previews().list(projectId);
    spinner.stop();

    if (json) {
      printJson(buildPreviewJson(projectId, previews));
      return;
    }

    renderPreviews(previews);
  } catch (err) {
    await reportEnvError(err, json, spinner, deps);
  }
}

export async function envDelete(
  name: string,
  options: EnvDeleteOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const projectId = await requireProject(deps, options.project);
    spinner.text = "Deleting preview...";
    if (!(await deps.previews().remove(projectId, name))) {
      throw new EnvCommandError(`Preview "${name}" not found.`);
    }
    trackEvent("preview_deleted", {});
    if (json) {
      spinner.stop();
      printJson({ projectId, name, deleted: true });
      return;
    }
    spinner.succeed(`Deleted preview "${name}"`);
  } catch (err) {
    await reportEnvError(err, json, spinner, deps);
  }
}

export async function envRun(
  name: string,
  command: string[],
  options: EnvRunOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const spinner = ora("Checking authentication...", { landing: false }).start();
  let exitCode = 1;
  try {
    if (command.length === 0) throw new EnvCommandError("No command specified");
    const projectId = await requireProject(deps, options.project);
    if (!(await deps.ensureUnlocked())) throw new EnvCommandError(NO_PASSWORD_MESSAGE);

    spinner.text = "Resolving preview...";
    const resolved = await deps.previews().resolve(projectId, name);
    if (resolved.name !== name) throw new EnvCommandError("Unexpected preview name.");
    const privateKey = await deps.unlockPrivateKey(resolved);
    if (!privateKey) throw new EnvCommandError(NO_PASSWORD_MESSAGE);
    const secrets = await decryptPreview(resolved, privateKey);
    const count = Object.keys(secrets).length;

    const childEnv = options.inheritEnv ? buildChildEnv(process.env, secrets) : secrets;
    const program = command[0]!;
    if (!deps.commandExists(program, childEnv.PATH ?? process.env.PATH)) {
      throw new EnvCommandError(`Command not found: ${program}`);
    }

    if (resolved.expiresAt <= Date.now()) throw new EnvCommandError("This preview has expired.");
    spinner.succeed(injectedMessage(count));
    trackEvent("preview_run", { secret_count: count, inherit_env: !!options.inheritEnv });
    exitCode = await deps.runWithEnv(command, childEnv);
  } catch (err) {
    spinner.fail(errorMessage(err));
  }
  await deps.exit(exitCode);
}

export function registerEnvCommands(program: Command): void {
  const envCmd = program
    .command("env")
    .description("Manage private previews and read-only environment shares");

  envCmd
    .command("create")
    .description("Create a private preview from an explicit selection of development keys")
    .argument("<name>", "Preview name (lowercase letters, digits and hyphens)")
    .requiredOption("--from <environment>", "Source environment: dev, development or local")
    .requiredOption("--keys <keys>", "Comma-separated secret names to include")
    .requiredOption("--expires <duration>", "Lifetime such as 30m, 24h or 7d (max 7d)")
    .option("-f, --folder <name>", "Source folder (optional, defaults to the environment root)")
    .option("--json", "Output machine-readable JSON")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .action((name: string, options: EnvCreateOptions) => envCreate(name, options));

  envCmd
    .command("list")
    .description("List your active previews")
    .option("--json", "Output machine-readable JSON")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .action((options: EnvListOptions) => envList(options));

  envCmd
    .command("delete")
    .description("Delete a preview")
    .argument("<name>", "Preview name")
    .option("--json", "Output machine-readable JSON")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .action((name: string, options: EnvDeleteOptions) => envDelete(name, options));

  envCmd
    .command("run")
    .description("Run a command with a preview's selected secrets injected")
    .argument("<name>", "Preview name")
    .argument("<command...>", "Command to run")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option(
      "--inherit-env",
      "Pass the current environment (except RELIC_* variables) to the command; secrets take precedence",
    )
    .addHelpText("after", "\nExample:\n  $ relic env run feature-a -- npm run dev")
    .action((name: string, command: string[], options: EnvRunOptions) =>
      envRun(name, command, options),
    );

  registerEnvironmentShareCommands(envCmd);
}
