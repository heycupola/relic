import {
  formatRotationAge,
  formatRotationStatus,
  isValidRotationDays,
  MAX_ROTATION_DAYS,
  MIN_ROTATION_DAYS,
  type RotationStatus,
} from "@repo/backend";
import { trackEvent } from "@repo/logger";
import pc from "picocolors";
import {
  type Environment,
  type Folder,
  getApi,
  getRotationStatusViaServiceToken,
  type ProjectRotationStatus,
  type SecretRotationEntry,
} from "../lib/api";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { toFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import { findByIdOrName } from "../lib/location";
import { resolveOidcToken } from "../lib/oidc";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export interface RotationStatusOptions {
  environment?: string;
  project?: string;
  json?: boolean;
  failOnOverdue?: boolean;
}

export interface RotationTargetOptions {
  environment?: string;
  folder?: string;
  project?: string;
  json?: boolean;
}

export interface RotationSummary {
  total: number;
  ok: number;
  dueSoon: number;
  overdue: number;
  noPolicy: number;
}

export class RotationCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
  }
}

export function parseRotationDays(input: string): number {
  const trimmed = input.trim();
  const days = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!isValidRotationDays(days)) {
    throw new RotationCommandError(
      `--every must be a whole number of days between ${MIN_ROTATION_DAYS} and ${MAX_ROTATION_DAYS}.`,
      "invalid_option",
    );
  }
  return days;
}

export function summarizeRotation(entries: SecretRotationEntry[]): RotationSummary {
  return {
    total: entries.length,
    ok: entries.filter((e) => e.status === "ok").length,
    dueSoon: entries.filter((e) => e.status === "due_soon").length,
    overdue: entries.filter((e) => e.status === "overdue").length,
    noPolicy: entries.filter((e) => e.status === "no_policy").length,
  };
}

export function getRotationExitCode(entries: SecretRotationEntry[], failOnOverdue = false): number {
  return failOnOverdue && entries.some((e) => e.status === "overdue") ? 1 : 0;
}

export function buildRotationJson(args: {
  projectId: string;
  projectName: string;
  generatedAt: number;
  secrets: SecretRotationEntry[];
}) {
  return {
    projectId: args.projectId,
    projectName: args.projectName,
    generatedAt: new Date(args.generatedAt).toISOString(),
    summary: summarizeRotation(args.secrets),
    secrets: args.secrets.map((s) => ({
      key: s.key,
      environment: s.environmentName,
      folder: s.folderName,
      ageDays: s.ageDays,
      valueChangedAt: new Date(s.valueChangedAt).toISOString(),
      rotateEveryDays: s.rotateEveryDays,
      policySource: s.policySource,
      status: s.status,
      dueAt: s.dueAt === null ? null : new Date(s.dueAt).toISOString(),
    })),
  };
}

// Only a secret that needs attention gets a color.
const STATUS_STYLE: Record<RotationStatus, (text: string) => string> = {
  overdue: pc.red,
  due_soon: pc.yellow,
  ok: pc.dim,
  no_policy: pc.dim,
};

function formatPolicy(entry: SecretRotationEntry): string {
  if (entry.rotateEveryDays === null) return "-";
  const suffix = entry.policySource === "environment" ? " (env)" : "";
  return `${entry.rotateEveryDays}d${suffix}`;
}

