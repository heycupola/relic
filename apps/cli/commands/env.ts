import { getPasswordFromStorage } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { buildChildEnv } from "../lib/env";
import {
  assertPreviewSource,
  createPreviewApi,
  decryptPreview,
  formatRemaining,
  type PreviewApi,
  type PreviewSummary,
  parseExpiry,
  parseKeyList,
} from "../lib/preview";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import { registerEnvironmentShareCommands } from "./environment-share";
import { commandExists, injectedMessage, runWithEnv } from "./run";

export interface EnvCreateOptions {
  from: string;
  keys: string;
  expires: string;
  folder?: string;
  project?: string;
}

export interface EnvListOptions {
  json?: boolean;
  project?: string;
}

export interface EnvTargetOptions {
  project?: string;
}

export interface EnvRunOptions extends EnvTargetOptions {
  inheritEnv?: boolean;
}

export interface EnvCommandDeps {
  previews: () => PreviewApi;
  hasActiveSession: () => Promise<boolean>;
  resolveProjectId: (project?: string) => Promise<string | null>;
  getPassword: () => Promise<string | null>;
  commandExists: (program: string, path: string | undefined) => boolean;
  runWithEnv: (command: string[], env: Record<string, string>) => Promise<number>;
  exit: (code: number) => Promise<never>;
}

class EnvCommandError extends Error {}

export const defaultEnvDeps: EnvCommandDeps = {
  previews: () => createPreviewApi((fn) => getApi().withClient(fn)),
  hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  getPassword: getPasswordFromStorage,
  commandExists,
  runWithEnv,
  exit: exitWithTelemetry,
};

async function requireProject(deps: EnvCommandDeps, project?: string): Promise<string> {
  if (process.env.RELIC_SERVICE_TOKEN || process.env.RELIC_API_KEY) {
    throw new EnvCommandError("Previews require a user session. Unset service and API tokens.");
  }
  if (!(await deps.hasActiveSession())) throw new EnvCommandError(NOT_LOGGED_IN_MESSAGE);
  const projectId = await deps.resolveProjectId(project);
  if (!projectId) throw new EnvCommandError(PROJECT_ID_REQUIRED_MESSAGE);
  return projectId;
}

function errorMessage(err: unknown): string {
  return parseConvexError(err).message;
}

export function buildPreviewJson(projectId: string, previews: PreviewSummary[]) {
  return {
    projectId,
    previews: previews.map((preview) => ({
      name: preview.name,
      sourceEnvironment: preview.sourceEnvironment,
      folder: preview.folder,
      keys: preview.keys,
      expiresAt: new Date(preview.expiresAt).toISOString(),
      createdAt: new Date(preview.createdAt).toISOString(),
    })),
  };
}

export function formatPreviewTable(previews: PreviewSummary[], now = Date.now()): string[] {
  const rows = previews.map((preview) => ({
    name: preview.name,
    source: preview.folder
      ? `${preview.sourceEnvironment}/${preview.folder}`
      : preview.sourceEnvironment,
    keys: String(preview.keys.length),
    expires: formatRemaining(preview.expiresAt, now),
  }));
  const width = (values: string[], header: string) =>
    Math.max(header.length, ...values.map((value) => value.length));
  const nameWidth = width(
    rows.map((r) => r.name),
    "NAME",
  );
  const sourceWidth = width(
    rows.map((r) => r.source),
    "SOURCE",
  );
  const keysWidth = width(
    rows.map((r) => r.keys),
    "KEYS",
  );

  return [
    pc.dim(
      `  ${"NAME".padEnd(nameWidth)}  ${"SOURCE".padEnd(sourceWidth)}  ${"KEYS".padStart(keysWidth)}  EXPIRES IN`,
    ),
    ...rows.map(
      (r) =>
        `  ${pc.bold(r.name.padEnd(nameWidth))}  ${pc.dim(r.source.padEnd(sourceWidth))}  ${r.keys.padStart(keysWidth)}  ${r.expires}`,
    ),
  ];
}

export async function envCreate(
  name: string,
  options: EnvCreateOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const spinner = ora("Checking authentication...").start();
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
    spinner.succeed(
      pc.green(
        `Created preview ${preview.name} with ${preview.keys.length} key${preview.keys.length === 1 ? "" : "s"}, expires in ${formatRemaining(preview.expiresAt)}`,
      ),
    );
    console.log(pc.dim(`  Run it with: relic env run ${preview.name} -- <command>`));
  } catch (err) {
    spinner.fail(pc.red(errorMessage(err)));
    await deps.exit(1);
  }
}

export async function envList(
  options: EnvListOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const spinner = ora({ text: "Checking authentication...", isSilent: !!options.json }).start();
  try {
    const projectId = await requireProject(deps, options.project);
    spinner.text = "Loading previews...";
    const previews = await deps.previews().list(projectId);
    spinner.stop();

    if (options.json) {
      console.log(JSON.stringify(buildPreviewJson(projectId, previews), null, 2));
      return;
    }

    console.log();
    if (previews.length === 0) {
      console.log(pc.dim("  No active previews."));
    } else {
      for (const line of formatPreviewTable(previews)) console.log(line);
    }
    console.log();
  } catch (err) {
    spinner.fail(pc.red(errorMessage(err)));
    await deps.exit(1);
  }
}

export async function envDelete(
  name: string,
  options: EnvTargetOptions,
  deps: EnvCommandDeps = defaultEnvDeps,
): Promise<void> {
  const spinner = ora("Checking authentication...").start();
  try {
    const projectId = await requireProject(deps, options.project);
    spinner.text = "Deleting preview...";
    if (!(await deps.previews().remove(projectId, name))) {
      throw new EnvCommandError(`Preview "${name}" not found.`);
    }
    trackEvent("preview_deleted", {});
    spinner.succeed(pc.green(`Deleted preview ${name}`));
  } catch (err) {
    spinner.fail(pc.red(errorMessage(err)));
    await deps.exit(1);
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
    const password = await deps.getPassword();
    if (!password) throw new EnvCommandError(NO_PASSWORD_MESSAGE);

    spinner.text = "Resolving preview...";
    const resolved = await deps.previews().resolve(projectId, name);
    if (resolved.name !== name) throw new EnvCommandError("Unexpected preview name.");
    const secrets = await decryptPreview(resolved, password);
    const count = Object.keys(secrets).length;

    const childEnv = options.inheritEnv ? buildChildEnv(process.env, secrets) : secrets;
    const program = command[0]!;
    if (!deps.commandExists(program, childEnv.PATH ?? process.env.PATH)) {
      throw new EnvCommandError(`command not found: ${program}`);
    }

    if (resolved.expiresAt <= Date.now()) throw new EnvCommandError("This preview has expired.");
    spinner.succeed(pc.green(injectedMessage(count)));
    trackEvent("preview_run", { secret_count: count, inherit_env: !!options.inheritEnv });
    exitCode = await deps.runWithEnv(command, childEnv);
  } catch (err) {
    spinner.fail(pc.red(errorMessage(err)));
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
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .action((name: string, options: EnvTargetOptions) => envDelete(name, options));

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
