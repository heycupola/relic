import { trackEvent } from "@repo/logger";
import pc from "picocolors";
import {
  getApi,
  listSecretNamesViaApiKey,
  listSecretNamesViaServiceToken,
  ProPlanRequiredError,
  type SecretNamesRequest,
} from "../lib/api";
import {
  buildCheckReport,
  type CheckReport,
  collectRequiredKeys,
  formatCheckReport,
  readCheckIgnore,
} from "../lib/check";
import { findConfig } from "../lib/config";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdFromEnv,
} from "../lib/cli";
import { compileIgnore } from "../lib/env-keys";
import { resolveOidcToken } from "../lib/oidc";
import { type Profile, projectProfile, readProfile, type ResolvedProfile } from "../lib/profiles";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import type { SecretScope } from "../lib/types";
import { type AuthMode, getAuthMode, loadSecrets, type RunOptions } from "./run";

export interface CheckOptions {
  environment: string;
  folder?: string;
  scope?: SecretScope;
  project?: string;
  from?: string[];
  scan?: boolean | string[];
  ignore?: string[];
  compare?: string;
  profile?: string;
  strict?: boolean;
  json?: boolean;
  resolveReferences?: boolean;
}

function silentSpinner(): ReturnType<typeof ora> {
  const spinner = {
    start() {
      return spinner;
    },
    stop() {},
    succeed() {},
    fail() {},
    set text(_value: string) {},
  };
  return spinner as unknown as ReturnType<typeof ora>;
}

type FetchNames = (environmentName: string, folderName: string | undefined) => Promise<string[]>;

async function createNameFetcher(
  options: CheckOptions,
  configProjectId: string | undefined,
): Promise<{ mode: AuthMode; fetchNames: FetchNames }> {
  const request = (
    environmentName: string,
    folderName: string | undefined,
  ): SecretNamesRequest => ({
    environmentName,
    folderName,
    scope: options.scope,
  });

  const serviceToken = process.env.RELIC_SERVICE_TOKEN;
  if (serviceToken) {
    const oidcToken = await resolveOidcToken();
    return {
      mode: "service_token",
      fetchNames: async (environmentName, folderName) => {
        const result = await listSecretNamesViaServiceToken(
          serviceToken,
          request(environmentName, folderName),
          oidcToken,
        );
        return result.secrets.map((s) => s.key);
      },
    };
  }

  const projectId = resolveProjectIdFromEnv(options.project) ?? configProjectId;
  if (!projectId) {
    throw new Error(PROJECT_ID_REQUIRED_MESSAGE);
  }

  const apiKey = process.env.RELIC_API_KEY;
  if (apiKey) {
    return {
      mode: "api_key",
      fetchNames: async (environmentName, folderName) => {
        const result = await listSecretNamesViaApiKey(apiKey, {
          projectId,
          ...request(environmentName, folderName),
        });
        return result.secrets.map((s) => s.key);
      },
    };
  }

  if (!(await hasActiveSession())) {
    throw new Error(NOT_LOGGED_IN_MESSAGE);
  }

  const api = getApi();
  return {
    mode: "session",
    fetchNames: async (environmentName, folderName) => {
      const result = await api.listSecretNames({
        projectId,
        ...request(environmentName, folderName),
      });
      return result.secrets.map((s) => s.key);
    },
  };
}

/** Output names of the profile in one environment; one names-only request per source folder. */
export async function fetchProfileNames(
  profile: Profile,
  environmentName: string,
  fetchNames: FetchNames,
): Promise<string[]> {
  const projected = await projectProfile(profile, async (folder) => {
    const names = await fetchNames(environmentName, folder);
    return new Map(names.map((name) => [name, name]));
  });
  return Object.keys(projected);
}