/** The table, then one line that counts each status. Its drawing is the worst status there is. */
export function renderRotationStatus(
  entries: SecretRotationEntry[],
  to: ui.Printer = ui.out,
): void {
  if (entries.length === 0) {
    to.note("No secrets found");
    return;
  }

  to.table(
    [
      { header: "KEY" },
      { header: "ENV", style: pc.dim },
      { header: "AGE", align: "right" },
      { header: "POLICY", style: pc.dim },
      { header: "STATUS", style: (cell, row) => STATUS_STYLE[entries[row]!.status](cell) },
    ],
    entries.map((entry) => [
      entry.folderName ? `${entry.folderName}/${entry.key}` : entry.key,
      entry.environmentName,
      formatRotationAge(entry.ageDays),
      formatPolicy(entry),
      formatRotationStatus(entry.status),
    ]),
  );
  to.blank();

  const summary = summarizeRotation(entries);
  const worst =
    summary.overdue > 0 ? "fail" : summary.dueSoon > 0 ? "warn" : summary.ok > 0 ? "ok" : "note";
  to[worst](
    [
      summary.overdue > 0 ? `${summary.overdue} overdue` : null,
      summary.dueSoon > 0 ? `${summary.dueSoon} due soon` : null,
      summary.ok > 0 ? `${summary.ok} ok` : null,
      summary.noPolicy > 0 ? `${summary.noPolicy} without a policy` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  if (summary.noPolicy === summary.total) {
    to.detail("Set a policy with `relic rotation set -e <environment> --every 90`");
  }
}

export function findEnvironment(
  environments: Environment[],
  reference: string,
): Environment | undefined {
  const needle = reference.toLowerCase();
  return findByIdOrName(
    environments,
    reference,
    (e) => e.name.toLowerCase() === needle || e.slug === needle,
  );
}

function errorMessage(err: unknown): string {
  return parseConvexError(err).message;
}

function printFailure(err: unknown): void {
  const { code, message } = toFailure(err);
  printJsonError(code, message);
}

async function ensureSession(spinner: ReturnType<typeof ora>) {
  if (!(await hasActiveSession())) {
    throw new RotationCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
  spinner.text = "Loading configuration...";
}

async function resolveProjectId(projectId?: string): Promise<string> {
  const resolved = await resolveProjectIdWithConfig(projectId);
  if (!resolved) throw new RotationCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return resolved;
}

async function resolveEnvironment(projectId: string, name: string): Promise<Environment> {
  const environments = await getApi().getProjectEnvironments(projectId);
  const environment = findEnvironment(environments, name);
  if (!environment) {
    const available = environments.map((e) => e.name).join(", ");
    throw new RotationCommandError(
      `Environment "${name}" not found. Available: ${available || "none"}`,
      "environment_not_found",
    );
  }
  return environment;
}

async function resolveSecret(
  environment: Environment,
  key: string,
  folderReference?: string,
): Promise<{ id: string; folder: string | null }> {
  const data = await getApi().getEnvironmentData(environment.id);

  let folder: Folder | undefined;
  if (folderReference) {
    folder = findByIdOrName(
      data.folders,
      folderReference,
      (f) => f.name.toLowerCase() === folderReference.toLowerCase(),
    );
    if (!folder) {
      throw new RotationCommandError(
        `Folder "${folderReference}" not found in environment "${environment.name}".`,
        "folder_not_found",
      );
    }
  }

  const secret = data.secrets.find((s) => s.key === key && s.folderId === folder?.id);
  if (!secret) {
    const location = folder ? `${environment.name}/${folder.name}` : environment.name;
    throw new RotationCommandError(
      `Secret "${key}" not found in "${location}".`,
      "secret_not_found",
    );
  }
  return { id: secret.id, folder: folder?.name ?? null };
}

async function loadRotationStatus(
  options: RotationStatusOptions,
  spinner: ReturnType<typeof ora>,
): Promise<ProjectRotationStatus> {
  const serviceToken = process.env.RELIC_SERVICE_TOKEN;
  if (serviceToken) {
    spinner.text = "Checking secret ages...";
    return await getRotationStatusViaServiceToken(
      serviceToken,
      { environmentName: options.environment },
      await resolveOidcToken(),
    );
  }

  await ensureSession(spinner);
  const projectId = await resolveProjectId(options.project);

  let environmentId: string | undefined;
  if (options.environment) {
    spinner.text = "Resolving environment...";
    environmentId = (await resolveEnvironment(projectId, options.environment)).id;
  }

  spinner.text = "Checking secret ages...";
  return await getApi().getRotationStatus(projectId, environmentId);
}

export async function rotationStatus(options: RotationStatusOptions) {
  const spinner = ora({ text: "Checking authentication...", isSilent: !!options.json }).start();

  try {
    const status = await loadRotationStatus(options, spinner);
    spinner.stop();

    const summary = summarizeRotation(status.secrets);
    const exitCode = getRotationExitCode(status.secrets, options.failOnOverdue);

    trackEvent("rotation_status_checked", {
      total: summary.total,
      overdue: summary.overdue,
      dueSoon: summary.dueSoon,
      json: !!options.json,
      failOnOverdue: !!options.failOnOverdue,
      serviceToken: !!process.env.RELIC_SERVICE_TOKEN,
    });

    process.exitCode = exitCode;

    if (options.json) {
      console.log(JSON.stringify(buildRotationJson(status), null, 2));
      return;
    }

    renderRotationStatus(status.secrets);
  } catch (err) {
    if (options.json) {
      printFailure(err);
    } else {
      spinner.fail(errorMessage(err));
    }
    await exitWithTelemetry(2);
  }
}

async function applyRotationPolicy(
  key: string | undefined,
  options: RotationTargetOptions,
  rotateEveryDays: number | null,
) {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();

  try {
    if (!options.environment) {
      throw new RotationCommandError(
        "Environment is required. Use -e <environment> with a KEY, or -e <environment> alone for the whole environment.",
        "invalid_option",
      );
    }
    if (!key && options.folder) {
      throw new RotationCommandError(
        "--folder can only be used together with a secret KEY.",
        "invalid_option",
      );
    }

    await ensureSession(spinner);
    const projectId = await resolveProjectId(options.project);

    spinner.text = "Resolving environment...";
    const environment = await resolveEnvironment(projectId, options.environment);
    const api = getApi();
    const policy = rotateEveryDays === null ? null : `every ${rotateEveryDays} days`;
    let folder: string | null = null;
    let done: string;

    if (key) {
      spinner.text = "Resolving secret...";
      const secret = await resolveSecret(environment, key, options.folder);
      folder = secret.folder;
      spinner.text = "Updating rotation policy...";
      await api.setSecretRotationPolicy(secret.id, rotateEveryDays);
      done = policy
        ? `${key} in "${environment.name}" now rotates ${policy}`
        : `Cleared rotation policy for ${key} in "${environment.name}"`;
    } else {
      spinner.text = "Updating rotation policy...";
      await api.setEnvironmentRotationPolicy(environment.id, rotateEveryDays);
      done = policy
        ? `Secrets in "${environment.name}" now rotate ${policy}`
        : `Cleared rotation policy for "${environment.name}"`;
    }
    if (!json) spinner.succeed(done);

    trackEvent(rotateEveryDays === null ? "rotation_policy_cleared" : "rotation_policy_set", {
      target: key ? "secret" : "environment",
      rotateEveryDays,
    });

    if (json) {
      printJson({
        projectId,
        environment: environment.name,
        folder,
        key: key ?? null,
        rotateEveryDays,
      });
    }
  } catch (err) {
    if (json) {
      printFailure(err);
    } else {
      spinner.fail(errorMessage(err));
    }
    await exitWithTelemetry(1);
  }
}

export async function rotationSet(
  key: string | undefined,
  options: RotationTargetOptions & { every: string },
) {
  let rotateEveryDays: number;
  try {
    rotateEveryDays = parseRotationDays(options.every);
  } catch (err) {
    if (options.json) {
      printFailure(err);
    } else {
      ui.err.fail(errorMessage(err));
    }
    return exitWithTelemetry(1);
  }
  await applyRotationPolicy(key, options, rotateEveryDays);
}

export async function rotationClear(key: string | undefined, options: RotationTargetOptions) {
  await applyRotationPolicy(key, options, null);
}
