import * as p from "@clack/prompts";
import type { Command } from "commander";
import pc from "picocolors";
import { toTerminalText } from "../lib/access-request";
import { getApi } from "../lib/api";
import { collectRequiredKeys, readCheckIgnore } from "../lib/check";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { findConfig } from "../lib/config";
import {
  buildDevReport,
  DEFAULT_DEV_ENVIRONMENT,
  type DevPlan,
  formatDevReport,
  locationText,
  planDev,
  sourceFolders,
  sourceKeys,
  toRunProfile,
} from "../lib/dev";
import { compileIgnore } from "../lib/env-keys";
import { parseProfiles, readProfile, type ResolvedProfile } from "../lib/profiles";
import { exitWithTelemetry } from "../lib/telemetry";
import { DEVELOPMENT_ENVIRONMENTS, isDevelopmentEnvironment } from "../lib/vault-model";
import { type AccessRequestOptions, accessRequest } from "./access";
import run, { type AuthMode, getAuthMode, isCiEnvironment, type RunOptions } from "./run";

export interface DevOptions {
  environment?: string;
  folder?: string;
  project?: string;
  profile?: string;
  scan?: boolean | string[];
  request?: boolean;
  json?: boolean;
}

export interface DevDeps {
  findConfig: typeof findConfig;
  collectRequiredKeys: typeof collectRequiredKeys;
  resolveProject(project?: string): Promise<string | null>;
  resolveProfile(name: string, environment?: string, project?: string): Promise<ResolvedProfile>;
  authMode(): AuthMode;
  hasSession(): Promise<boolean>;
  listSecretNames(request: {
    projectId: string;
    environmentName: string;
    folderName?: string;
  }): Promise<string[]>;
  isInteractive(): boolean;
  confirm(message: string): Promise<boolean>;
  accessRequest(options: AccessRequestOptions): Promise<void>;
  run(command: string[], options: RunOptions): Promise<void>;
  out(text: string): void;
  err(text: string): void;
  exit(code: number): Promise<never>;
}

export const DEV_EXIT = { ready: 0, notReady: 1, failed: 2 } as const;

class DevError extends Error {}

const defaultDeps: DevDeps = {
  findConfig,
  collectRequiredKeys,
  resolveProject: resolveProjectIdWithConfig,
  async resolveProfile(name, environment, project) {
    const found = await findConfig();
    const pinned = found
      ? parseProfiles(found.config).find((profile) => profile.name === name)?.environment
      : undefined;
    return readProfile({
      profile: name,
      environment: environment ?? pinned ?? DEFAULT_DEV_ENVIRONMENT,
      project,
    });
  },
  authMode: getAuthMode,
  hasSession: hasActiveSession,
  async listSecretNames(request) {
    const result = await getApi().listSecretNames(request);
    return result.secrets.map((secret) => secret.key);
  },
  isInteractive: () => !!process.stdin.isTTY && !!process.stdout.isTTY && !isCiEnvironment(),
  async confirm(message) {
    const answer = await p.confirm({ message, initialValue: false });
    return answer === true;
  },
  accessRequest,
  run,
  out: (text) => console.log(text),
  err: (text) => console.error(text),
  exit: exitWithTelemetry,
};

function requireDevelopment(environment: string): void {
  if (!isDevelopmentEnvironment(environment)) {
    throw new DevError(
      `relic dev only uses development environments: ${DEVELOPMENT_ENVIRONMENTS.join(", ")}.`,
    );
  }
}

async function loadPlan(options: DevOptions, deps: DevDeps): Promise<DevPlan> {
  if (options.environment !== undefined) requireDevelopment(options.environment);
  if (options.profile !== undefined && options.folder !== undefined) {
    throw new DevError(
      "--profile selects a folder for each key and cannot be combined with --folder",
    );
  }
  if (options.folder !== undefined && !options.folder.trim())
    throw new DevError("Empty folder name.");

  const profile =
    options.profile === undefined
      ? undefined
      : await deps.resolveProfile(options.profile, options.environment, options.project);
  const environment = profile?.environment ?? options.environment ?? DEFAULT_DEV_ENVIRONMENT;
  requireDevelopment(environment);

  const projectId = await deps.resolveProject(options.project);
  if (!projectId) throw new DevError(PROJECT_ID_REQUIRED_MESSAGE);

  const config = await deps.findConfig();
  const collected = await deps.collectRequiredKeys({
    rootDir: config?.rootDir ?? process.cwd(),
    scan: options.scan === true ? [] : options.scan || undefined,
  });
  return planDev({
    projectId,
    environment,
    collected,
    isIgnored: compileIgnore(readCheckIgnore(config?.config)),
    folder: options.folder,
    profile,
  });
}