async function readCheckProfiles(
  options: CheckOptions & { profile: string },
): Promise<{ base: ResolvedProfile; compare: ResolvedProfile | null }> {
  const read = (environment: string) =>
    readProfile({
      profile: options.profile,
      environment,
      folder: options.folder,
      scope: options.scope,
      project: options.project,
    });

  const base = await read(options.environment);
  if (!options.compare) return { base, compare: null };

  try {
    return { base, compare: await read(options.compare) };
  } catch (err) {
    throw new Error(
      `--compare ${options.compare} cannot be used with profile "${options.profile}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function runCheck(
  options: CheckOptions,
  spinner: ReturnType<typeof ora> | null,
): Promise<{ report: CheckReport; mode: AuthMode; profile: ResolvedProfile | null }> {
  const profiles =
    options.profile !== undefined
      ? await readCheckProfiles({ ...options, profile: options.profile })
      : null;

  const configResult = await findConfig();
  const rootDir = configResult?.rootDir ?? process.cwd();

  const isIgnored = compileIgnore([
    ...readCheckIgnore(configResult?.config),
    ...(options.ignore ?? []).flatMap((value) => value.split(",")),
  ]);

  if (spinner) spinner.text = "Collecting required keys...";
  const collected = await collectRequiredKeys({
    rootDir,
    from: options.from,
    scan: options.scan === true ? [] : options.scan || undefined,
  });
  const required = collected.sources.length > 0 ? collected : null;

  if (!required && !options.compare) {
    throw new Error(
      "No required keys found. Add a .env.example next to relic.toml, or use --from, --scan, or --compare.",
    );
  }

  const environment = profiles?.base.environment ?? options.environment;
  const compareEnvironment = profiles?.compare?.environment ?? options.compare;

  let mode: AuthMode;
  let available: string[];
  let compareAvailable: string[] | null;

  if (options.resolveReferences) {
    if (spinner) spinner.text = "Resolving secret references...";
    mode = getAuthMode();
    const loaderSpinner = spinner ?? silentSpinner();
    const fetchResolved = async (
      env: string,
      profile: ResolvedProfile | undefined,
    ): Promise<string[]> => {
      const runOptions: RunOptions = profile
        ? { environment: profile.environment, profile, project: options.project }
        : {
            environment: env,
            folder: options.folder,
            scope: options.scope,
            project: options.project,
          };
      try {
        const result = await loadSecrets(loaderSpinner, runOptions, mode);
        return Object.keys(result.secrets);
      } catch (err) {
        if (err instanceof Error && err.message === "No secrets found") return [];
        throw err;
      }
    };

    available = await fetchResolved(environment, profiles?.base);
    compareAvailable = compareEnvironment
      ? await fetchResolved(compareEnvironment, profiles?.compare ?? undefined)
      : null;
  } else {
    if (spinner) spinner.text = "Fetching secret names...";
    const fetcher = await createNameFetcher(options, configResult?.config.project_id);
    mode = fetcher.mode;
    const fetchAvailable = (env: string, profile: ResolvedProfile | undefined) =>
      profile
        ? fetchProfileNames(profile, env, fetcher.fetchNames)
        : fetcher.fetchNames(env, options.folder);
    [available, compareAvailable] = await Promise.all([
      fetchAvailable(environment, profiles?.base),
      compareEnvironment
        ? fetchAvailable(compareEnvironment, profiles?.compare ?? undefined)
        : Promise.resolve(null),
    ]);
  }

  const report = buildCheckReport({
    environment,
    folder: profiles ? undefined : options.folder,
    scope: options.scope,
    strict: options.strict,
    required,
    available,
    compare:
      compareEnvironment && compareAvailable
        ? { environment: compareEnvironment, available: compareAvailable }
        : null,
    isIgnored,
  });

  return { report, mode, profile: profiles?.base ?? null };
}

function formatProfileCheckReport(report: CheckReport, profile: ResolvedProfile): string {
  const lines = formatCheckReport(report).split("\n");
  const header = lines.findIndex((line) => line.includes("relic check"));
  lines.splice(header + 1, 0, `  ${pc.dim(`Profile ${profile.name} (output names)`)}`);
  return lines.join("\n");
}

async function exitWithError(options: CheckOptions, message: string): Promise<never> {
  if (options.json) {
    console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  } else {
    console.error(pc.red(`Error: ${message}`));
  }
  return exitWithTelemetry(1);
}

export default async function check(options: CheckOptions) {
  if (!options.environment) {
    await exitWithError(options, "--environment is required");
  }

  if (options.scope && !["client", "server", "shared"].includes(options.scope.toLowerCase())) {
    await exitWithError(options, "--scope must be: client, server, or shared");
  }
  if (options.scope) {
    options.scope = options.scope.toLowerCase() as SecretScope;
  }

  if (options.compare && options.compare.toLowerCase() === options.environment.toLowerCase()) {
    await exitWithError(options, "--compare must name a different environment");
  }

  const startTime = Date.now();
  const spinner = options.json ? null : ora("Loading configuration...").start();

  let result: Awaited<ReturnType<typeof runCheck>>;
  try {
    result = await runCheck(options, spinner);
  } catch (err) {
    trackEvent("cli_check_completed", { success: false, duration_ms: Date.now() - startTime });

    const message = parseConvexError(err).message;
    if (options.json) {
      return exitWithError(options, message);
    }

    spinner?.fail(pc.red(message));
    if (err instanceof ProPlanRequiredError) {
      console.error(pc.dim("  Upgrade at: ") + pc.underline(err.upgradeUrl));
    }
    return exitWithTelemetry(1);
  }

  spinner?.stop();
  const { report, mode, profile } = result;

  trackEvent("cli_check_completed", {
    success: true,
    ok: report.ok,
    mode,
    strict: report.strict,
    has_profile: !!profile,
    has_folder: !!options.folder,
    has_scope: !!options.scope,
    has_scan: !!options.scan,
    has_compare: !!options.compare,
    required_count: report.required?.total ?? 0,
    missing_count: report.required?.missing.length ?? 0,
    unused_count: report.required?.unused.length ?? 0,
    duration_ms: Date.now() - startTime,
  });

  if (options.json) {
    console.log(JSON.stringify(profile ? { ...report, profile: profile.name } : report, null, 2));
  } else {
    console.log(profile ? formatProfileCheckReport(report, profile) : formatCheckReport(report));
  }
  await exitWithTelemetry(report.ok ? 0 : 1);
}