async function requestAccess(plan: DevPlan, deps: DevDeps): Promise<number> {
  if (plan.unmapped.length > 0) {
    throw new DevError(
      `Map ${plan.unmapped.join(", ")} in [profiles.${plan.profile}.keys] before requesting access.`,
    );
  }
  const folders = sourceFolders(plan);
  if (folders.length !== 1) {
    const commands = folders.map((folder) => {
      const keys = plan.required.filter((r) => r.folder === folder).map((r) => r.key);
      const flag =
        folder === undefined ? "" : ` -f ${folder.includes(" ") ? `"${folder}"` : folder}`;
      return `  relic access request -e ${plan.environment}${flag} --keys ${[...new Set(keys)].sort().join(",")}`;
    });
    throw new DevError(
      `These keys come from ${folders.length} locations; --request covers one. Request each one:\n${commands.join("\n")}`,
    );
  }
  if (!deps.isInteractive()) {
    throw new DevError("--request needs your confirmation at an interactive terminal.");
  }

  const folder = folders[0];
  const keys = sourceKeys(plan);
  deps.out("");
  deps.out(`  ${pc.bold("Access request")}`);
  deps.out(`  Project   ${toTerminalText(plan.projectId)}`);
  deps.out(`  Source    ${locationText(plan.environment, folder)}`);
  deps.out(`  Keys      ${keys.join(", ")}`);
  deps.out("");
  if (!(await deps.confirm(`Send a request for these ${keys.length} keys to the project owner?`))) {
    deps.err(pc.yellow("Not requested"));
    return DEV_EXIT.notReady;
  }
  await deps.accessRequest({
    environment: plan.environment,
    folder,
    project: plan.projectId,
    keys: keys.join(","),
  });
  return DEV_EXIT.ready;
}

async function preflight(plan: DevPlan, deps: DevDeps) {
  if (deps.authMode() !== "session") {
    throw new DevError(
      "relic dev uses your own login. Unset RELIC_API_KEY and RELIC_SERVICE_TOKEN, then run `relic login`.",
    );
  }
  if (!(await deps.hasSession())) throw new DevError(NOT_LOGGED_IN_MESSAGE);

  const available = new Map<string | undefined, Set<string>>();
  for (const folder of sourceFolders(plan)) {
    let names: string[];
    try {
      names = await deps.listSecretNames({
        projectId: plan.projectId,
        environmentName: plan.environment,
        folderName: folder,
      });
    } catch (err) {
      const where = locationText(plan.environment, folder);
      throw new DevError(
        `Could not list names in ${where}: ${parseConvexError(err).message}\n` +
          "If you are not a member of this project yet, use `relic dev --request`.",
      );
    }
    available.set(folder, new Set(names));
  }
  return buildDevReport(plan, available);
}

/** Returns the exit code, or null once `run` owns the process. */
async function runDev(
  command: string[],
  options: DevOptions,
  deps: DevDeps,
): Promise<number | null> {
  const running = command.length > 0;
  if (options.request && (running || options.json)) {
    throw new DevError("--request cannot be combined with --json or a command.");
  }
  const plan = await loadPlan(options, deps);
  if (options.request) return requestAccess(plan, deps);

  const report = await preflight(plan, deps);
  if (options.json) {
    deps.out(JSON.stringify(report, null, 2));
  } else if (running && report.ok) {
    deps.err(pc.green(`✓ ${report.present}/${report.required} required keys present`));
  } else {
    (running ? deps.err : deps.out)(formatDevReport(report));
  }
  if (!report.ok) return DEV_EXIT.notReady;
  if (!running) return DEV_EXIT.ready;

  await deps.run(command, {
    environment: plan.environment,
    project: plan.projectId,
    profile: toRunProfile(plan),
  });
  return null;
}

export async function dev(
  command: string[],
  options: DevOptions,
  deps: DevDeps = defaultDeps,
): Promise<void> {
  let code: number | null;
  try {
    code = await runDev(command, options, deps);
  } catch (err) {
    const message = err instanceof DevError ? err.message : parseConvexError(err).message;
    if (options.json) deps.out(JSON.stringify({ ok: false, error: message }, null, 2));
    else deps.err(pc.red(`Error: ${message}`));
    code = DEV_EXIT.failed;
  }
  if (code !== null) await deps.exit(code);
}

const DEV_HELP = `
Checks, by name only, that the keys this project needs exist in a development
environment. Required keys come from .env.example/.sample/.template next to
relic.toml, or from --scan. Exit codes: 0 ready, 1 missing keys, 2 failed.

A command after -- runs only when every required key is present, and receives
only those keys. Nothing is run from repository files.

Examples:
  $ relic dev
  $ relic dev --profile api --json
  $ relic dev -- npm run dev
  $ relic dev -f api --request`;

export function registerDevCommands(
  program: Command,
  handler: (command: string[], options: DevOptions) => Promise<void> = dev,
): void {
  program
    .command("dev")
    .description("Check that required keys are ready for local development (names only)")
    .argument("[command...]", "Command to run after a successful check")
    .option("-e, --environment <name>", "dev, development or local (default: development)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--profile <name>", "Profile in relic.toml that maps names to sources")
    .option("--scan [paths...]", "Also scan source files for env reads (defaults to project root)")
    .option("--request", "Ask the project owner for the required keys in one location")
    .option("--json", "Print the readiness report as JSON")
    .passThroughOptions()
    .addHelpText("after", DEV_HELP)
    .action((command: string[], options: DevOptions) => handler(command, options));
}
